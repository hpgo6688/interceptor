package main

import (
	"path/filepath"
	"strings"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
)

func init() {
	RegisterDriver("sqlite", DriverSpec{
		// DSN is a file path (or a full "file:..." URI).
		Dialector: func(dsn string) (gorm.Dialector, error) {
			if !strings.HasPrefix(dsn, "file:") {
				// WAL + busy_timeout keep concurrent requests from failing with "database is locked".
				dsn = "file:" + dsn + "?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_pragma=foreign_keys(1)"
			}
			return sqlite.Open(dsn), nil
		},
		DefaultDSN: func(dataDir string) string { return filepath.Join(dataDir, "auth.db") },
	})
}
