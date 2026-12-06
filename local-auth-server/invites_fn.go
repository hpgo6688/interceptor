package main

import (
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
)

const (
	inviteStatusPending  = "pending"
	inviteStatusAccepted = "accepted"
	inviteStatusRevoked  = "revoked"

	inviteUsageOnce   = "once"
	inviteUsageMulti  = "multiple"
	inviteTypeEmail   = "email"
	inviteTypePublic  = "public"
	inviteTypeDomain  = "domain"
)

func newInviteID() string {
	return strings.ReplaceAll(uuid.NewString(), "-", "")
}

func (s *Server) loadInvite(inviteID string) (*Document, map[string]any, error) {
	doc, err := loadDoc(s.db, "invites/"+inviteID)
	if err != nil || doc == nil {
		return doc, nil, err
	}
	data, err := decodeData(doc.Data)
	if err != nil {
		return nil, nil, err
	}
	return doc, data, nil
}

func (s *Server) requireTeamAdmin(c *gin.Context, teamID, uid string) (map[string]any, bool) {
	_, data, err := loadTeamData(s.db, teamID)
	if err != nil {
		failWithError(c, err)
		return nil, false
	}
	if data == nil {
		fail(c, http.StatusNotFound, "NOT_FOUND", "Team not found")
		return nil, false
	}
	if !isTeamAdminRole(teamRoleFromData(data, uid)) {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "Only admins can manage invites"})
		return nil, false
	}
	return data, true
}

func (s *Server) fnInvitesCreateTeamInvites(c *gin.Context, body json.RawMessage) {
	user := s.currentUser(c)
	if user == nil {
		fail(c, http.StatusUnauthorized, "UNAUTHENTICATED", "Sign in required")
		return
	}
	var in struct {
		TeamID          string   `json:"teamId"`
		Emails          []string `json:"emails"`
		Role            string   `json:"role"`
		TeamName        string   `json:"teamName"`
		NumberOfMembers int      `json:"numberOfMembers"`
		Source          string   `json:"source"`
	}
	if err := bindFn(body, &in); err != nil || strings.TrimSpace(in.TeamID) == "" {
		fail(c, http.StatusBadRequest, "BAD_REQUEST", "teamId and emails are required")
		return
	}
	teamData, ok := s.requireTeamAdmin(c, in.TeamID, user.ID)
	if !ok {
		return
	}
	role := in.Role
	if role == "" {
		role = teamRoleWrite
	}
	teamName := in.TeamName
	if teamName == "" {
		teamName, _ = teamData["name"].(string)
	}
	now := time.Now().UTC().Format(time.RFC3339Nano)
	created := 0
	for _, rawEmail := range in.Emails {
		email := strings.TrimSpace(rawEmail)
		if email == "" {
			continue
		}
		inviteID := newInviteID()
		data := map[string]any{
			"email":     email,
			"emailLower": strings.ToLower(email),
			"teamId":    in.TeamID,
			"role":      role,
			"status":    inviteStatusPending,
			"usage":     inviteUsageOnce,
			"type":      inviteTypeEmail,
			"public":    false,
			"createdBy": user.ID,
			"createdAt": now,
			"metadata": map[string]any{
				"teamId":            in.TeamID,
				"teamName":          teamName,
				"ownerDisplayName":  user.DisplayName,
				"teamAccessCount":   in.NumberOfMembers,
				"source":            in.Source,
			},
		}
		if err := s.writeOwnedDoc("invites/"+inviteID, user.ID, data, false); err != nil {
			failWithError(c, err)
			return
		}
		created++
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "created": created})
}

func (s *Server) findCommonInviteForTeam(teamID string) (string, map[string]any, error) {
	var rows []Document
	if err := s.db.Where("parent = ?", "invites").Find(&rows).Error; err != nil {
		return "", nil, err
	}
	for _, row := range rows {
		data, err := decodeData(row.Data)
		if err != nil {
			continue
		}
		if tid, _ := data["teamId"].(string); tid != teamID {
			continue
		}
		if common, _ := data["common"].(bool); !common {
			continue
		}
		if status, _ := data["status"].(string); status == inviteStatusRevoked {
			continue
		}
		return row.ID, data, nil
	}
	return "", nil, nil
}

