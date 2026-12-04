package main

import "time"

// User is a locally stored account. No email is required: the username is the identity.
type User struct {
	ID            string `gorm:"primaryKey;size:36"`
	Username      string `gorm:"size:32;not null"`             // as typed by the user
	UsernameLower string `gorm:"size:32;not null;uniqueIndex"` // normalized, used for uniqueness/lookup
	DisplayName   string `gorm:"size:64;not null"`
	PasswordHash  string `gorm:"size:100;not null"`

	FailedAttempts int
	LockedUntil    *time.Time

	CreatedAt time.Time
	UpdatedAt time.Time
}

// Document is one record of the generic document store. Paths follow Firestore conventions:
// an odd number of segments is a collection, an even number is a document, e.g. "users/u1/rules/r1".
type Document struct {
	Path      string    `gorm:"primaryKey;size:1024"`
	Parent    string    `gorm:"size:1024;not null;index:idx_documents_parent_owner,priority:1"`
	ID        string    `gorm:"size:255;not null"`
	Owner     string    `gorm:"size:64;not null;index:idx_documents_parent_owner,priority:2"`
	Data      string    `gorm:"type:text;not null"` // JSON object
	Version   int64     `gorm:"not null"`
	CreatedAt time.Time `gorm:"not null"`
	UpdatedAt time.Time `gorm:"not null"`
}

// FileRecord is the metadata of an uploaded file. The bytes live on disk under the data dir.
type FileRecord struct {
	Path        string `gorm:"primaryKey;size:1024"`
	Owner       string `gorm:"size:64;not null;index"`
	ContentType string `gorm:"size:255"`
	Size        int64
	UpdatedAt   time.Time
}
