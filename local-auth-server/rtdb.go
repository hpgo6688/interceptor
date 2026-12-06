package main

import (
	"encoding/json"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

// Realtime Database replacement. A tree of JSON values is stored as one row per leaf:
// node "users/u1/profile/name" = "Ann" is a row with path "users/u1/profile/name".
// Objects are flattened; arrays and scalars are stored as leaf values. null or {} removes a node.
//
// Owner rules are the same as the document store. Global config roots are readable by everyone
// and cannot be written through the API.

// NodeRow is one leaf of the tree.
type NodeRow struct {
	Path      string    `gorm:"primaryKey;size:1024"`
	Owner     string    `gorm:"size:64;not null;index"`
	Value     string    `gorm:"type:text;not null"` // JSON
	UpdatedAt time.Time `gorm:"not null"`
}

// rtdbPublicRoots are app-wide settings. Anyone may read them, including before sign-in
// (the app checks _appData and globalBlockConfig on startup). Writes always need a signed-in user.
var rtdbPublicRoots = map[string]bool{
	"_appData":          true,
	"globalBlockConfig": true,
}

// rtdbAuth requires a token, except for GET requests on rtdbPublicRoots and for the
// change stream without a path (it only ever delivers public-root changes to anonymous users).
func (s *Server) rtdbAuth(c *gin.Context) {
	if c.Request.Method == http.MethodGet {
		if strings.HasSuffix(c.Request.URL.Path, "/stream") && strings.Trim(c.Query("path"), "/") == "" {
			c.Next()
			return
		}
		if segs, err := splitPath(c.Query("path")); err == nil && rtdbPublicRoots[segs[0]] {
			c.Next()
			return
		}
	}
	s.requireAuth(c)
}

func rtdbReadable(db *gorm.DB, segs []string, owner, uid string) bool {
	if len(segs) == 0 {
		return false
	}
	if rtdbPublicRoots[segs[0]] {
		return true
	}
	if teamID, ok := rtdbTeamID(segs); ok {
		return isTeamMember(db, teamID, uid)
	}
	return owner != "" && owner == uid
}

// rtdbOwner is the owner stored on rows written under a path.
func rtdbOwner(db *gorm.DB, segs []string, uid string) (string, error) {
	if rtdbPublicRoots[segs[0]] {
		return "", permissionDenied()
	}
	if teamID, ok := rtdbTeamID(segs); ok {
		if !isTeamMember(db, teamID, uid) {
			return "", permissionDenied()
		}
		return teamOwnerTag(teamID), nil
	}
	if owner, ok := ownerFromPath(segs); ok {
		if owner != uid {
			return "", permissionDenied()
		}
		return owner, nil
	}
	return uid, nil
}

// flattenNode converts a JSON value into leaf rows relative to prefix.
// It returns the leaves and whether v is a deletion (null or empty object).
func flattenNode(prefix string, v any, out map[string]any) {
	switch t := v.(type) {
	case nil:
		return
	case map[string]any:
		for k, child := range t {
			if k == "" || strings.Contains(k, "/") {
				continue
			}
			flattenNode(prefix+"/"+k, child, out)
		}
	default:
		out[prefix] = t
	}
}

func likeEscape(s string) string {
	r := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)
	return r.Replace(s)
}

// deleteSubtree removes the node at path and everything below it.
func deleteSubtree(tx *gorm.DB, path string) error {
	if err := tx.Where("path = ?", path).Delete(&NodeRow{}).Error; err != nil {
		return err
	}
	return tx.Where("path LIKE ? ESCAPE '\\'", likeEscape(path)+"/%").Delete(&NodeRow{}).Error
}

// setNode replaces the subtree at segs with value.
func setNode(tx *gorm.DB, uid string, segs []string, value any) ([]string, error) {
	path := strings.Join(segs, "/")
	owner, err := rtdbOwner(tx, segs, uid)
	if err != nil {
		return nil, err
	}

	// A leaf above this path would conflict with the new subtree.
	for i := 1; i < len(segs); i++ {
		ancestor := strings.Join(segs[:i], "/")
		if err := tx.Where("path = ?", ancestor).Delete(&NodeRow{}).Error; err != nil {
			return nil, err
		}
	}
	if err := deleteSubtree(tx, path); err != nil {
		return nil, err
	}

	leaves := map[string]any{}
	if obj, ok := value.(map[string]any); ok && len(obj) == 0 {
		return []string{path}, nil
	}
	flattenNode(path, value, leaves)

	now := time.Now().UTC()
	for p, v := range leaves {
		raw, err := json.Marshal(v)
		if err != nil {
			return nil, err
		}
		if err := tx.Create(&NodeRow{Path: p, Owner: owner, Value: string(raw), UpdatedAt: now}).Error; err != nil {
			return nil, err
		}
	}
	return []string{path}, nil
}

// readNode rebuilds the value at path from its leaf rows.
func readNode(db *gorm.DB, uid string, segs []string) (any, error) {
	path := strings.Join(segs, "/")
	var rows []NodeRow
	err := db.Where("path = ? OR path LIKE ? ESCAPE '\\'", path, likeEscape(path)+"/%").Find(&rows).Error
	if err != nil {
		return nil, err
	}

	var result any
	for _, row := range rows {
		if !rtdbReadable(db, segs, row.Owner, uid) {
			continue
		}
		var v any
		if err := json.Unmarshal([]byte(row.Value), &v); err != nil {
			continue
		}
		if row.Path == path {
			return v, nil
		}
		rel := strings.Split(strings.TrimPrefix(row.Path, path+"/"), "/")
		if result == nil {
			result = map[string]any{}
		}
		insertAt(result.(map[string]any), rel, v)
	}
	return result, nil
}

