package main

import (
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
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
	if workspaceType == "" {
		workspaceType = "shared"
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
