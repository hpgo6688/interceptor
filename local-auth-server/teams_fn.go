package main

import (
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"gorm.io/gorm"
)

func newTeamID() string {
	return strings.ReplaceAll(uuid.NewString(), "-", "")[:20]
}

func (s *Server) fnTeamsCreateTeam(c *gin.Context, body json.RawMessage) {
	user := s.currentUser(c)
	if user == nil {
		fail(c, http.StatusUnauthorized, "UNAUTHENTICATED", "Sign in required")
		return
	}
	var in struct {
		TeamName string `json:"teamName"`
		Config   struct {
			Type string `json:"type"`
		} `json:"config"`
	}
	if err := bindFn(body, &in); err != nil {
		fail(c, http.StatusBadRequest, "BAD_REQUEST", "Invalid request body")
		return
	}
	name := strings.TrimSpace(in.TeamName)
	if name == "" {
		fail(c, http.StatusBadRequest, "BAD_REQUEST", "teamName is required")
		return
	}
	workspaceType := in.Config.Type
	if workspaceType == "" || workspaceType == "shared" {
		workspaceType = "SHARED"
	}

	teamID := newTeamID()
	now := time.Now().UTC().Format(time.RFC3339Nano)
	data := map[string]any{
		"name":          name,
		"owner":         user.ID,
		"workspaceType": workspaceType,
		"archived":      false,
		"deleted":       false,
		"createdAt":     now,
		"members": map[string]any{
			user.ID: map[string]any{
				"role":       teamRoleAdmin,
				"joinedAt":   now,
				"displayName": user.DisplayName,
			},
		},
	}
	if err := s.writeOwnedDoc("teams/"+teamID, user.ID, data, false); err != nil {
		failWithError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"teamId": teamID,
		"id":     teamID,
		"name":   name,
	})
}

func (s *Server) fnTeamsGetTeamInfo(c *gin.Context, body json.RawMessage) {
	user := s.currentUser(c)
	if user == nil {
		fail(c, http.StatusUnauthorized, "UNAUTHENTICATED", "Sign in required")
		return
	}
	var in struct {
		TeamID string `json:"teamId"`
	}
	if err := bindFn(body, &in); err != nil || strings.TrimSpace(in.TeamID) == "" {
		fail(c, http.StatusBadRequest, "BAD_REQUEST", "teamId is required")
		return
	}
	_, data, err := loadTeamData(s.db, in.TeamID)
	if err != nil {
		failWithError(c, err)
		return
	}
	if data == nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "Team not found"})
		return
	}
	if deleted, _ := data["deleted"].(bool); deleted {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "Team not found"})
		return
	}
	if !isTeamMemberRole(teamRoleFromData(data, user.ID)) {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "Not a team member"})
		return
	}

	members, _ := data["members"].(map[string]any)
	info := gin.H{
		"id":            in.TeamID,
		"name":          data["name"],
		"owner":         data["owner"],
		"archived":      data["archived"],
		"deleted":       data["deleted"],
		"workspaceType": data["workspaceType"],
		"createdAt":     data["createdAt"],
		"members":       members,
		"accessCount":   len(members),
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": info})
}

func (s *Server) fnTeamsDeleteTeam(c *gin.Context, body json.RawMessage) {
	user := s.currentUser(c)
	if user == nil {
		fail(c, http.StatusUnauthorized, "UNAUTHENTICATED", "Sign in required")
		return
	}
	var in struct {
		TeamID string `json:"teamId"`
	}
	if err := bindFn(body, &in); err != nil || strings.TrimSpace(in.TeamID) == "" {
		fail(c, http.StatusBadRequest, "BAD_REQUEST", "teamId is required")
		return
	}

	doc, data, err := loadTeamData(s.db, in.TeamID)
	if err != nil {
		failWithError(c, err)
		return
	}
	if doc == nil || data == nil {
		fail(c, http.StatusNotFound, "NOT_FOUND", "Team not found")
		return
	}
	owner, _ := data["owner"].(string)
	if owner != user.ID {
		fail(c, http.StatusForbidden, "PERMISSION_DENIED", "Only owner can delete the workspace")
		return
	}
	if deleted, _ := data["deleted"].(bool); deleted {
		c.JSON(http.StatusOK, gin.H{"success": true, "teamId": in.TeamID})
		return
	}

	if err := s.deleteTeamAndRelated(in.TeamID, data); err != nil {
		failWithError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "teamId": in.TeamID})
}

