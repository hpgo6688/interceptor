package main

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"gorm.io/gorm"
)

// --- HTTP error mapping ------------------------------------------------------

func failWithError(c *gin.Context, err error) {
	var ae *apiError
	if errors.As(err, &ae) {
		fail(c, ae.Status, ae.Code, ae.Message)
		return
	}
	fail(c, http.StatusInternalServerError, "INTERNAL", "Internal error")
}

// currentUID returns the signed-in user's ID, or "" for anonymous requests (only public roots allow those).
func (s *Server) currentUID(c *gin.Context) string {
	if value, ok := c.Get("user"); ok {
		if user, ok := value.(*User); ok {
			return user.ID
		}
	}
	return ""
}

// --- single document ---------------------------------------------------------

// GET /api/db/doc?path=users/u1
func (s *Server) GetDoc(c *gin.Context) {
	uid := s.currentUID(c)
	segs, err := splitPath(c.Query("path"))
	if err != nil {
		failWithError(c, err)
		return
	}
	if !isDocumentPath(segs) {
		fail(c, http.StatusBadRequest, "BAD_REQUEST", "Path must point to a document")
		return
	}

	doc, err := loadDoc(s.db, strings.Join(segs, "/"))
	if err != nil {
		failWithError(c, err)
		return
	}
	if doc == nil {
		c.JSON(http.StatusOK, gin.H{"exists": false, "path": strings.Join(segs, "/")})
		return
	}
	if !docReadable(s.db, segs, doc.Owner, uid, json.RawMessage(doc.Data)) {
		failWithError(c, permissionDenied())
		return
	}
	c.JSON(http.StatusOK, gin.H{"exists": true, "doc": toDocView(doc)})
}

// PUT /api/db/doc?path=...  body: { "data": {...}, "merge": bool }   (setDoc)
// PATCH /api/db/doc?path=...  body: { "data": {...} }                (updateDoc)
// DELETE /api/db/doc?path=...                                        (deleteDoc)
func (s *Server) WriteDoc(c *gin.Context) {
	uid := s.currentUID(c)
	var body struct {
		Data  map[string]any `json:"data"`
		Merge bool           `json:"merge"`
	}
	if c.Request.Method != http.MethodDelete {
		if err := c.ShouldBindJSON(&body); err != nil {
			fail(c, http.StatusBadRequest, "BAD_REQUEST", "Invalid request body")
			return
		}
	}

	op := writeOp{Path: c.Query("path"), Data: body.Data, Merge: body.Merge}
	switch c.Request.Method {
	case http.MethodPut:
		op.Type = "set"
	case http.MethodPatch:
		op.Type = "update"
	case http.MethodDelete:
		op.Type = "delete"
	}
	s.runWrites(c, uid, []writeOp{op}, nil)
}

// POST /api/db/doc?collection=users/u1/rules   body: { "data": {...} }   (addDoc)
func (s *Server) AddDoc(c *gin.Context) {
	uid := s.currentUID(c)
	var body struct {
		Data map[string]any `json:"data"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, "BAD_REQUEST", "Invalid request body")
		return
	}
	segs, err := splitPath(c.Query("collection"))
	if err != nil {
		failWithError(c, err)
		return
	}
	if isDocumentPath(segs) {
		fail(c, http.StatusBadRequest, "BAD_REQUEST", "Collection path must have an odd number of segments")
		return
	}
	id := strings.ReplaceAll(uuid.NewString(), "-", "")[:20]
	path := strings.Join(append(segs, id), "/")
	s.runWrites(c, uid, []writeOp{{Type: "set", Path: path, Data: body.Data}}, gin.H{"id": id, "path": path})
}

// --- batch / transaction -----------------------------------------------------

// POST /api/db/batch   body: { "writes": [writeOp...] }   (writeBatch / runTransaction commit)
func (s *Server) Batch(c *gin.Context) {
	uid := s.currentUID(c)
	var body struct {
		Writes []writeOp `json:"writes"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, "BAD_REQUEST", "Invalid request body")
		return
	}
	if len(body.Writes) == 0 || len(body.Writes) > 500 {
		fail(c, http.StatusBadRequest, "BAD_REQUEST", "A batch needs between 1 and 500 writes")
		return
	}
	s.runWrites(c, uid, body.Writes, gin.H{"ok": true})
}