func (s *Server) fnInvitesUpsertTeamCommonInvite(c *gin.Context, body json.RawMessage) {
	user := s.currentUser(c)
	if user == nil {
		fail(c, http.StatusUnauthorized, "UNAUTHENTICATED", "Sign in required")
		return
	}
	var in struct {
		TeamID        string `json:"teamId"`
		PublicEnabled *bool  `json:"publicEnabled"`
		DomainEnabled *bool  `json:"domainEnabled"`
	}
	if err := bindFn(body, &in); err != nil || strings.TrimSpace(in.TeamID) == "" {
		fail(c, http.StatusBadRequest, "BAD_REQUEST", "teamId is required")
		return
	}
	teamData, ok := s.requireTeamAdmin(c, in.TeamID, user.ID)
	if !ok {
		return
	}
	teamName, _ := teamData["name"].(string)

	inviteID, existing, err := s.findCommonInviteForTeam(in.TeamID)
	if err != nil {
		failWithError(c, err)
		return
	}
	now := time.Now().UTC().Format(time.RFC3339Nano)
	publicEnabled := false
	domainEnabled := false
	var domains []any
	if existing != nil {
		publicEnabled, _ = existing["public"].(bool)
		if d, ok := existing["domains"].([]any); ok {
			domains = d
			domainEnabled = len(domains) > 0
		}
	}
	if in.PublicEnabled != nil {
		publicEnabled = *in.PublicEnabled
	}
	if in.DomainEnabled != nil {
		domainEnabled = *in.DomainEnabled
		if domainEnabled {
			// Local mode: domain string is best-effort from username; store a placeholder marker.
			if len(domains) == 0 {
				domains = []any{"*"}
			}
		} else {
			domains = []any{}
		}
	}

	if inviteID == "" {
		inviteID = newInviteID()
	}
	data := map[string]any{
		"teamId":    in.TeamID,
		"role":      teamRoleWrite,
		"status":    inviteStatusPending,
		"usage":     inviteUsageMulti,
		"type":      inviteTypePublic,
		"common":    true,
		"public":    publicEnabled,
		"domains":   domains,
		"createdBy": user.ID,
		"createdAt": now,
		"updatedAt": now,
		"metadata": map[string]any{
			"teamId":           in.TeamID,
			"teamName":         teamName,
			"ownerDisplayName": user.DisplayName,
		},
	}
	if err := s.writeOwnedDoc("invites/"+inviteID, user.ID, data, false); err != nil {
		failWithError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success":  true,
		"inviteId": inviteID,
		"public":   publicEnabled,
		"domains":  domains,
	})
}

func (s *Server) fnInvitesGetTeamPublicInvite(c *gin.Context, body json.RawMessage) {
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
	if !isTeamMember(s.db, in.TeamID, user.ID) {
		c.JSON(http.StatusOK, gin.H{"success": false})
		return
	}
	inviteID, data, err := s.findCommonInviteForTeam(in.TeamID)
	if err != nil {
		failWithError(c, err)
		return
	}
	if inviteID == "" || data == nil {
		c.JSON(http.StatusOK, gin.H{"success": true, "public": false, "inviteId": nil, "domains": []any{}})
		return
	}
	public, _ := data["public"].(bool)
	domains, _ := data["domains"].([]any)
	if domains == nil {
		domains = []any{}
	}
	c.JSON(http.StatusOK, gin.H{
		"success":  true,
		"inviteId": inviteID,
		"public":   public,
		"domains":  domains,
	})
}

func (s *Server) fnInvitesVerifyInvite(c *gin.Context, body json.RawMessage) {
	user := s.currentUser(c)
	var in struct {
		InviteID string `json:"inviteId"`
	}
	if err := bindFn(body, &in); err != nil || strings.TrimSpace(in.InviteID) == "" {
		fail(c, http.StatusBadRequest, "BAD_REQUEST", "inviteId is required")
		return
	}
	_, data, err := s.loadInvite(in.InviteID)
	if err != nil {
		failWithError(c, err)
		return
	}
	if data == nil {
		c.JSON(http.StatusOK, gin.H{
			"success": false,
			"error":   "invite_not_found",
			"data":    gin.H{"invite": nil},
		})
		return
	}
	inviteView := inviteToView(in.InviteID, data)

	if status, _ := data["status"].(string); status == inviteStatusRevoked {
		c.JSON(http.StatusOK, gin.H{"success": false, "error": "invite_not_found", "data": gin.H{"invite": inviteView}})
		return
	}
	if status, _ := data["status"].(string); status == inviteStatusAccepted {
		usage, _ := data["usage"].(string)
		if usage != inviteUsageMulti {
			c.JSON(http.StatusOK, gin.H{"success": false, "error": "invite_already_accepted", "data": gin.H{"invite": inviteView}})
			return
		}
	}
	if exp, ok := data["expiresAt"].(string); ok && exp != "" {
		if t, err := time.Parse(time.RFC3339Nano, exp); err == nil && time.Now().UTC().After(t) {
			c.JSON(http.StatusOK, gin.H{"success": false, "error": "invite_expired", "data": gin.H{"invite": inviteView}})
			return
		}
	}
	if user == nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "error": "not_logged_in", "data": gin.H{"invite": inviteView}})
		return
	}

	public, _ := data["public"].(bool)
	email, _ := data["email"].(string)
	if !public {
		if email == "" || !identityMatches(user, email) {
			c.JSON(http.StatusOK, gin.H{"success": false, "error": "invalid_email", "data": gin.H{"invite": inviteView}})
			return
		}
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{"invite": inviteView}})
}

