package main

import (
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

func init() {
	RegisterDriver("postgres", DriverSpec{
		// DSN is a connection URL, e.g. postgres://user:pass@localhost:5432/requestly_auth?sslmode=disable
		// No DefaultDSN: credentials must be configured explicitly.
		Dialector: func(dsn string) (gorm.Dialector, error) {
			return postgres.Open(dsn), nil
		},
	})
}
