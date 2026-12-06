package main

import (
	"net/http"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestRealtimeNodeSetUpdateRemove(t *testing.T) {
	forEachBackend(t, func(t *testing.T, r *gin.Engine) {
		token, uid := registerUser(t, r, "rtdb_user")
		base := "/api/rtdb/value?path=users/" + uid

		code, out := call(r, "PUT", base+"/profile", token, map[string]any{
			"value": map[string]any{"name": "Ann", "prefs": map[string]any{"theme": "dark"}, "tags": []any{"a", "b"}},
		})
		if code != http.StatusOK {
			t.Fatalf("set: %d %v", code, out)
		}

		// update: children are replaced one by one; null removes a child.
		code, out = call(r, "PATCH", base+"/profile", token, map[string]any{
			"value": map[string]any{"name": "Anna", "prefs/theme": "light", "tags": nil},
		})
		if code != http.StatusOK {
			t.Fatalf("update: %d %v", code, out)
		}

		_, out = call(r, "GET", base+"/profile", token, nil)
		value := out["value"].(map[string]any)
		prefs := value["prefs"].(map[string]any)
		if value["name"] != "Anna" || prefs["theme"] != "light" || value["tags"] != nil {
			t.Fatalf("unexpected value after update: %v", value)
		}

		_, _ = call(r, "DELETE", base+"/profile", token, nil)
		_, out = call(r, "GET", base+"/profile", token, nil)
		if out["value"] != nil {
			t.Fatalf("node not removed: %v", out)
		}
	})
}

func TestRealtimeNodeReplacesLeafAbove(t *testing.T) {
	forEachBackend(t, func(t *testing.T, r *gin.Engine) {
		token, uid := registerUser(t, r, "rtdb_leaf")
		base := "/api/rtdb/value?path=users/" + uid

		_, _ = call(r, "PUT", base+"/a", token, map[string]any{"value": "scalar"})
		_, _ = call(r, "PUT", base+"/a/b", token, map[string]any{"value": 2})

		_, out := call(r, "GET", base+"/a", token, nil)
		if m, ok := out["value"].(map[string]any); !ok || m["b"] != float64(2) {
			t.Fatalf("expected object at a, got %v", out)
		}
	})
}

func TestRealtimeNodeAccess(t *testing.T) {
	forEachBackend(t, func(t *testing.T, r *gin.Engine) {
		tokenA, uidA := registerUser(t, r, "rtdb_a")
		tokenB, _ := registerUser(t, r, "rtdb_b")

		_, _ = call(r, "PUT", "/api/rtdb/value?path=users/"+uidA+"/profile", tokenA, map[string]any{"value": map[string]any{"x": 1}})

		if code, _ := call(r, "PUT", "/api/rtdb/value?path=users/"+uidA+"/profile", tokenB, map[string]any{"value": 1}); code != http.StatusForbidden {
			t.Fatalf("B write A's node: expected 403, got %d", code)
		}
		_, out := call(r, "GET", "/api/rtdb/value?path=users/"+uidA+"/profile", tokenB, nil)
		if out["value"] != nil {
			t.Fatalf("B read A's node: expected nothing, got %v", out)
		}

		// Global config is readable by all users but cannot be written through the API.
		if code, _ := call(r, "PUT", "/api/rtdb/value?path=globalBlockConfig/domain/x", tokenA, map[string]any{"value": true}); code != http.StatusForbidden {
			t.Fatalf("write to global config: expected 403, got %d", code)
		}
	})
}

func TestRealtimePublicRootsReadableWithoutSignIn(t *testing.T) {
	forEachBackend(t, func(t *testing.T, r *gin.Engine) {
		// Public roots are readable without a token (value may be empty). Writes through the API are denied.
		code, out := call(r, "GET", "/api/rtdb/value?path=_appData/version", "", nil)
		if code != http.StatusOK {
			t.Fatalf("anonymous read of public root: %d %v", code, out)
		}
		if code, _ := call(r, "PUT", "/api/rtdb/value?path=_appData/version", "", map[string]any{"value": "x"}); code != http.StatusUnauthorized {
			t.Fatalf("anonymous write to public root: %d", code)
		}

		// Anonymous read of a private path is rejected.
		if code, _ := call(r, "GET", "/api/rtdb/value?path=users/someone/profile", "", nil); code != http.StatusUnauthorized {
			t.Fatalf("anonymous read of private path: %d", code)
		}
	})
}

func TestNodeHubWildcardReceivesOnlyReadableChanges(t *testing.T) {
	h := newNodeHub()
	mine := h.subscribe("u1", "")
	other := h.subscribe("u2", "")
	defer h.unsubscribe(mine)
	defer h.unsubscribe(other)

	h.publish(nil, nodeEvent{Path: "users/u1/profile", Owner: "u1"})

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
