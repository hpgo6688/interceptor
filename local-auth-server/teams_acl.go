package main

import (
	"encoding/json"
	"strings"
	"time"

	"gorm.io/gorm"
)

const (
	teamRoleAdmin = "admin"
	teamRoleWrite = "write"
	teamRoleRead  = "read"
)

// teamRoleFromData returns the caller's role on a team document, or "" if not a member.
func teamRoleFromData(data map[string]any, uid string) string {
	if data == nil || uid == "" {
		return ""
	}
	members, _ := data["members"].(map[string]any)
	if members == nil {
		return ""
	}
	entry, _ := members[uid].(map[string]any)
	if entry == nil {
		return ""
	}
	role, _ := entry["role"].(string)
	return role
}

func isTeamMemberRole(role string) bool {
	switch role {
	case teamRoleAdmin, teamRoleWrite, teamRoleRead:
		return true
	default:
		return false
	}
}

func isTeamAdminRole(role string) bool {
	return role == teamRoleAdmin
}

func canWriteTeamContent(role string) bool {
	return role == teamRoleAdmin || role == teamRoleWrite
}

// teamRole loads teams/{teamID} and returns the user's role, or "".
func teamRole(db *gorm.DB, teamID, uid string) (string, error) {
	if db == nil || teamID == "" || uid == "" {
		return "", nil
	}
	doc, err := loadDoc(db, "teams/"+teamID)
	if err != nil {
		return "", err
	}
	if doc == nil {
		return "", nil
	}
	data, err := decodeData(doc.Data)
	if err != nil {
		return "", err
	}
	return teamRoleFromData(data, uid), nil
}

func isTeamMember(db *gorm.DB, teamID, uid string) bool {
	role, err := teamRole(db, teamID, uid)
	return err == nil && isTeamMemberRole(role)
}

// docReadable reports whether uid may read the document at segs.
// For teams/* and team-owned scoped roots (environments/team-…), membership is required.
func docReadable(db *gorm.DB, segs []string, owner, uid string, data json.RawMessage) bool {
	if len(segs) == 0 {
		return false
	}
	if publicReadRoots[segs[0]] {
		return true
	}
	if segs[0] == "teams" && len(segs) >= 2 {
		if len(data) > 0 {
			m, err := decodeData(string(data))
			if err == nil && isTeamMemberRole(teamRoleFromData(m, uid)) {
				return true
			}
		}
		if db != nil {
			role, err := teamRole(db, segs[1], uid)
			return err == nil && isTeamMemberRole(role)
		}
		return false
	}
	if teamID, ok := teamIDFromScopedPath(segs); ok {
		return isTeamMember(db, teamID, uid)
	}
	if teamID, ok := teamIDFromOwnerSegment(owner); ok {
		return isTeamMember(db, teamID, uid)
	}
	return owner != "" && owner == uid
}

func rtdbTeamID(segs []string) (string, bool) {
	if len(segs) >= 2 && segs[0] == "teamSync" && segs[1] != "" {
		return segs[1], true
	}
	return "", false
}

func teamOwnerTag(teamID string) string {
	return "team:" + teamID
}

// writeOwnedDoc creates or replaces a document as the given owner, bypassing client ACL.
// Used by team/invite callable handlers. Publishes a change event when successful.
func (s *Server) writeOwnedDoc(path, owner string, data map[string]any, merge bool) error {
	segs, err := splitPath(path)
	if err != nil {
		return err
	}
	if !isDocumentPath(segs) {
		return badRequest("Path must point to a document")
	}
	path = strings.Join(segs, "/")

	existing, err := loadDoc(s.db, path)
	if err != nil {
		return err
	}

	merged := map[string]any{}
	if existing != nil && merge {
		if merged, err = decodeData(existing.Data); err != nil {
			return err
		}
	}
	now := time.Now().UTC()
	nowStr := now.Format(time.RFC3339Nano)
	for k, v := range data {
		if err := applyField(merged, []string{k}, v, nowStr, true); err != nil {
			return err
		}
	}
	raw, err := json.Marshal(merged)
	if err != nil {
		return err
	}

	var version int64 = 1
	evOwner := owner
	if existing != nil {
		version = existing.Version + 1
		evOwner = existing.Owner
		err = s.db.Model(&Document{}).Where("path = ?", path).Updates(map[string]any{
			"data":       string(raw),
			"version":    version,
			"updated_at": now,
		}).Error
	} else {
		err = s.db.Create(&Document{
			Path:      path,
			Parent:    parentPath(segs),
			ID:        segs[len(segs)-1],
			Owner:     owner,
			Data:      string(raw),
			Version:   version,
			CreatedAt: now,
			UpdatedAt: now,
		}).Error
	}
	if err != nil {
		return err
	}
	s.hub.publish(s.db, docEvent{Type: "upsert", Path: path, Owner: evOwner, Data: raw, Version: version})
	return nil
}

// loadTeamData returns the team document and decoded data, or (nil, nil, nil) if missing.
func loadTeamData(db *gorm.DB, teamID string) (*Document, map[string]any, error) {
	doc, err := loadDoc(db, "teams/"+teamID)
	if err != nil || doc == nil {
		return doc, nil, err
	}
	data, err := decodeData(doc.Data)
	if err != nil {
		return nil, nil, err
	}
	return doc, data, nil
}
