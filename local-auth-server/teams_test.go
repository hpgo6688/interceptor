package main

import (
	"net/http"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestTeamsCreateGetUsersIsAdmin(t *testing.T) {
	forEachBackend(t, func(t *testing.T, r *gin.Engine) {
		tokenA, uidA := registerUser(t, r, "team_admin")
		tokenB, uidB := registerUser(t, r, "team_member")

		code, out := call(r, "POST", "/api/fn/teams-createTeam", tokenA, map[string]any{
			"teamName": "Alpha",
			"config":   map[string]any{"type": "shared"},
		})
		if code != http.StatusOK {
			t.Fatalf("createTeam: %d %v", code, out)
		}
		teamID, _ := out["teamId"].(string)
		if teamID == "" || out["name"] != "Alpha" {
			t.Fatalf("unexpected create response: %v", out)
		}

		// Creator can read the team document.
		code, out = call(r, "GET", "/api/db/doc?path=teams/"+teamID, tokenA, nil)
		if code != http.StatusOK || out["exists"] != true {
			t.Fatalf("admin get team: %d %v", code, out)
		}

		// Non-member cannot read.
		code, out = call(r, "GET", "/api/db/doc?path=teams/"+teamID, tokenB, nil)
		if code != http.StatusForbidden {
			t.Fatalf("non-member get team: expected 403, got %d %v", code, out)
		}

		// Direct client create of teams docs is denied.
		code, _ = call(r, "PUT", "/api/db/doc?path=teams/forged", tokenA, map[string]any{
			"data": map[string]any{"name": "x", "members": map[string]any{}},
		})
		if code != http.StatusForbidden {
			t.Fatalf("direct team create: expected 403, got %d", code)
		}

		code, out = call(r, "POST", "/api/fn/teams-isTeamAdmin", tokenA, map[string]any{"teamId": teamID})
		if code != http.StatusOK || out["success"] != true || out["isAdmin"] != true {
			t.Fatalf("isAdmin admin: %d %v", code, out)
		}

		code, out = call(r, "POST", "/api/fn/teams-getTeamUsers", tokenA, map[string]any{"teamId": teamID})
		if code != http.StatusOK || out["success"] != true {
			t.Fatalf("getTeamUsers: %d %v", code, out)
		}
		users := out["users"].([]any)
		if len(users) != 1 {
			t.Fatalf("expected 1 user, got %v", users)
		}
		u0 := users[0].(map[string]any)
		if u0["id"] != uidA || u0["isAdmin"] != true || u0["isOwner"] != true {
			t.Fatalf("unexpected user: %v", u0)
		}

		// Non-member getTeamUsers fails softly.
		code, out = call(r, "POST", "/api/fn/teams-getTeamUsers", tokenB, map[string]any{"teamId": teamID})
		if code != http.StatusOK || out["success"] != false {
			t.Fatalf("non-member getTeamUsers: %d %v", code, out)
		}

		_ = uidB
	})
}

func TestTeamsQueryMembershipAndRename(t *testing.T) {
	forEachBackend(t, func(t *testing.T, r *gin.Engine) {
		tokenA, uidA := registerUser(t, r, "query_admin")
		tokenB, uidB := registerUser(t, r, "query_member")

		_, out := call(r, "POST", "/api/fn/teams-createTeam", tokenA, map[string]any{"teamName": "Q"})
		teamID := out["teamId"].(string)

		// Add B via privileged accept path: create email invite + accept.
		_, out = call(r, "POST", "/api/fn/invites-createTeamInvites", tokenA, map[string]any{
			"teamId": teamID,
			"emails": []any{"query_member"},
			"role":   "write",
		})
		if out["success"] != true {
			t.Fatalf("create invites: %v", out)
		}
		_, out = call(r, "POST", "/api/fn/teams-getPendingTeamInvites", tokenB, map[string]any{"email": true})
		pending := out["pendingInvites"].([]any)
		if len(pending) == 0 {
			t.Fatalf("no pending invites for B: %v", out)
		}
		inviteID := pending[0].(map[string]any)["id"].(string)
		code, out := call(r, "POST", "/api/fn/invites-acceptInvite", tokenB, map[string]any{"inviteId": inviteID})
		if code != http.StatusOK || out["success"] != true {
			t.Fatalf("accept: %d %v", code, out)
		}

		// B can read team doc and appears in membership query.
		code, out = call(r, "GET", "/api/db/doc?path=teams/"+teamID, tokenB, nil)
		if code != http.StatusOK || out["exists"] != true {
			t.Fatalf("member get team: %d %v", code, out)
		}

		code, out = call(r, "POST", "/api/db/query", tokenB, map[string]any{
			"collection": "teams",
			"where": []any{
				map[string]any{"field": "members." + uidB + ".role", "op": "in", "value": []any{"admin", "write", "read"}},
			},
		})
		if code != http.StatusOK {
			t.Fatalf("query: %d %v", code, out)
		}
		docs := out["docs"].([]any)
		if len(docs) != 1 {
			t.Fatalf("expected 1 team in query, got %v", out)
		}

		// Admin can rename; write member cannot (admin-only writes).
		code, _ = call(r, "PATCH", "/api/db/doc?path=teams/"+teamID, tokenA, map[string]any{
			"data": map[string]any{"name": "Renamed"},
		})
		if code != http.StatusOK {
			t.Fatalf("admin rename: %d", code)
		}
		code, _ = call(r, "PATCH", "/api/db/doc?path=teams/"+teamID, tokenB, map[string]any{
			"data": map[string]any{"name": "Hijack"},
		})
		if code != http.StatusForbidden {
			t.Fatalf("write member rename: expected 403, got %d", code)
		}

		code, out = call(r, "POST", "/api/fn/teams-isTeamAdmin", tokenB, map[string]any{"teamId": teamID})
		if out["isAdmin"] != false {
			t.Fatalf("write member should not be admin: %v", out)
		}
		_ = uidA
		_ = code
	})
}

func TestTeamSyncRTDBMembership(t *testing.T) {
	forEachBackend(t, func(t *testing.T, r *gin.Engine) {
		tokenA, _ := registerUser(t, r, "sync_a")
		tokenB, _ := registerUser(t, r, "sync_b")
		tokenC, _ := registerUser(t, r, "sync_c")

		_, out := call(r, "POST", "/api/fn/teams-createTeam", tokenA, map[string]any{"teamName": "Sync"})
		teamID := out["teamId"].(string)

		_, _ = call(r, "POST", "/api/fn/invites-createTeamInvites", tokenA, map[string]any{
			"teamId": teamID, "emails": []any{"sync_b"}, "role": "write",
		})
		_, out = call(r, "POST", "/api/fn/teams-getPendingTeamInvites", tokenB, map[string]any{"email": true})
		inviteID := out["pendingInvites"].([]any)[0].(map[string]any)["id"].(string)
		_, _ = call(r, "POST", "/api/fn/invites-acceptInvite", tokenB, map[string]any{"inviteId": inviteID})

		path := "/api/rtdb/value?path=teamSync/" + teamID + "/records"
		code, out := call(r, "PUT", path, tokenA, map[string]any{"value": map[string]any{"r1": map[string]any{"name": "rule"}}})
		if code != http.StatusOK {
			t.Fatalf("A write teamSync: %d %v", code, out)
		}

		_, out = call(r, "GET", path, tokenB, nil)
		val, _ := out["value"].(map[string]any)
		if val == nil || val["r1"] == nil {
			t.Fatalf("B should read teamSync: %v", out)
		}

		code, out = call(r, "PUT", path, tokenB, map[string]any{"value": map[string]any{"r2": 1}})
		if code != http.StatusOK {
			t.Fatalf("B write teamSync: %d %v", code, out)
		}

		code, out = call(r, "GET", path, tokenC, nil)
		if out["value"] != nil {
			t.Fatalf("non-member must not read teamSync: %d %v", code, out)
		}
		code, _ = call(r, "PUT", path, tokenC, map[string]any{"value": map[string]any{"x": 1}})
		if code != http.StatusForbidden {
			t.Fatalf("non-member write: expected 403, got %d", code)
		}
	})
}

func TestTeamsGetTeamInfo(t *testing.T) {
	forEachBackend(t, func(t *testing.T, r *gin.Engine) {
		tokenA, uidA := registerUser(t, r, "info_owner")
		tokenB, _ := registerUser(t, r, "info_other")

		_, out := call(r, "POST", "/api/fn/teams-createTeam", tokenA, map[string]any{"teamName": "InfoTeam"})
		teamID := out["teamId"].(string)

		code, out := call(r, "POST", "/api/fn/teams-getTeamInfo", tokenA, map[string]any{"teamId": teamID})
		if code != http.StatusOK || out["success"] != true {
			t.Fatalf("getTeamInfo: %d %v", code, out)
		}
		data := out["data"].(map[string]any)
		if data["name"] != "InfoTeam" || data["owner"] != uidA {
			t.Fatalf("unexpected info: %v", data)
		}

		code, out = call(r, "POST", "/api/fn/teams-getTeamInfo", tokenB, map[string]any{"teamId": teamID})
		if out["success"] != false {
			t.Fatalf("non-member getTeamInfo should fail: %d %v", code, out)
		}
	})
}

func TestTeamsDeleteTeam(t *testing.T) {
	forEachBackend(t, func(t *testing.T, r *gin.Engine) {
		tokenA, uidA := registerUser(t, r, "del_owner")
		tokenB, _ := registerUser(t, r, "del_other")

		_, out := call(r, "POST", "/api/fn/teams-createTeam", tokenA, map[string]any{"teamName": "ToDelete"})
		teamID := out["teamId"].(string)

		// Seed env + invite + teamSync so delete cleans them.
		envPath := "environments/team-" + teamID + "/environments/global"
		code, _ := call(r, "PUT", "/api/db/doc?path="+envPath, tokenA, map[string]any{
			"data": map[string]any{"variables": map[string]any{}},
		})
		if code != http.StatusOK {
			t.Fatalf("seed env: %d", code)
		}
		_, _ = call(r, "POST", "/api/fn/invites-createTeamInvites", tokenA, map[string]any{
			"teamId": teamID, "emails": []any{"del_other"}, "role": "write",
		})
		_, _ = call(r, "PUT", "/api/rtdb/value?path=teamSync/"+teamID+"/records", tokenA, map[string]any{
			"value": map[string]any{"r1": 1},
		})

		// Non-owner cannot delete.
		code, out = call(r, "POST", "/api/fn/teams-deleteTeam", tokenB, map[string]any{"teamId": teamID})
		if code != http.StatusForbidden {
			t.Fatalf("non-owner delete: expected 403, got %d %v", code, out)
		}

		code, out = call(r, "POST", "/api/fn/teams-deleteTeam", tokenA, map[string]any{"teamId": teamID})
		if code != http.StatusOK || out["success"] != true {
			t.Fatalf("owner delete: %d %v", code, out)
		}

		_, out = call(r, "GET", "/api/db/doc?path=teams/"+teamID, tokenA, nil)
		data := out["doc"].(map[string]any)["data"].(map[string]any)
		if data["deleted"] != true {
			t.Fatalf("team should be soft-deleted: %v", data)
		}

		code, out = call(r, "POST", "/api/db/query", tokenA, map[string]any{
			"collection": "teams",
			"where": []any{
				map[string]any{"field": "members." + uidA + ".role", "op": "in", "value": []any{"admin", "write", "read"}},
			},
		})
		if code != http.StatusOK {
			t.Fatalf("query after delete: %d %v", code, out)
		}
		for _, raw := range out["docs"].([]any) {
			doc := raw.(map[string]any)
			if doc["id"] == teamID {
				t.Fatalf("deleted team must not appear in query results")
			}
		}

		_, out = call(r, "GET", "/api/db/doc?path="+envPath, tokenA, nil)
		if out["exists"] != false {
			t.Fatalf("env docs should be removed: %v", out)
		}
		_, out = call(r, "GET", "/api/rtdb/value?path=teamSync/"+teamID+"/records", tokenA, nil)
		if out["value"] != nil {
			t.Fatalf("teamSync should be cleared: %v", out)
		}
	})
}

func TestTeamScopedEnvironmentsWrite(t *testing.T) {
	forEachBackend(t, func(t *testing.T, r *gin.Engine) {
		tokenA, _ := registerUser(t, r, "env_admin")
		tokenB, _ := registerUser(t, r, "env_other")

		_, out := call(r, "POST", "/api/fn/teams-createTeam", tokenA, map[string]any{"teamName": "EnvTeam"})
		teamID := out["teamId"].(string)
		path := "environments/team-" + teamID + "/environments/global"

		code, out := call(r, "PUT", "/api/db/doc?path="+path, tokenA, map[string]any{
			"data": map[string]any{"variables": map[string]any{}},
		})
		if code != http.StatusOK {
			t.Fatalf("admin write team env: %d %v", code, out)
		}

		code, out = call(r, "GET", "/api/db/doc?path="+path, tokenA, nil)
		if code != http.StatusOK || out["exists"] != true {
			t.Fatalf("admin read team env: %d %v", code, out)
		}

		code, _ = call(r, "PUT", "/api/db/doc?path="+path, tokenB, map[string]any{
			"data": map[string]any{"variables": map[string]any{"x": 1}},
		})
		if code != http.StatusForbidden {
			t.Fatalf("non-member write team env: expected 403, got %d", code)
		}
		code, out = call(r, "GET", "/api/db/doc?path="+path, tokenB, nil)
		if code != http.StatusForbidden {
			t.Fatalf("non-member read team env: expected 403, got %d %v", code, out)
		}
	})
}

func TestTeamOwnedApisCreateAndQuery(t *testing.T) {
	forEachBackend(t, func(t *testing.T, r *gin.Engine) {
		tokenA, _ := registerUser(t, r, "api_admin")
		tokenB, _ := registerUser(t, r, "api_other")

		_, out := call(r, "POST", "/api/fn/teams-createTeam", tokenA, map[string]any{"teamName": "ApiTeam"})
		teamID := out["teamId"].(string)
		teamOwner := "team-" + teamID

		// Member can create an apis doc owned by the team (flat collection + ownerId).
		code, out := call(r, "POST", "/api/db/doc?collection=apis", tokenA, map[string]any{
			"data": map[string]any{
				"ownerId":     teamOwner,
				"name":        "New collection",
				"type":        "collection",
				"deleted":     false,
				"collectionId": "",
			},
		})
		if code != http.StatusOK {
			t.Fatalf("admin create team api: %d %v", code, out)
		}
		docID, _ := out["id"].(string)
		if docID == "" {
			t.Fatalf("missing doc id: %v", out)
		}

		// Query by team ownerId returns the doc for members.
		code, out = call(r, "POST", "/api/db/query", tokenA, map[string]any{
			"collection": "apis",
			"where": []any{
				map[string]any{"field": "ownerId", "op": "==", "value": teamOwner},
				map[string]any{"field": "deleted", "op": "in", "value": []any{false}},
			},
		})
		if code != http.StatusOK {
			t.Fatalf("admin query team apis: %d %v", code, out)
		}
		docs, _ := out["docs"].([]any)
		if len(docs) != 1 {
			t.Fatalf("expected 1 team api, got %d %v", len(docs), out)
		}

		// Non-member cannot create under the team ownerId.
		code, _ = call(r, "POST", "/api/db/doc?collection=apis", tokenB, map[string]any{
			"data": map[string]any{"ownerId": teamOwner, "name": "x", "deleted": false},
		})
		if code != http.StatusForbidden {
			t.Fatalf("non-member create team api: expected 403, got %d", code)
		}

		// Non-member query for that team owner returns empty.
		code, out = call(r, "POST", "/api/db/query", tokenB, map[string]any{
			"collection": "apis",
			"where": []any{
				map[string]any{"field": "ownerId", "op": "==", "value": teamOwner},
			},
		})
		if code != http.StatusOK || len(out["docs"].([]any)) != 0 {
			t.Fatalf("non-member query should be empty: %d %v", code, out)
		}

		// Member can update the team-owned doc.
		code, out = call(r, "PUT", "/api/db/doc?path=apis/"+docID, tokenA, map[string]any{
			"merge": true,
			"data":  map[string]any{"name": "Renamed"},
		})
		if code != http.StatusOK {
			t.Fatalf("admin update team api: %d %v", code, out)
		}
	})
}

func TestUnrelatedFunctionsStillDisabled(t *testing.T) {
	forEachBackend(t, func(t *testing.T, r *gin.Engine) {
		token, _ := registerUser(t, r, "fn_stub")
		code, out := call(r, "POST", "/api/fn/billing-addUsers", token, map[string]any{})
		if code != http.StatusNotImplemented || out["code"] != "NOT_ENABLED" {
			t.Fatalf("billing stub: %d %v", code, out)
		}
		code, out = call(r, "POST", "/api/fn/teams-getTeamSubscriptionInfo", token, map[string]any{})
		if code != http.StatusNotImplemented || out["code"] != "NOT_ENABLED" {
			t.Fatalf("unknown teams fn: %d %v", code, out)
		}
	})
}
