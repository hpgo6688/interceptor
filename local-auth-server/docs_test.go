package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
)

// registerUser creates an account and returns its token and uid.
func registerUser(t *testing.T, r *gin.Engine, username string) (string, string) {
	t.Helper()
	code, out := call(r, "POST", "/api/auth/register", "", map[string]string{"username": username, "password": "s3cretpass"})
	if code != http.StatusCreated {
		t.Fatalf("register %s: %d %v", username, code, out)
	}
	return out["token"].(string), out["user"].(map[string]any)["uid"].(string)
}

func TestDocumentSetGetUpdateDelete(t *testing.T) {
	forEachBackend(t, func(t *testing.T, r *gin.Engine) {
		token, uid := registerUser(t, r, "docs_user")
		path := "users/" + uid + "/rules/r1"

		code, out := call(r, "PUT", "/api/db/doc?path="+path, token, map[string]any{
			"data": map[string]any{"name": "rule", "count": 1, "meta": map[string]any{"a": 1, "b": 2}},
		})
		if code != http.StatusOK {
			t.Fatalf("set: %d %v", code, out)
		}

		// merge keeps the other nested fields.
		code, out = call(r, "PUT", "/api/db/doc?path="+path, token, map[string]any{
			"data":  map[string]any{"meta": map[string]any{"b": 3}},
			"merge": true,
		})
		if code != http.StatusOK {
			t.Fatalf("merge: %d %v", code, out)
		}

		code, out = call(r, "GET", "/api/db/doc?path="+path, token, nil)
		doc := out["doc"].(map[string]any)
		data := doc["data"].(map[string]any)
		meta := data["meta"].(map[string]any)
		if code != http.StatusOK || out["exists"] != true || meta["a"] != float64(1) || meta["b"] != float64(3) {
			t.Fatalf("get after merge: %d %v", code, out)
		}
		if doc["version"] != float64(2) {
			t.Fatalf("version should be 2, got %v", doc["version"])
		}

		// update with sentinels: increment, arrayUnion, serverTimestamp, delete, dotted keys.
		code, out = call(r, "PATCH", "/api/db/doc?path="+path, token, map[string]any{
			"data": map[string]any{
				"count":     map[string]any{"__op": "increment", "value": 4},
				"tags":      map[string]any{"__op": "arrayUnion", "values": []any{"x", "y", "x"}},
				"updatedAt": map[string]any{"__op": "serverTimestamp"},
				"name":      map[string]any{"__op": "delete"},
				"meta.a":    9,
			},
		})
		if code != http.StatusOK {
			t.Fatalf("update: %d %v", code, out)
		}
		_, out = call(r, "GET", "/api/db/doc?path="+path, token, nil)
		data = out["doc"].(map[string]any)["data"].(map[string]any)
		if data["count"] != float64(5) || len(data["tags"].([]any)) != 2 || data["updatedAt"] == nil || data["name"] != nil {
			t.Fatalf("sentinel results wrong: %v", data)
		}
		if data["meta"].(map[string]any)["a"] != float64(9) {
			t.Fatalf("dotted update wrong: %v", data["meta"])
		}

		// update on a missing document fails.
		code, _ = call(r, "PATCH", "/api/db/doc?path=users/"+uid+"/rules/missing", token, map[string]any{"data": map[string]any{"a": 1}})
		if code != http.StatusNotFound {
			t.Fatalf("update missing: expected 404, got %d", code)
		}

		code, _ = call(r, "DELETE", "/api/db/doc?path="+path, token, nil)
		if code != http.StatusOK {
			t.Fatalf("delete: %d", code)
		}
		_, out = call(r, "GET", "/api/db/doc?path="+path, token, nil)
		if out["exists"] != false {
			t.Fatalf("deleted doc still exists: %v", out)
		}
	})
}

