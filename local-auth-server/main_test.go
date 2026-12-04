package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
)

// testBackend describes one database the test suite runs against.
type testBackend struct {
	name string
	cfg  func(t *testing.T) *Config
}

// backends always includes SQLite. A second database is included when
// AUTH_TEST_DB_DSN is set (driver from AUTH_TEST_DB_DRIVER, default "postgres").
// NOTE: the test drops and recreates the `users` table in that database, so point it
// at a dedicated test database.
func backends() []testBackend {
	list := []testBackend{{
		name: "sqlite",
		cfg: func(t *testing.T) *Config {
			return &Config{DBDriver: "sqlite", DBDSN: filepath.Join(t.TempDir(), "auth.db")}
		},
	}}
	if dsn := os.Getenv("AUTH_TEST_DB_DSN"); dsn != "" {
		driver := pick(os.Getenv("AUTH_TEST_DB_DRIVER"), "postgres")
		list = append(list, testBackend{
			name: driver,
			cfg: func(t *testing.T) *Config {
				return &Config{DBDriver: driver, DBDSN: dsn}
			},
		})
	}
	return list
}

func newTestServer(t *testing.T, cfg *Config) *gin.Engine {
	t.Helper()
	gin.SetMode(gin.TestMode)

	db, err := openDB(cfg)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.DBDriver != "sqlite" {
		// Server databases are shared between tests: start every test from empty tables.
		for _, table := range []string{"users", "documents", "file_records", "node_rows"} {
			if err := db.Exec("DROP TABLE IF EXISTS " + table).Error; err != nil {
				t.Fatal(err)
			}
		}
		if err := db.AutoMigrate(&User{}, &Document{}, &FileRecord{}, &NodeRow{}); err != nil {
			t.Fatal(err)
		}
	}

	cfg.JWTSecret = []byte("test-secret-test-secret-test-secret")
	cfg.TokenTTL = time.Hour
	cfg.AllowedOrigins = []string{"http://localhost:41237"}
	if cfg.DataDir == "" {
		cfg.DataDir = t.TempDir()
	}
	return newRouter(&Server{cfg: cfg, db: db, hub: newHub(), nodeHub: newNodeHub()})
}

// forEachBackend runs fn once per configured database backend.
func forEachBackend(t *testing.T, fn func(t *testing.T, r *gin.Engine)) {
	t.Helper()
	for _, b := range backends() {
		b := b
		t.Run(b.name, func(t *testing.T) {
			fn(t, newTestServer(t, b.cfg(t)))
		})
	}
}

func call(r *gin.Engine, method, path, token string, body any) (int, map[string]any) {
	var buf bytes.Buffer
	if body != nil {
		_ = json.NewEncoder(&buf).Encode(body)
	}
	req := httptest.NewRequest(method, path, &buf)
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)
	out := map[string]any{}
	_ = json.Unmarshal(w.Body.Bytes(), &out)
	return w.Code, out
}

func TestRegisterLoginMe(t *testing.T) {
	forEachBackend(t, func(t *testing.T, r *gin.Engine) {
		creds := map[string]string{"username": "Alice_01", "password": "s3cretpass"}

		code, out := call(r, "POST", "/api/auth/register", "", creds)
		if code != http.StatusCreated || out["token"] == "" {
			t.Fatalf("register: %d %v", code, out)
		}

		// Username uniqueness is case-insensitive.
		code, out = call(r, "POST", "/api/auth/register", "", map[string]string{"username": "alice_01", "password": "anotherpass"})
		if code != http.StatusConflict || out["code"] != "USERNAME_TAKEN" {
			t.Fatalf("duplicate register: %d %v", code, out)
		}

		code, out = call(r, "POST", "/api/auth/login", "", map[string]string{"username": "ALICE_01", "password": "s3cretpass"})
		if code != http.StatusOK {
			t.Fatalf("login: %d %v", code, out)
		}
		token := out["token"].(string)

		code, out = call(r, "GET", "/api/auth/me", token, nil)
		user, _ := out["user"].(map[string]any)
		if code != http.StatusOK || user["username"] != "Alice_01" {
			t.Fatalf("me: %d %v", code, out)
		}

		if code, _ = call(r, "GET", "/api/auth/me", "", nil); code != http.StatusUnauthorized {
			t.Fatalf("me without token: %d", code)
		}
		if code, _ = call(r, "GET", "/api/auth/me", "garbage", nil); code != http.StatusUnauthorized {
			t.Fatalf("me with bad token: %d", code)
		}
	})
}

func TestValidation(t *testing.T) {
	forEachBackend(t, func(t *testing.T, r *gin.Engine) {
		cases := []map[string]string{
			{"username": "ab", "password": "longenough"},
			{"username": "bad name", "password": "longenough"},
			{"username": "validname", "password": "short"},
		}
		for _, c := range cases {
			if code, out := call(r, "POST", "/api/auth/register", "", c); code != http.StatusBadRequest {
				t.Fatalf("expected 400 for %v, got %d %v", c, code, out)
			}
		}
	})
}

func TestLoginLockout(t *testing.T) {
	forEachBackend(t, func(t *testing.T, r *gin.Engine) {
		call(r, "POST", "/api/auth/register", "", map[string]string{"username": "bob", "password": "correctpass"})

		for i := 0; i < maxFailedLogin; i++ {
			code, _ := call(r, "POST", "/api/auth/login", "", map[string]string{"username": "bob", "password": "wrongpass1"})
			if code != http.StatusUnauthorized {
				t.Fatalf("attempt %d: %d", i, code)
			}
		}
		// Locked even with the right password.
		code, out := call(r, "POST", "/api/auth/login", "", map[string]string{"username": "bob", "password": "correctpass"})
		if code != http.StatusTooManyRequests || out["code"] != "ACCOUNT_LOCKED" {
			t.Fatalf("expected lock, got %d %v", code, out)
		}
	})
}

func TestUnknownUser(t *testing.T) {
	forEachBackend(t, func(t *testing.T, r *gin.Engine) {
		code, out := call(r, "POST", "/api/auth/login", "", map[string]string{"username": "ghost", "password": "whatever123"})
		if code != http.StatusUnauthorized || out["code"] != "INVALID_CREDENTIALS" {
			t.Fatalf("got %d %v", code, out)
		}
	})
}
