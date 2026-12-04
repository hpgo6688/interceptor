package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"gorm.io/gorm"
)

// isolateEnv clears every variable the config loader reads and points it at a temp dir.
func isolateEnv(t *testing.T) string {
	t.Helper()
	for _, k := range []string{
		"AUTH_CONFIG", "AUTH_HOST", "AUTH_PORT", "AUTH_DB_DRIVER", "AUTH_DB_DSN", "AUTH_DATABASE_URL",
		"AUTH_ALLOWED_ORIGINS", "AUTH_TOKEN_TTL_HOURS", "AUTH_JWT_SECRET",
	} {
		t.Setenv(k, "")
	}
	dir := t.TempDir()
	t.Setenv("AUTH_DATA_DIR", dir)
	// Run from an empty dir so a developer's real config.yaml is never picked up.
	t.Chdir(dir)
	return dir
}

func writeConfig(t *testing.T, dir, content string) string {
	t.Helper()
	path := filepath.Join(dir, "test-config.yaml")
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("AUTH_CONFIG", path)
	return path
}

func TestConfigDefaultsToSQLite(t *testing.T) {
	dir := isolateEnv(t)
	cfg, err := loadConfig()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.DBDriver != "sqlite" || cfg.DBDSN != filepath.Join(dir, "auth.db") {
		t.Fatalf("got %q %q", cfg.DBDriver, cfg.DBDSN)
	}
	if cfg.Host != "127.0.0.1" || cfg.Port != "8787" {
		t.Fatalf("unexpected listen address %s:%s", cfg.Host, cfg.Port)
	}
}

func TestConfigFileSelectsPostgres(t *testing.T) {
	dir := isolateEnv(t)
	writeConfig(t, dir, `
server:
  port: 9000
database:
  driver: postgres
  dsn: postgres://u:p@localhost:5432/x?sslmode=disable
`)
	cfg, err := loadConfig()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.DBDriver != "postgres" || !strings.HasPrefix(cfg.DBDSN, "postgres://") || cfg.Port != "9000" {
		t.Fatalf("got %+v", cfg)
	}
}

func TestEnvOverridesConfigFile(t *testing.T) {
	dir := isolateEnv(t)
	writeConfig(t, dir, "database:\n  driver: postgres\n  dsn: postgres://u:p@localhost/x\n")
	t.Setenv("AUTH_DB_DRIVER", "sqlite")
	t.Setenv("AUTH_DB_DSN", "")

	cfg, err := loadConfig()
	if err != nil {
		t.Fatal(err)
	}
	// Driver switched by env; the file's postgres DSN still applies unless overridden.
	if cfg.DBDriver != "sqlite" {
		t.Fatalf("driver = %q", cfg.DBDriver)
	}

	t.Setenv("AUTH_DB_DSN", filepath.Join(dir, "other.db"))
	if cfg, _ = loadConfig(); cfg.DBDSN != filepath.Join(dir, "other.db") {
		t.Fatalf("dsn = %q", cfg.DBDSN)
	}
}

func TestConfigErrors(t *testing.T) {
	dir := isolateEnv(t)

	t.Setenv("AUTH_DB_DRIVER", "postgres")
	if _, err := loadConfig(); err == nil || !strings.Contains(err.Error(), "requires a DSN") {
		t.Fatalf("postgres without DSN: %v", err)
	}

	t.Setenv("AUTH_DB_DRIVER", "oracle")
	if _, err := loadConfig(); err == nil || !strings.Contains(err.Error(), "supported:") {
		t.Fatalf("unknown driver: %v", err)
	}

	t.Setenv("AUTH_DB_DRIVER", "")
	t.Setenv("AUTH_CONFIG", filepath.Join(dir, "missing.yaml"))
	if _, err := loadConfig(); err == nil {
		t.Fatal("explicit config path that does not exist should fail")
	}
}

// A new database only needs RegisterDriver; selection by config then works unchanged.
func TestRegisterNewDriver(t *testing.T) {
	isolateEnv(t)
	RegisterDriver("fakedb", DriverSpec{
		Dialector:  func(dsn string) (gorm.Dialector, error) { return nil, nil },
		DefaultDSN: func(dataDir string) string { return "fake://" + dataDir },
	})
	t.Cleanup(func() { delete(drivers, "fakedb") })

	t.Setenv("AUTH_DB_DRIVER", "FakeDB") // names are case-insensitive
	cfg, err := loadConfig()
	if err != nil || cfg.DBDriver != "fakedb" || !strings.HasPrefix(cfg.DBDSN, "fake://") {
		t.Fatalf("got %+v, %v", cfg, err)
	}
}