func TestDocumentAccessIsolation(t *testing.T) {
	forEachBackend(t, func(t *testing.T, r *gin.Engine) {
		tokenA, uidA := registerUser(t, r, "owner_a")
		tokenB, uidB := registerUser(t, r, "other_b")

		// A writes into its own scope.
		if code, out := call(r, "PUT", "/api/db/doc?path=users/"+uidA, tokenA, map[string]any{"data": map[string]any{"x": 1}}); code != http.StatusOK {
			t.Fatalf("A write own: %d %v", code, out)
		}
		// B cannot write into A's scope, nor read it.
		if code, _ := call(r, "PUT", "/api/db/doc?path=users/"+uidA, tokenB, map[string]any{"data": map[string]any{"x": 2}}); code != http.StatusForbidden {
			t.Fatalf("B write A's scope: expected 403, got %d", code)
		}
		if code, _ := call(r, "GET", "/api/db/doc?path=users/"+uidA, tokenB, nil); code != http.StatusForbidden {
			t.Fatalf("B read A's scope: expected 403, got %d", code)
		}

		// A top-level document claimed by someone else cannot be overwritten.
		if code, _ := call(r, "PUT", "/api/db/doc?path=mocks/m1", tokenA, map[string]any{"data": map[string]any{"ownerId": uidA}}); code != http.StatusOK {
			t.Fatalf("A create mock: %d", code)
		}
		if code, _ := call(r, "PUT", "/api/db/doc?path=mocks/m1", tokenB, map[string]any{"data": map[string]any{"v": 1}}); code != http.StatusForbidden {
			t.Fatalf("B overwrite A's mock: expected 403, got %d", code)
		}
		// Creating a document that claims another owner is refused.
		if code, _ := call(r, "PUT", "/api/db/doc?path=mocks/m2", tokenB, map[string]any{"data": map[string]any{"ownerId": uidA}}); code != http.StatusForbidden {
			t.Fatalf("B claim A as owner: expected 403, got %d", code)
		}

		// Queries only return the caller's own documents.
		_, _ = call(r, "POST", "/api/db/doc?collection=mocks", tokenB, map[string]any{"data": map[string]any{"ownerId": uidB, "type": "http"}})
		code, out := call(r, "POST", "/api/db/query", tokenB, map[string]any{
			"collection": "mocks",
			"where":      []any{map[string]any{"field": "ownerId", "op": "==", "value": uidA}},
		})
		if code != http.StatusOK || len(out["docs"].([]any)) != 0 {
			t.Fatalf("B query A's mocks should be empty: %d %v", code, out)
		}
	})
}

func TestQueryFiltersOrderLimit(t *testing.T) {
	forEachBackend(t, func(t *testing.T, r *gin.Engine) {
		token, uid := registerUser(t, r, "query_user")
		for i, name := range []string{"c", "a", "b", "d"} {
			_, _ = call(r, "POST", "/api/db/doc?collection=users/"+uid+"/items", token, map[string]any{
				"data": map[string]any{"name": name, "rank": 4 - i, "tags": []any{"t" + name}, "kind": map[string]any{"group": i % 2}},
			})
		}
		// A document without the orderBy field is excluded.
		_, _ = call(r, "POST", "/api/db/doc?collection=users/"+uid+"/items", token, map[string]any{"data": map[string]any{"name": "nope"}})

		code, out := call(r, "POST", "/api/db/query", token, map[string]any{
			"collection": "users/" + uid + "/items",
			"where":      []any{map[string]any{"field": "kind.group", "op": "==", "value": 0}},
			"orderBy":    []any{map[string]any{"field": "rank", "direction": "asc"}},
			"limit":      1,
		})
		docs := out["docs"].([]any)
		if code != http.StatusOK || len(docs) != 1 {
			t.Fatalf("query: %d %v", code, out)
		}
		// Group 0 holds "c" (rank 4) and "b" (rank 2); ascending with limit 1 returns "b".
		if name := docs[0].(map[string]any)["data"].(map[string]any)["name"]; name != "b" {
			t.Fatalf("expected smallest rank in group 0 (b), got %v", name)
		}

		code, out = call(r, "POST", "/api/db/query", token, map[string]any{
			"collection": "users/" + uid + "/items",
			"where":      []any{map[string]any{"field": "name", "op": "in", "value": []any{"a", "b"}}},
			"orderBy":    []any{map[string]any{"field": "name", "direction": "desc"}},
		})
		docs = out["docs"].([]any)
		if code != http.StatusOK || len(docs) != 2 || docs[0].(map[string]any)["data"].(map[string]any)["name"] != "b" {
			t.Fatalf("in + desc: %d %v", code, out)
		}

		code, out = call(r, "POST", "/api/db/query", token, map[string]any{
			"collection": "users/" + uid + "/items",
			"where":      []any{map[string]any{"field": "tags", "op": "array-contains", "value": "tc"}},
		})
		if code != http.StatusOK || len(out["docs"].([]any)) != 1 {
			t.Fatalf("array-contains: %d %v", code, out)
		}
	})
}

func TestBatchPreconditionIsAtomic(t *testing.T) {
	forEachBackend(t, func(t *testing.T, r *gin.Engine) {
		token, uid := registerUser(t, r, "batch_user")
		base := "users/" + uid + "/counters/"
		_, _ = call(r, "PUT", "/api/db/doc?path="+base+"c", token, map[string]any{"data": map[string]any{"n": 1}})

		zero := int64(0)
		stale := int64(7)
		// The second write expects a document that does not exist, which fails; the first must roll back.
		code, out := call(r, "POST", "/api/db/batch", token, map[string]any{
			"writes": []any{
				map[string]any{"type": "set", "path": base + "x", "data": map[string]any{"n": 1}},
				map[string]any{"type": "set", "path": base + "c", "data": map[string]any{"n": 99}, "precondition": map[string]any{"version": stale}},
			},
		})
		if code != http.StatusConflict || out["code"] != "FAILED_PRECONDITION" {
			t.Fatalf("expected conflict, got %d %v", code, out)
		}
		if _, out := call(r, "GET", "/api/db/doc?path="+base+"x", token, nil); out["exists"] != false {
			t.Fatalf("batch was not rolled back: %v", out)
		}

		code, out = call(r, "POST", "/api/db/batch", token, map[string]any{
			"writes": []any{
				map[string]any{"type": "set", "path": base + "x", "data": map[string]any{"n": 1}, "precondition": map[string]any{"version": zero}},
				map[string]any{"type": "delete", "path": base + "c"},
			},
		})
		if code != http.StatusOK {
			t.Fatalf("batch: %d %v", code, out)
		}
	})
}

