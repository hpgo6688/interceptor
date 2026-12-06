package main

import (
	"fmt"
	"strings"
)

// userScopedRoots are top-level collections whose second path segment is the owner key:
// either a user uid ("environments/{uid}/...") or a team workspace ("environments/team-{teamId}/...").
// Personal paths are uid-only; team-* paths require team membership (see teams_acl.go).
var userScopedRoots = map[string]bool{
	"users":                   true,
	"environments":            true,
	"trash":                   true,
	"user-mocks-metadata":     true,
	"individualSubscriptions": true,
}

// teamIDFromOwnerSegment parses "team-{teamId}" owner keys used by the app (getOwnerId).
func teamIDFromOwnerSegment(seg string) (string, bool) {
	const prefix = "team-"
	if strings.HasPrefix(seg, prefix) {
		id := strings.TrimPrefix(seg, prefix)
		if id != "" {
			return id, true
		}
	}
	return "", false
}

// teamIDFromScopedPath returns the team id when segs address a team-owned userScoped root.
func teamIDFromScopedPath(segs []string) (string, bool) {
	if len(segs) >= 2 && userScopedRoots[segs[0]] {
		return teamIDFromOwnerSegment(segs[1])
	}
	return "", false
}

// publicReadRoots can be read by any signed-in user. They cannot be written through the API.
var publicReadRoots = map[string]bool{
	"templates": true,
}

const (
	maxPathSegments = 32
	maxPathLen      = 1024
)

// apiError is returned by store operations and mapped to an HTTP response.
type apiError struct {
	Status  int
	Code    string
	Message string
}

func (e *apiError) Error() string { return e.Code + ": " + e.Message }

func badRequest(msg string) error {
	return &apiError{Status: 400, Code: "BAD_REQUEST", Message: msg}
}

func permissionDenied() error {
	return &apiError{Status: 403, Code: "PERMISSION_DENIED", Message: "Permission denied"}
}

func notFound() error {
	return &apiError{Status: 404, Code: "NOT_FOUND", Message: "Document does not exist"}
}

func preconditionFailed() error {
	return &apiError{Status: 409, Code: "FAILED_PRECONDITION", Message: "Document was changed by someone else"}
}

// splitPath validates a Firestore-style path and returns its segments.
func splitPath(p string) ([]string, error) {
	p = strings.Trim(p, "/")
	if p == "" {
		return nil, badRequest("Path is required")
	}
	if len(p) > maxPathLen {
		return nil, badRequest("Path is too long")
	}
	segs := strings.Split(p, "/")
	if len(segs) > maxPathSegments {
		return nil, badRequest("Path has too many segments")
	}
	for _, s := range segs {
		if s == "" || s == "." || s == ".." {
			return nil, badRequest(fmt.Sprintf("Invalid path segment %q", s))
		}
	}
	return segs, nil
}

// isDocumentPath reports whether the segments address a document (even count) rather than a collection.
func isDocumentPath(segs []string) bool { return len(segs)%2 == 0 }

// parentPath returns the collection path that contains the given path.
func parentPath(segs []string) string { return strings.Join(segs[:len(segs)-1], "/") }

// ownerFromPath returns the owner encoded in a user-scoped path.
func ownerFromPath(segs []string) (string, bool) {
	if len(segs) >= 2 && userScopedRoots[segs[0]] {
		return segs[1], true
	}
	return "", false
}

// readable reports whether uid may read a document with the given owner.
// Prefer docReadable when document data or DB access is available (teams membership).
func readable(segs []string, owner, uid string) bool {
	return docReadable(nil, segs, owner, uid, nil)
}
