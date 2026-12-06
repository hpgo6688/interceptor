package main

import (
	"encoding/json"
	"io"
	"net/http"

	"github.com/gin-gonic/gin"
)

// fnHandler implements one Cloud Function name under POST /api/fn/:name.
type fnHandler func(s *Server, c *gin.Context, body json.RawMessage)

var fnHandlers = map[string]fnHandler{
	"teams-createTeam":                     (*Server).fnTeamsCreateTeam,
	"teams-deleteTeam":                     (*Server).fnTeamsDeleteTeam,
	"teams-getTeamInfo":                    (*Server).fnTeamsGetTeamInfo,
	"teams-getTeamUsers":                   (*Server).fnTeamsGetTeamUsers,
	"teams-isTeamAdmin":                    (*Server).fnTeamsIsTeamAdmin,
	"teams-getPendingTeamInvites":          (*Server).fnTeamsGetPendingTeamInvites,
	"invites-createTeamInvites":            (*Server).fnInvitesCreateTeamInvites,
	"invites-upsertTeamCommonInvite":       (*Server).fnInvitesUpsertTeamCommonInvite,
	"invites-getTeamPublicInvite":          (*Server).fnInvitesGetTeamPublicInvite,
	"invites-verifyInvite":                 (*Server).fnInvitesVerifyInvite,
	"invites-acceptInvite":                 (*Server).fnInvitesAcceptInvite,
	"invites-revokeInvite":                 (*Server).fnInvitesRevokeInvite,
	"invites-createOrganizationTeamInvite": (*Server).fnInvitesCreateOrganizationTeamInvite,
}

// POST /api/fn/:name   (httpsCallable)
func (s *Server) CallFunction(c *gin.Context) {
	name := c.Param("name")
	handler, ok := fnHandlers[name]
	if !ok {
		fail(c, http.StatusNotImplemented, "NOT_ENABLED", name+" is not available yet")
		return
	}

	raw, err := io.ReadAll(io.LimitReader(c.Request.Body, 1<<20))
	if err != nil {
		fail(c, http.StatusBadRequest, "BAD_REQUEST", "Invalid request body")
		return
	}
	if len(raw) == 0 {
		raw = []byte("{}")
	}
	handler(s, c, json.RawMessage(raw))
}

func (s *Server) currentUser(c *gin.Context) *User {
	if value, ok := c.Get("user"); ok {
		if user, ok := value.(*User); ok {
			return user
		}
	}
	return nil
}

func bindFn(body json.RawMessage, dst any) error {
	if len(body) == 0 {
		return json.Unmarshal([]byte("{}"), dst)
	}
	return json.Unmarshal(body, dst)
}