func TestFunctionsAreNotEnabled(t *testing.T) {
	forEachBackend(t, func(t *testing.T, r *gin.Engine) {
		token, _ := registerUser(t, r, "fn_user")
		code, out := call(r, "POST", "/api/fn/teams-getTeamSubscriptionInfo", token, map[string]any{})
		if code != http.StatusNotImplemented || out["code"] != "NOT_ENABLED" {
			t.Fatalf("fn: %d %v", code, out)
		}
	})
}

func TestFileUploadDownloadDelete(t *testing.T) {
	forEachBackend(t, func(t *testing.T, r *gin.Engine) {
		tokenA, _ := registerUser(t, r, "file_a")
		tokenB, _ := registerUser(t, r, "file_b")

		upload := func(token string, body string) int {
			req := httptest.NewRequest("PUT", "/api/files/sessions/a/recording.json", strings.NewReader(body))
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("Authorization", "Bearer "+token)
			w := httptest.NewRecorder()
			r.ServeHTTP(w, req)
			return w.Code
		}
		if code := upload(tokenA, `{"events":[]}`); code != http.StatusOK {
			t.Fatalf("upload: %d", code)
		}

		get := func(token string) (int, string) {
			req := httptest.NewRequest("GET", "/api/files/sessions/a/recording.json", nil)
			req.Header.Set("Authorization", "Bearer "+token)
			w := httptest.NewRecorder()
			r.ServeHTTP(w, req)
			return w.Code, w.Body.String()
		}
		if code, body := get(tokenA); code != http.StatusOK || body != `{"events":[]}` {
			t.Fatalf("download: %d %q", code, body)
		}
		if code, _ := get(tokenB); code != http.StatusForbidden {
			t.Fatalf("other user download: expected 403, got %d", code)
		}

		req := httptest.NewRequest("DELETE", "/api/files/sessions/a/recording.json", nil)
		req.Header.Set("Authorization", "Bearer "+tokenB)
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		if w.Code != http.StatusForbidden {
			t.Fatalf("other user delete: expected 403, got %d", w.Code)
		}
	})
}

func TestHubDeliversOnlyToAllowedSubscribers(t *testing.T) {
	h := newHub()
	owner := h.subscribe("u1", "users/u1/rules")
	other := h.subscribe("u2", "users/u1/rules")
	defer h.unsubscribe(owner)
	defer h.unsubscribe(other)

	raw, _ := json.Marshal(map[string]any{"name": "x"})
	h.publish(nil, docEvent{Type: "upsert", Path: "users/u1/rules/r1", Owner: "u1", Data: raw, Version: 1})

	select {
	case ev := <-owner.ch:
		if ev.Path != "users/u1/rules/r1" {
			t.Fatalf("unexpected event %+v", ev)
		}
	case <-time.After(time.Second):
		t.Fatal("owner did not receive the event")
	}
	select {
	case ev := <-other.ch:
		t.Fatalf("other user received an event: %+v", ev)
	case <-time.After(50 * time.Millisecond):
	}
}

func TestStreamEndpointRejectsOtherUsersDocument(t *testing.T) {
	forEachBackend(t, func(t *testing.T, r *gin.Engine) {
		tokenA, uidA := registerUser(t, r, "stream_a")
		tokenB, _ := registerUser(t, r, "stream_b")
		_, _ = call(r, "PUT", "/api/db/doc?path=users/"+uidA+"/rules/r1", tokenA, map[string]any{"data": map[string]any{"x": 1}})

		req := httptest.NewRequest("GET", "/api/db/stream?path=users/"+uidA+"/rules/r1", nil)
		req.Header.Set("Authorization", "Bearer "+tokenB)
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		if w.Code != http.StatusForbidden {
			t.Fatalf("stream of other's doc: expected 403, got %d %s", w.Code, bytes.TrimSpace(w.Body.Bytes()))
		}
	})
}

func TestHubWildcardReceivesOnlyReadableChanges(t *testing.T) {
	h := newHub()
	mine := h.subscribe("u1", "")
	other := h.subscribe("u2", "")
	defer h.unsubscribe(mine)
	defer h.unsubscribe(other)

	h.publish(nil, docEvent{Type: "upsert", Path: "users/u1/rules/r1", Owner: "u1"})

	select {
	case <-mine.ch:
	default:
		t.Fatal("owner's wildcard subscriber should receive the change")
	}
	select {
	case <-other.ch:
		t.Fatal("another user's wildcard subscriber must not receive the change")
	default:
	}
}
