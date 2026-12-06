package main

import (
	"fmt"
	"log"
	"os"
	"sort"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

// DriverSpec describes one supported database.
//
// To add a new database (e.g. MySQL):
//  1. create driver_mysql.go,
//  2. call RegisterDriver("mysql", DriverSpec{...}) from an init() function,
//  3. add the GORM dialector dependency.
//
// Nothing else needs to change: it can then be selected with `database.driver: mysql`
// in config.yaml or AUTH_DB_DRIVER=mysql.
type DriverSpec struct {
	// Dialector builds the GORM dialector from the configured DSN.
	Dialector func(dsn string) (gorm.Dialector, error)
	// DefaultDSN returns the DSN to use when none is configured.
	// Leave nil when the DSN is mandatory (e.g. server databases with credentials).
	DefaultDSN func(dataDir string) string
}

var drivers = map[string]DriverSpec{}

// RegisterDriver makes a database selectable by name. Names are case-insensitive.
func RegisterDriver(name string, spec DriverSpec) {
	name = strings.ToLower(name)
	if _, exists := drivers[name]; exists {
		panic("database driver registered twice: " + name)
	}
	drivers[name] = spec
}

func lookupDriver(name string) (DriverSpec, error) {
	spec, ok := drivers[strings.ToLower(name)]
	if !ok {
		return DriverSpec{}, fmt.Errorf("unsupported database driver %q (supported: %s)",
			name, strings.Join(supportedDrivers(), ", "))
	}
	return spec, nil
}

func supportedDrivers() []string {
	names := make([]string, 0, len(drivers))
	for n := range drivers {
		names = append(names, n)
	}
	sort.Strings(names)
	return names
}

// openDB connects to the database selected in cfg and runs migrations.
func openDB(cfg *Config) (*gorm.DB, error) {
	spec, err := lookupDriver(cfg.DBDriver)
	if err != nil {
		return nil, err
	}
	dialector, err := spec.Dialector(cfg.DBDSN)
	if err != nil {
		return nil, err
	}

	db, err := gorm.Open(dialector, &gorm.Config{
		// Missing docs (users/{uid}, etc.) are normal; don't spam "record not found".
		Logger: logger.New(log.New(os.Stdout, "\r\n", log.LstdFlags), logger.Config{
			SlowThreshold:             200 * time.Millisecond,
			LogLevel:                  logger.Warn,
			IgnoreRecordNotFoundError: true,
			Colorful:                  true,
		}),
		TranslateError: true, // maps driver-specific unique violations to gorm.ErrDuplicatedKey
	})
	if err != nil {
		return nil, err
	}
	if err := db.AutoMigrate(&User{}, &Document{}, &FileRecord{}, &NodeRow{}); err != nil {
		return nil, err
	}
	return db, nil
}
