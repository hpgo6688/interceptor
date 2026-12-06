package main

import (
	"net/http"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestInvitePublicLinkVerifyAcceptRevoke(t *testing.T) {
	forEachBackend(t, func(t *testing.T, r *gin.Engine) {
		tokenA, _ := registerUser(t, r, "pub_admin")
		tokenB, uidB := registerUser(t, r, "pub_joiner")

		_, out := call(r, "POST", "/api/fn/teams-createTeam", tokenA, map[string]any{"teamName": "Public"})
		teamID := out["teamId"].(string)

		code, out := call(r, "POST", "/api/fn/invites-upsertTeamCommonInvite", tokenA, map[string]any{
			"teamId":        teamID,
			"publicEnabled": true,
		})
		if code != http.StatusOK || out["success"] != true {
			t.Fatalf("upsert public: %d %v", code, out)
		}
		inviteID, _ := out["inviteId"].(string)
		if inviteID == "" {
			t.Fatalf("missing inviteId: %v", out)
		}

		code, out = call(r, "POST", "/api/fn/invites-getTeamPublicInvite", tokenA, map[string]any{"teamId": teamID})
		if out["public"] != true || out["inviteId"] != inviteID {
			t.Fatalf("get public: %v", out)
		}

		code, out = call(r, "POST", "/api/fn/invites-verifyInvite", tokenB, map[string]any{"inviteId": inviteID})
		if code != http.StatusOK || out["success"] != true {
			t.Fatalf("verify public: %d %v", code, out)
		}

		code, out = call(r, "POST", "/api/fn/invites-acceptInvite", tokenB, map[string]any{"inviteId": inviteID})
		if code != http.StatusOK || out["success"] != true {
			t.Fatalf("accept public: %d %v", code, out)
		}
		if !isMemberViaDoc(t, r, tokenB, teamID, uidB) {
			t.Fatal("joiner not on team after public accept")
		}

		// Revoke public.
		code, out = call(r, "POST", "/api/fn/invites-upsertTeamCommonInvite", tokenA, map[string]any{
			"teamId":        teamID,
			"publicEnabled": false,
		})
		if out["success"] != true || out["public"] != false {
			t.Fatalf("revoke public: %d %v", code, out)
		}
		tokenC, _ := registerUser(t, r, "pub_late")
		code, out = call(r, "POST", "/api/fn/invites-verifyInvite", tokenC, map[string]any{"inviteId": inviteID})
		if out["success"] != false {
			t.Fatalf("verify after revoke should fail: %v", out)
		}
	})
}

func TestInviteEmailVerifyAcceptRevoke(t *testing.T) {
	forEachBackend(t, func(t *testing.T, r *gin.Engine) {
		tokenA, _ := registerUser(t, r, "mail_admin")
		tokenB, uidB := registerUser(t, r, "mail_user")
		tokenC, _ := registerUser(t, r, "mail_other")

		_, out := call(r, "POST", "/api/fn/teams-createTeam", tokenA, map[string]any{"teamName": "Mail"})
		teamID := out["teamId"].(string)

		_, out = call(r, "POST", "/api/fn/invites-createTeamInvites", tokenA, map[string]any{
			"teamId": teamID,
			"emails": []any{"mail_user"},
			"role":   "read",
		})
		if out["success"] != true {
			t.Fatalf("create: %v", out)
		}
		_, out = call(r, "POST", "/api/fn/teams-getPendingTeamInvites", tokenB, map[string]any{"email": true})
		inviteID := out["pendingInvites"].([]any)[0].(map[string]any)["id"].(string)

		// Wrong user cannot verify/accept.
		code, out := call(r, "POST", "/api/fn/invites-verifyInvite", tokenC, map[string]any{"inviteId": inviteID})
		if out["success"] != false || out["error"] != "invalid_email" {
			t.Fatalf("wrong user verify: %d %v", code, out)
		}

		code, out = call(r, "POST", "/api/fn/invites-verifyInvite", tokenB, map[string]any{"inviteId": inviteID})
		if out["success"] != true {
			t.Fatalf("verify: %d %v", code, out)
		}
		code, out = call(r, "POST", "/api/fn/invites-acceptInvite", tokenB, map[string]any{"inviteId": inviteID})
		if out["success"] != true {
			t.Fatalf("accept: %d %v", code, out)
		}
		if !isMemberViaDoc(t, r, tokenB, teamID, uidB) {
			t.Fatal("expected membership after accept")
		}

		// Create another invite and revoke it.
		_, out = call(r, "POST", "/api/fn/invites-createTeamInvites", tokenA, map[string]any{
			"teamId": teamID,
			"emails": []any{"mail_other"},
			"role":   "write",
		})
		_, out = call(r, "POST", "/api/fn/teams-getPendingTeamInvites", tokenC, map[string]any{"email": true})
		otherInvite := out["pendingInvites"].([]any)[0].(map[string]any)["id"].(string)
		code, out = call(r, "POST", "/api/fn/invites-revokeInvite", tokenA, map[string]any{"inviteId": otherInvite})
		if out["success"] != true {
			t.Fatalf("revoke: %d %v", code, out)
		}
		code, out = call(r, "POST", "/api/fn/invites-verifyInvite", tokenC, map[string]any{"inviteId": otherInvite})
		if out["success"] != false {
			t.Fatalf("verify revoked: %v", out)
		}
	})
}

func TestOrganizationDomainInviteLocal(t *testing.T) {
	forEachBackend(t, func(t *testing.T, r *gin.Engine) {
		// Local usernames cannot contain "@"; domain match uses ".domain" suffix.
		tokenA, _ := registerUser(t, r, "alice.acme.test")
		tokenB, _ := registerUser(t, r, "bob.acme.test")
		_, _ = registerUser(t, r, "carol.other.test")

		_, out := call(r, "POST", "/api/fn/teams-createTeam", tokenA, map[string]any{"teamName": "Org"})
		teamID := out["teamId"].(string)

		code, out := call(r, "POST", "/api/fn/invites-createOrganizationTeamInvite", tokenA, map[string]any{
			"teamId": teamID,
			"domain": "acme.test",
		})
		if code != http.StatusOK || out["success"] != true {
			t.Fatalf("org invite: %d %v", code, out)
		}

		_, out = call(r, "POST", "/api/fn/teams-getPendingTeamInvites", tokenB, map[string]any{"email": true})
		if len(out["pendingInvites"].([]any)) == 0 {
			t.Fatalf("bob should have pending invite: %v", out)
		}

		// No matches -> errCode
		_, out = call(r, "POST", "/api/fn/teams-createTeam", tokenA, map[string]any{"teamName": "Empty"})
		team2 := out["teamId"].(string)
		code, out = call(r, "POST", "/api/fn/invites-createOrganizationTeamInvite", tokenA, map[string]any{
			"teamId": team2,
			"domain": "missing.test",
		})
		if out["errCode"] != "no-users-in-same-domain" {
			t.Fatalf("expected no-users err: %d %v", code, out)
		}
	})
}

func isMemberViaDoc(t *testing.T, r *gin.Engine, token, teamID, uid string) bool {
	t.Helper()
	_, out := call(r, "GET", "/api/db/doc?path=teams/"+teamID, token, nil)
	if out["exists"] != true {
		return false
	}
	data := out["doc"].(map[string]any)["data"].(map[string]any)
	members, _ := data["members"].(map[string]any)
	_, ok := members[uid]
	return ok
}