func identityMatches(user *User, inviteEmail string) bool {
	target := strings.ToLower(strings.TrimSpace(inviteEmail))
	if target == "" {
		return false
	}
	if strings.ToLower(user.Username) == target {
		return true
	}
	// Also allow username@anything form for local testing convenience.
	if before, _, ok := strings.Cut(target, "@"); ok && before == strings.ToLower(user.Username) {
		return true
	}
	return false
}

func inviteToView(id string, data map[string]any) map[string]any {
	out := map[string]any{
		"id": id,
	}
	for _, k := range []string{"email", "teamId", "role", "status", "usage", "type", "public", "domains", "metadata", "createdAt"} {
		if v, ok := data[k]; ok {
			out[k] = v
		}
	}
	return out
}

func (s *Server) fnInvitesAcceptInvite(c *gin.Context, body json.RawMessage) {
	user := s.currentUser(c)
	if user == nil {
		fail(c, http.StatusUnauthorized, "UNAUTHENTICATED", "Sign in required")
		return
	}
	var in struct {
		InviteID string `json:"inviteId"`
	}
	if err := bindFn(body, &in); err != nil || strings.TrimSpace(in.InviteID) == "" {
		fail(c, http.StatusBadRequest, "BAD_REQUEST", "inviteId is required")
		return
	}
	_, data, err := s.loadInvite(in.InviteID)
	if err != nil {
		failWithError(c, err)
		return
	}
	if data == nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "Invite not found"})
		return
	}
	status, _ := data["status"].(string)
	usage, _ := data["usage"].(string)
	public, _ := data["public"].(bool)
	email, _ := data["email"].(string)

	if status == inviteStatusRevoked {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "Invite not found"})
		return
	}
	if status == inviteStatusAccepted && usage != inviteUsageMulti {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "Invite already accepted"})
		return
	}
	if !public && (email == "" || !identityMatches(user, email)) {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "Invite email does not match"})
		return
	}

	teamID, _ := data["teamId"].(string)
	role, _ := data["role"].(string)
	if role == "" {
		role = teamRoleWrite
	}
	_, teamData, err := loadTeamData(s.db, teamID)
	if err != nil {
		failWithError(c, err)
		return
	}
	if teamData == nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "Team not found"})
		return
	}
	if isTeamMemberRole(teamRoleFromData(teamData, user.ID)) {
		inviteView := inviteToView(in.InviteID, data)
		c.JSON(http.StatusOK, gin.H{"success": true, "message": "Already a member", "data": gin.H{"invite": inviteView}})
		return
	}

	now := time.Now().UTC().Format(time.RFC3339Nano)
	members, _ := teamData["members"].(map[string]any)
	if members == nil {
		members = map[string]any{}
	}
	members[user.ID] = map[string]any{
		"role":        role,
		"joinedAt":    now,
		"displayName": user.DisplayName,
	}
	teamData["members"] = members
	if err := s.writeOwnedDoc("teams/"+teamID, "", teamData, false); err != nil {
		// writeOwnedDoc with empty owner on existing doc keeps existing owner via merge path...
		// Our writeOwnedDoc replaces fully when merge=false; owner column stays because existing != nil.
		failWithError(c, err)
		return
	}

	if usage != inviteUsageMulti {
		data["status"] = inviteStatusAccepted
		data["acceptedBy"] = user.ID
		data["acceptedAt"] = now
		createdBy, _ := data["createdBy"].(string)
		if createdBy == "" {
			createdBy = user.ID
		}
		if err := s.writeOwnedDoc("invites/"+in.InviteID, createdBy, data, false); err != nil {
			failWithError(c, err)
			return
		}
	}

	// Refresh access count in metadata for analytics consumers.
	if meta, ok := data["metadata"].(map[string]any); ok {
		meta["teamAccessCount"] = len(members)
		data["metadata"] = meta
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "Invite accepted",
		"data":    gin.H{"invite": inviteToView(in.InviteID, data)},
	})
}