// deleteTeamAndRelated soft-deletes the team doc (listener filters deleted) and removes
// invites, teamSync tree, and team-scoped environment docs.
func (s *Server) deleteTeamAndRelated(teamID string, data map[string]any) error {
	data["deleted"] = true
	data["archived"] = true
	data["deletedAt"] = time.Now().UTC().Format(time.RFC3339Nano)
	owner, _ := data["owner"].(string)
	if err := s.writeOwnedDoc("teams/"+teamID, owner, data, false); err != nil {
		return err
	}

	// Invites for this team.
	var invites []Document
	if err := s.db.Where("parent = ?", "invites").Find(&invites).Error; err != nil {
		return err
	}
	for _, inv := range invites {
		invData, err := decodeData(inv.Data)
		if err != nil {
			continue
		}
		if tid, _ := invData["teamId"].(string); tid != teamID {
			continue
		}
		if err := s.deleteDocPath(inv.Path); err != nil {
			return err
		}
	}

	// Team-scoped environments: environments/team-{id}/...
	ownerKey := "team-" + teamID
	envPrefix := "environments/" + ownerKey
	var envDocs []Document
	if err := s.db.Where("path = ? OR path LIKE ?", envPrefix, likeEscape(envPrefix)+"/%").Find(&envDocs).Error; err != nil {
		return err
	}
	for _, d := range envDocs {
		if err := s.deleteDocPath(d.Path); err != nil {
			return err
		}
	}

	// RTDB teamSync/{teamId}/...
	if err := s.db.Transaction(func(tx *gorm.DB) error {
		return deleteSubtree(tx, "teamSync/"+teamID)
	}); err != nil {
		return err
	}
	s.nodeHub.publish(s.db, nodeEvent{Path: "teamSync/" + teamID, Owner: teamOwnerTag(teamID)})
	return nil
}

func (s *Server) deleteDocPath(path string) error {
	existing, err := loadDoc(s.db, path)
	if err != nil {
		return err
	}
	if existing == nil {
		return nil
	}
	raw := json.RawMessage(existing.Data)
	if err := s.db.Where("path = ?", path).Delete(&Document{}).Error; err != nil {
		return err
	}
	s.hub.publish(s.db, docEvent{
		Type:    "delete",
		Path:    path,
		Owner:   existing.Owner,
		Data:    raw,
		Version: existing.Version + 1,
	})
	return nil
}

func (s *Server) fnTeamsGetTeamUsers(c *gin.Context, body json.RawMessage) {
	user := s.currentUser(c)
	if user == nil {
		fail(c, http.StatusUnauthorized, "UNAUTHENTICATED", "Sign in required")
		return
	}
	var in struct {
		TeamID string `json:"teamId"`
	}
	if err := bindFn(body, &in); err != nil || strings.TrimSpace(in.TeamID) == "" {
		fail(c, http.StatusBadRequest, "BAD_REQUEST", "teamId is required")
		return
	}
	_, data, err := loadTeamData(s.db, in.TeamID)
	if err != nil {
		failWithError(c, err)
		return
	}
	if data == nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "Team not found", "users": []any{}})
		return
	}
	if !isTeamMemberRole(teamRoleFromData(data, user.ID)) {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "Not a team member", "users": []any{}})
		return
	}

	owner, _ := data["owner"].(string)
	members, _ := data["members"].(map[string]any)
	users := make([]map[string]any, 0, len(members))
	for uid, raw := range members {
		entry, _ := raw.(map[string]any)
		role, _ := entry["role"].(string)
		displayName, _ := entry["displayName"].(string)
		email := ""
		photoURL := ""
		if u, err := s.findUserByID(uid); err == nil && u != nil {
			if displayName == "" {
				displayName = u.DisplayName
			}
			email = u.Username // local accounts have no email; username is the identity
		}
		if displayName == "" {
			displayName = uid
		}
		users = append(users, map[string]any{
			"id":          uid,
			"displayName": displayName,
			"photoUrl":    photoURL,
			"email":       email,
			"role":        role,
			"isAdmin":     role == teamRoleAdmin,
			"isOwner":     uid == owner,
		})
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "users": users})
}

func (s *Server) fnTeamsIsTeamAdmin(c *gin.Context, body json.RawMessage) {
	user := s.currentUser(c)
	if user == nil {
		fail(c, http.StatusUnauthorized, "UNAUTHENTICATED", "Sign in required")
		return
	}
	var in struct {
		TeamID string `json:"teamId"`
	}
	if err := bindFn(body, &in); err != nil || strings.TrimSpace(in.TeamID) == "" {
		fail(c, http.StatusBadRequest, "BAD_REQUEST", "teamId is required")
		return
	}
	role, err := teamRole(s.db, in.TeamID, user.ID)
	if err != nil {
		failWithError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"isAdmin": isTeamAdminRole(role),
	})
}

func (s *Server) findUserByID(id string) (*User, error) {
	var u User
	err := s.db.Where("id = ?", id).First(&u).Error
	if err != nil {
		return nil, err
	}
	return &u, nil
}

func (s *Server) findUserByUsername(name string) (*User, error) {
	var u User
	err := s.db.Where("username_lower = ?", strings.ToLower(strings.TrimSpace(name))).First(&u).Error
	if err != nil {
		return nil, err
	}
	return &u, nil
}