func insertAt(dst map[string]any, keys []string, v any) {
	if len(keys) == 1 {
		dst[keys[0]] = v
		return
	}
	child, ok := dst[keys[0]].(map[string]any)
	if !ok {
		child = map[string]any{}
		dst[keys[0]] = child
	}
	insertAt(child, keys[1:], v)
}

// --- HTTP ------------------------------------------------------------------

// GET /api/rtdb/value?path=users/u1/profile   (get / onValue)
func (s *Server) GetNode(c *gin.Context) {
	uid := s.currentUID(c)
	segs, err := splitPath(c.Query("path"))
	if err != nil {
		failWithError(c, err)
		return
	}
	value, err := readNode(s.db, uid, segs)
	if err != nil {
		failWithError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"value": value})
}

// PUT /api/rtdb/value?path=...   body: {"value": any}   (set; null removes)
// PATCH /api/rtdb/value?path=... body: {"value": {child: any}}  (update children; null removes a child)
// DELETE /api/rtdb/value?path=...                        (remove)
func (s *Server) WriteNode(c *gin.Context) {
	uid := s.currentUID(c)
	var body struct {
		Value any `json:"value"`
	}
	if c.Request.Method != http.MethodDelete {
		if err := c.ShouldBindJSON(&body); err != nil {
			fail(c, http.StatusBadRequest, "BAD_REQUEST", "Invalid request body")
			return
		}
	}
	segs, err := splitPath(c.Query("path"))
	if err != nil {
		failWithError(c, err)
		return
	}
	path := strings.Join(segs, "/")

	var changed []string
	err = s.db.Transaction(func(tx *gorm.DB) error {
		var err error
		switch c.Request.Method {
		case http.MethodPut:
			changed, err = setNode(tx, uid, segs, body.Value)
		case http.MethodDelete:
			if _, err := rtdbOwner(s.db, segs, uid); err != nil {
				return err
			}
			if err := deleteSubtree(tx, path); err != nil {
				return err
			}
			changed = []string{path}
		case http.MethodPatch:
			children, ok := body.Value.(map[string]any)
			if !ok {
				return badRequest("update needs an object")
			}
			for key, v := range children {
				childSegs, err := splitPath(path + "/" + key)
				if err != nil {
					return err
				}
				paths, err := setNode(tx, uid, childSegs, v)
				if err != nil {
					return err
				}
				changed = append(changed, paths...)
			}
		}
		return err
	})
	if err != nil {
		failWithError(c, err)
		return
	}

	for _, p := range changed {
		owner := uid
		if pathSegs, err := splitPath(p); err == nil {
			if o, err := rtdbOwner(s.db, pathSegs, uid); err == nil {
				owner = o
			} else if o, ok := ownerFromPath(pathSegs); ok {
				owner = o
			}
		}
		s.nodeHub.publish(s.db, nodeEvent{Path: p, Owner: owner})
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// --- realtime --------------------------------------------------------------

type nodeEvent struct {
	Path  string
	Owner string
}

// nodeHub delivers node changes to subscribers. A subscriber on P sees changes at P,
// below P, and above P (a change to an ancestor replaces P's value).
type nodeHub struct {
	mu   sync.Mutex
	subs map[*nodeSubscriber]struct{}
}

type nodeSubscriber struct {
	uid  string
	path string
	ch   chan nodeEvent
}

func newNodeHub() *nodeHub { return &nodeHub{subs: map[*nodeSubscriber]struct{}{}} }

func (h *nodeHub) subscribe(uid, path string) *nodeSubscriber {
	sub := &nodeSubscriber{uid: uid, path: path, ch: make(chan nodeEvent, 64)}
	h.mu.Lock()
	h.subs[sub] = struct{}{}
	h.mu.Unlock()
	return sub
}

func (h *nodeHub) unsubscribe(sub *nodeSubscriber) {
	h.mu.Lock()
	delete(h.subs, sub)
	h.mu.Unlock()
}

func related(a, b string) bool {
	return a == b || strings.HasPrefix(a, b+"/") || strings.HasPrefix(b, a+"/")
}

func (h *nodeHub) publish(db *gorm.DB, ev nodeEvent) {
	segs := strings.Split(ev.Path, "/")
	h.mu.Lock()
	defer h.mu.Unlock()
	for sub := range h.subs {
		if sub.path != "" && !related(ev.Path, sub.path) {
			continue
		}
		if !rtdbReadable(db, segs, ev.Owner, sub.uid) {
			continue
		}
		select {
		case sub.ch <- ev:
		default:
		}
	}
}

// GET /api/rtdb/stream?path=...   Server-Sent Events. Each event means "re-read this path".
func (s *Server) StreamNode(c *gin.Context) {
	uid := s.currentUID(c)
	// An empty path subscribes to every node change the user can read (see rtdbAuth).
	path := ""
	if strings.Trim(c.Query("path"), "/") != "" {
		segs, err := splitPath(c.Query("path"))
		if err != nil {
			failWithError(c, err)
			return
		}
		path = strings.Join(segs, "/")
	}
	sub := s.nodeHub.subscribe(uid, path)
	defer s.nodeHub.unsubscribe(sub)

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
			raw, _ := json.Marshal(gin.H{"path": ev.Path})
			_, _ = c.Writer.WriteString("data: " + string(raw) + "\n\n")
			c.Writer.Flush()
		}
	}
}
