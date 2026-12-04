package main

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"gopkg.in/yaml.v3"
)

// Config is the resolved runtime configuration.
//
// Sources, highest priority first: environment variables, the YAML config file, defaults.
// The config file is ./config.yaml, or the path in AUTH_CONFIG (see config.example.yaml).
type Config struct {
	Host           string
	Port           string
	DataDir        string
	DBDriver       string // name registered with RegisterDriver, e.g. "sqlite", "postgres"
	DBDSN          string // driver-specific connection string
	JWTSecret      []byte
	TokenTTL       time.Duration
	AllowedOrigins []string
}

// fileConfig mirrors config.yaml.
type fileConfig struct {
	DataDir string `yaml:"data_dir"`
	Server  struct {
		Host           string   `yaml:"host"`
		Port           string   `yaml:"port"`
		AllowedOrigins []string `yaml:"allowed_origins"`
		TokenTTLHours  int      `yaml:"token_ttl_hours"`
	} `yaml:"server"`
	Database struct {
		Driver string `yaml:"driver"`
		DSN    string `yaml:"dsn"`
	} `yaml:"database"`
}

const defaultConfigFile = "config.yaml"

// pick returns the first non-blank value.
func pick(values ...string) string {
	for _, v := range values {
		if v = strings.TrimSpace(v); v != "" {
			return v
		}
	}
	return ""
}

func splitList(s string) []string {
	var out []string
	for _, part := range strings.Split(s, ",") {
		if part = strings.TrimSpace(part); part != "" {
			out = append(out, part)
		}
	}
	return out
}

func readConfigFile() (*fileConfig, error) {
	path := os.Getenv("AUTH_CONFIG")
	explicit := path != ""
	if !explicit {
		path = defaultConfigFile
	}

	raw, err := os.ReadFile(path)
	if err != nil {
		// The default file is optional; an explicitly requested one must exist.
		if errors.Is(err, fs.ErrNotExist) && !explicit {
			return &fileConfig{}, nil
		}
		return nil, fmt.Errorf("cannot read config file %q: %w", path, err)
	}

	fc := &fileConfig{}
	if err := yaml.Unmarshal(raw, fc); err != nil {
		return nil, fmt.Errorf("invalid config file %q: %w", path, err)
	}
	return fc, nil
}

func loadConfig() (*Config, error) {
	fc, err := readConfigFile()
	if err != nil {
		return nil, err
	}

	dataDir := pick(os.Getenv("AUTH_DATA_DIR"), fc.DataDir, "./data")
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		return nil, fmt.Errorf("cannot create data dir %q: %w", dataDir, err)
	}

	ttlHours := fc.Server.TokenTTLHours
	if v := os.Getenv("AUTH_TOKEN_TTL_HOURS"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil {
			return nil, fmt.Errorf("invalid AUTH_TOKEN_TTL_HOURS %q", v)
		}
		ttlHours = n
	}
	if ttlHours <= 0 {
		ttlHours = 24 * 30
	}

	origins := splitList(os.Getenv("AUTH_ALLOWED_ORIGINS"))
	if len(origins) == 0 {
		origins = fc.Server.AllowedOrigins
	}
	if len(origins) == 0 {
		origins = []string{"http://localhost:41237", "http://127.0.0.1:41237"}
	}

	driver, dsn, err := resolveDatabase(fc, dataDir)
	if err != nil {
		return nil, err
	}

	secret, err := loadOrCreateSecret(dataDir)
	if err != nil {
		return nil, err
	}

	return &Config{
		// Bind to loopback by default: this is a local-only service.
		Host:           pick(os.Getenv("AUTH_HOST"), fc.Server.Host, "127.0.0.1"),
		Port:           pick(os.Getenv("AUTH_PORT"), fc.Server.Port, "8787"),
		DataDir:        dataDir,
		DBDriver:       driver,
		DBDSN:          dsn,
		JWTSecret:      secret,
		TokenTTL:       time.Duration(ttlHours) * time.Hour,
		AllowedOrigins: origins,
	}, nil
}

// resolveDatabase picks the driver and DSN from env/file/defaults and validates them
// against the driver registry.
func resolveDatabase(fc *fileConfig, dataDir string) (driver, dsn string, err error) {
	driver = strings.ToLower(pick(os.Getenv("AUTH_DB_DRIVER"), fc.Database.Driver, "sqlite"))
	spec, err := lookupDriver(driver)
	if err != nil {
		return "", "", err
	}

	// AUTH_DATABASE_URL is kept as an alias of AUTH_DB_DSN.
	dsn = pick(os.Getenv("AUTH_DB_DSN"), os.Getenv("AUTH_DATABASE_URL"), fc.Database.DSN)
	if dsn == "" {
		if spec.DefaultDSN == nil {
			return "", "", fmt.Errorf(
				"database driver %q requires a DSN: set database.dsn in config.yaml or AUTH_DB_DSN", driver)
		}
		dsn = spec.DefaultDSN(dataDir)
	}
	return driver, dsn, nil
}

// loadOrCreateSecret returns the JWT signing secret. It comes from AUTH_JWT_SECRET
// when set; otherwise a random secret is generated once and persisted in the data
// dir, so issued tokens survive restarts.
func loadOrCreateSecret(dataDir string) ([]byte, error) {
	if s := strings.TrimSpace(os.Getenv("AUTH_JWT_SECRET")); s != "" {
		return []byte(s), nil
	}

	path := filepath.Join(dataDir, "jwt_secret")
	if b, err := os.ReadFile(path); err == nil && len(strings.TrimSpace(string(b))) >= 32 {
		return []byte(strings.TrimSpace(string(b))), nil
	}

	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		return nil, fmt.Errorf("cannot generate jwt secret: %w", err)
	}
	secret := hex.EncodeToString(raw)
	if err := os.WriteFile(path, []byte(secret), 0o600); err != nil {
		return nil, fmt.Errorf("cannot persist jwt secret: %w", err)
	}
	return []byte(secret), nil
}