func (s *Server) fnInvitesRevokeInvite(c *gin.Context, body json.RawMessage) {
	user := s.currentUser(c)
	if user == nil {
		fail(c, http.StatusUnauthorized, "UNAUTHENTICATED", "Sign in required")
		return
	}
	var in struct {
		InviteID string `json:"inviteId"`
	}
	if err := bindFn(body, &in); err != nil || strings.TrimSpace(in.InviteID) == "" {
		fail(c, http.StatusBadRequest, "BAD_REQUEST", "inviteId is required")
		return
	}
	_, data, err := s.loadInvite(in.InviteID)
	if err != nil {
		failWithError(c, err)
		return
	}
	if data == nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "Invite not found"})
		return
	}
	teamID, _ := data["teamId"].(string)
	if _, ok := s.requireTeamAdmin(c, teamID, user.ID); !ok {
		return
	}
	data["status"] = inviteStatusRevoked
	data["revokedAt"] = time.Now().UTC().Format(time.RFC3339Nano)
	createdBy, _ := data["createdBy"].(string)
	if createdBy == "" {
		createdBy = user.ID
	}
	if err := s.writeOwnedDoc("invites/"+in.InviteID, createdBy, data, false); err != nil {
		failWithError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true})
}

func (s *Server) fnTeamsGetPendingTeamInvites(c *gin.Context, body json.RawMessage) {
	user := s.currentUser(c)
	if user == nil {
		fail(c, http.StatusUnauthorized, "UNAUTHENTICATED", "Sign in required")
		return
	}
	var in struct {
		Email  bool `json:"email"`
		Domain bool `json:"domain"`
	}
	_ = bindFn(body, &in)

	var rows []Document
	if err := s.db.Where("parent = ?", "invites").Find(&rows).Error; err != nil {
		failWithError(c, err)
		return
	}
	pending := make([]map[string]any, 0)
	for _, row := range rows {
		data, err := decodeData(row.Data)
		if err != nil {
			continue
		}
		status, _ := data["status"].(string)
		if status != inviteStatusPending {
			continue
		}
		public, _ := data["public"].(bool)
		email, _ := data["email"].(string)
		typ, _ := data["type"].(string)

		match := false
		if in.Email && email != "" && identityMatches(user, email) {
			match = true
		}
		if in.Domain && typ == inviteTypeDomain {
			match = true
		}
		// Always include email invites addressed to this user even if flags omitted.
		if !in.Email && !in.Domain && email != "" && identityMatches(user, email) {
			match = true
		}
		if public {
			continue // public links are not "pending" for a specific user
		}
		if !match {
			continue
		}
		pending = append(pending, inviteToView(row.ID, data))
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "pendingInvites": pending})
}

func (s *Server) fnInvitesCreateOrganizationTeamInvite(c *gin.Context, body json.RawMessage) {
	user := s.currentUser(c)
	if user == nil {
		fail(c, http.StatusUnauthorized, "UNAUTHENTICATED", "Sign in required")
		return
	}
	var in struct {
		Domain string `json:"domain"`
		TeamID string `json:"teamId"`
	}
	if err := bindFn(body, &in); err != nil || strings.TrimSpace(in.TeamID) == "" {
		fail(c, http.StatusBadRequest, "BAD_REQUEST", "teamId is required")
		return
	}
	if _, ok := s.requireTeamAdmin(c, in.TeamID, user.ID); !ok {
		return
	}

	domain := strings.ToLower(strings.TrimSpace(in.Domain))
	var users []User
	if err := s.db.Find(&users).Error; err != nil {
		failWithError(c, err)
		return
	}

	matched := 0
	emails := make([]string, 0)
	for _, u := range users {
		if u.ID == user.ID {
			continue
		}
		// Local accounts have no email. Match usernames ending with @domain or .domain.
		uname := strings.ToLower(u.Username)
		if domain != "" && (strings.HasSuffix(uname, "@"+domain) || strings.HasSuffix(uname, "."+domain)) {
			emails = append(emails, u.Username)
			matched++
		}
	}
	if matched == 0 {
		c.JSON(http.StatusOK, gin.H{"success": false, "errCode": "no-users-in-same-domain"})
		return
	}

	// Create email invites for matched local users (no SMTP).
	raw, _ := json.Marshal(map[string]any{
		"teamId": in.TeamID,
		"emails": emails,
		"role":   teamRoleWrite,
		"source": "organization_domain",
	})
	s.fnInvitesCreateTeamInvites(c, raw)
}