func (s *Server) runWrites(c *gin.Context, uid string, ops []writeOp, success gin.H) {
	events, err := s.commitWrites(uid, ops)
	if err != nil {
		failWithError(c, err)
		return
	}
	for _, ev := range events {
		s.hub.publish(s.db, ev)
	}
	if success == nil {
		success = gin.H{"ok": true}
	}
	c.JSON(http.StatusOK, success)
}

// --- query ---------------------------------------------------------------------

// POST /api/db/query   body: queryRequest   (getDocs with where / orderBy / limit)
func (s *Server) Query(c *gin.Context) {
	uid := s.currentUID(c)
	var req queryRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, "BAD_REQUEST", "Invalid request body")
		return
	}
	docs, err := runQuery(s.db, uid, req)
	if err != nil {
		failWithError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"docs": docs})
}

// --- realtime ------------------------------------------------------------------

// hub delivers write events to live subscribers (onSnapshot). It runs in one process.
type hub struct {
	mu   sync.Mutex
	subs map[*subscriber]struct{}
}

type subscriber struct {
	uid  string
	path string // document path, or collection path (includes all direct children); "" = every change the user can read
	ch   chan docEvent
}

func newHub() *hub { return &hub{subs: map[*subscriber]struct{}{}} }

func (h *hub) subscribe(uid, path string) *subscriber {
	sub := &subscriber{uid: uid, path: path, ch: make(chan docEvent, 64)}
	h.mu.Lock()
	h.subs[sub] = struct{}{}
	h.mu.Unlock()
	return sub
}

func (h *hub) unsubscribe(sub *subscriber) {
	h.mu.Lock()
	delete(h.subs, sub)
	h.mu.Unlock()
}

func (h *hub) publish(db *gorm.DB, ev docEvent) {
	segs := strings.Split(ev.Path, "/")
	parent := strings.Join(segs[:len(segs)-1], "/")

	h.mu.Lock()
	defer h.mu.Unlock()
	for sub := range h.subs {
		if sub.path != "" && sub.path != ev.Path && sub.path != parent {
			continue
		}
		if !docReadable(db, segs, ev.Owner, sub.uid, ev.Data) {
			continue
		}
		select {
		case sub.ch <- ev:
		default:
			// Slow subscriber: drop the event. The client re-reads on reconnect.
		}
	}
}

// GET /api/db/stream?path=users/u1   (onSnapshot for a document or collection)
// GET /api/db/stream                 (every change the user can read; the client shares this one connection)
// Server-Sent Events. Each event is a docEvent JSON object.
func (s *Server) Stream(c *gin.Context) {
	uid := s.currentUID(c)
	path := ""
	if strings.Trim(c.Query("path"), "/") != "" {
		segs, err := splitPath(c.Query("path"))
		if err != nil {
			failWithError(c, err)
			return
		}
		path = strings.Join(segs, "/")
		if isDocumentPath(segs) {
			doc, err := loadDoc(s.db, path)
			if err != nil {
				failWithError(c, err)
				return
			}
			if doc != nil && !docReadable(s.db, segs, doc.Owner, uid, json.RawMessage(doc.Data)) {
				failWithError(c, permissionDenied())
				return
			}
		}
	}
	// Events are filtered per subscriber by ACL in hub.publish.

	sub := s.hub.subscribe(uid, path)
	defer s.hub.unsubscribe(sub)

	c.Header("Content-Type", "text/event-stream")
	c.Header("Cache-Control", "no-cache")
	c.Header("Connection", "keep-alive")
	c.Writer.WriteHeader(http.StatusOK)
	c.Writer.Flush()

	heartbeat := time.NewTicker(25 * time.Second)
	defer heartbeat.Stop()

	for {
		select {
		case <-c.Request.Context().Done():
			return
		case <-heartbeat.C:
			_, _ = c.Writer.WriteString(": ping\n\n")
			c.Writer.Flush()
		case ev := <-sub.ch:
			raw, err := json.Marshal(ev)
			if err != nil {
				continue
			}
			_, _ = c.Writer.WriteString("data: " + string(raw) + "\n\n")
			c.Writer.Flush()
		}
	}
}
