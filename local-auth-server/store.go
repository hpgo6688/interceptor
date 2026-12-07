package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"reflect"
	"sort"
	"strings"
	"time"

	"gorm.io/gorm"
)

// writeOp is one element of a batch. Type is "set", "update" or "delete".
//
//   - set:    replaces the document, or merges into it when Merge is true (Firestore setDoc).
//   - update: changes listed fields only; the document must exist. Keys may be dotted ("a.b").
//   - delete: removes the document; deleting a missing document is a no-op.
//
// Precondition.Version (0 = must not exist) makes the write fail with 409 if the version changed.
// Batches use it to implement transactions.
type writeOp struct {
	Type         string         `json:"type"`
	Path         string         `json:"path"`
	Data         map[string]any `json:"data,omitempty"`
	Merge        bool           `json:"merge,omitempty"`
	Precondition *precondition  `json:"precondition,omitempty"`
}

type precondition struct {
	Version *int64 `json:"version,omitempty"`
}

// docEvent is sent to realtime subscribers after a successful write.
type docEvent struct {
	Type    string          `json:"type"` // "upsert" or "delete"
	Path    string          `json:"path"`
	Owner   string          `json:"-"`
	Data    json.RawMessage `json:"data,omitempty"`
	Version int64           `json:"version"`
}

// loadDoc returns the document at path, or nil when it does not exist.
func loadDoc(db *gorm.DB, path string) (*Document, error) {
	var d Document
	err := db.Where("path = ?", path).First(&d).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &d, nil
}

func decodeData(raw string) (map[string]any, error) {
	out := map[string]any{}
	if raw == "" {
		return out, nil
	}
	if err := json.Unmarshal([]byte(raw), &out); err != nil {
		return nil, err
	}
	return out, nil
}

// commitWrites applies all ops in one transaction and returns the events to publish.
func (s *Server) commitWrites(uid string, ops []writeOp) ([]docEvent, error) {
	var events []docEvent
	err := s.db.Transaction(func(tx *gorm.DB) error {
		events = events[:0]
		for _, op := range ops {
			ev, err := applyWrite(tx, uid, op)
			if err != nil {
				return err
			}
			if ev != nil {
				events = append(events, *ev)
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return events, nil
}

func applyWrite(tx *gorm.DB, uid string, op writeOp) (*docEvent, error) {
	segs, err := splitPath(op.Path)
	if err != nil {
		return nil, err
	}
	path := strings.Join(segs, "/")

	existing, err := loadDoc(tx, path)
	if err != nil {
		return nil, err
	}

	if op.Precondition != nil && op.Precondition.Version != nil {
		var current int64
		if existing != nil {
			current = existing.Version
		}
		if current != *op.Precondition.Version {
			return nil, preconditionFailed()
		}
	}

	switch op.Type {
	case "delete":
		if existing == nil {
			return nil, nil
		}
		if err := authorizeDocWrite(tx, segs, uid, existing); err != nil {
			return nil, err
		}
		raw := json.RawMessage(existing.Data)
		if err := tx.Where("path = ?", path).Delete(&Document{}).Error; err != nil {
			return nil, err
		}
		return &docEvent{Type: "delete", Path: path, Owner: existing.Owner, Data: raw, Version: existing.Version + 1}, nil

	case "set", "update":
		if !isDocumentPath(segs) {
			return nil, badRequest("Path must point to a document")
		}
		if publicReadRoots[segs[0]] {
			return nil, permissionDenied()
		}
		if op.Type == "update" && existing == nil {
			return nil, notFound()
		}

		owner, err := resolveWriteOwner(tx, segs, uid, existing, op.Data)
		if err != nil {
			return nil, err
		}

		data := map[string]any{}
		if existing != nil && (op.Type == "update" || op.Merge) {
			if data, err = decodeData(existing.Data); err != nil {
				return nil, err
			}
		}

		now := time.Now().UTC()
		nowStr := now.Format(time.RFC3339Nano)
		if op.Type == "update" {
			for k, v := range op.Data {
				if err := applyField(data, strings.Split(k, "."), v, nowStr, false); err != nil {
					return nil, err
				}
			}
		} else {
			for k, v := range op.Data {
				if err := applyField(data, []string{k}, v, nowStr, true); err != nil {
					return nil, err
				}
			}
		}

		raw, err := json.Marshal(data)
		if err != nil {
			return nil, err
		}

		var version int64 = 1
		if existing != nil {
			version = existing.Version + 1
			err = tx.Model(&Document{}).Where("path = ?", path).Updates(map[string]any{
				"data":       string(raw),
				"version":    version,
				"updated_at": now,
			}).Error
		} else {
			parent := parentPath(segs)
			err = tx.Create(&Document{
				Path:      path,
				Parent:    parent,
				ID:        segs[len(segs)-1],
				Owner:     owner,
				Data:      string(raw),
				Version:   version,
				CreatedAt: now,
				UpdatedAt: now,
			}).Error
		}
		if err != nil {
			return nil, err
		}

		owner = ownerOrExisting(existing, owner)
		return &docEvent{Type: "upsert", Path: path, Owner: owner, Data: raw, Version: version}, nil

	default:
		return nil, badRequest(fmt.Sprintf("Unknown write type %q", op.Type))
	}
}

func ownerOrExisting(existing *Document, fallback string) string {
	if existing != nil {
		return existing.Owner
	}
	return fallback
}

// authorizeDocWrite checks membership/owner rules for mutating an existing document.
func authorizeDocWrite(tx *gorm.DB, segs []string, uid string, existing *Document) error {
	if existing == nil {
		return nil
	}
	if segs[0] == "teams" && len(segs) == 2 {
		data, err := decodeData(existing.Data)
		if err != nil {
			return err
		}
		if !isTeamAdminRole(teamRoleFromData(data, uid)) {
			return permissionDenied()
		}
		return nil
	}
	if teamID, ok := teamIDFromScopedPath(segs); ok {
		role, err := teamRole(tx, teamID, uid)
		if err != nil {
			return err
		}
		if !canWriteTeamContent(role) {
			return permissionDenied()
		}
		return nil
	}
	if teamID, ok := teamIDFromOwnerSegment(existing.Owner); ok {
		role, err := teamRole(tx, teamID, uid)
		if err != nil {
			return err
		}
		if !canWriteTeamContent(role) {
			return permissionDenied()
		}
		return nil
	}
	if existing.Owner != uid {
		return permissionDenied()
	}
	return nil
}

// resolveWriteOwner decides who owns a document being written and checks that uid may write it.
//
//   - teams/{id}: create via client API is denied (use teams-createTeam); updates require admin.
//   - user-scoped paths: the owner is the uid in the path.
//   - an existing document keeps its owner.
//   - a new document takes "ownerId" from its data if present, otherwise the caller.
//   - a new sub-document takes the owner of its root document.
func resolveWriteOwner(tx *gorm.DB, segs []string, uid string, existing *Document, data map[string]any) (string, error) {
	if segs[0] == "teams" && len(segs) == 2 {
		if existing == nil {
			return "", permissionDenied()
		}
		if err := authorizeDocWrite(tx, segs, uid, existing); err != nil {
			return "", err
		}
		return existing.Owner, nil
	}

	if owner, ok := ownerFromPath(segs); ok {
		if teamID, isTeam := teamIDFromOwnerSegment(owner); isTeam {
			role, err := teamRole(tx, teamID, uid)
			if err != nil {
				return "", err
			}
			if !canWriteTeamContent(role) {
				return "", permissionDenied()
			}
			return owner, nil
		}
		if owner != uid {
			return "", permissionDenied()
		}
		return owner, nil
	}

	if existing != nil {
		if err := authorizeDocWrite(tx, segs, uid, existing); err != nil {
			return "", err
		}
		return existing.Owner, nil
	}

	if len(segs) == 2 {
		if claimed, ok := data["ownerId"].(string); ok && claimed != "" && claimed != uid {
			// Flat collections (apis, mocks, …) store team ownership in ownerId
			// as "team-{teamId}" (see app getOwnerId). Allow create when the
			// caller can write that team; otherwise refuse claiming another owner.
			if teamID, isTeam := teamIDFromOwnerSegment(claimed); isTeam {
				role, err := teamRole(tx, teamID, uid)
				if err != nil {
					return "", err
				}
				if !canWriteTeamContent(role) {
					return "", permissionDenied()
				}
				return claimed, nil
			}
			return "", permissionDenied()
		}
		if claimed, ok := data["ownerId"].(string); ok && claimed != "" {
			return claimed, nil
		}
		return uid, nil
	}

	root, err := loadDoc(tx, strings.Join(segs[:2], "/"))
	if err != nil {
		return "", err
	}
	if root != nil && root.Owner != uid {
		return "", permissionDenied()
	}
	return uid, nil
}

// applyField writes v at keys inside dst, implementing Firestore field semantics.
//
// deep is true for set/merge: a nested map is merged into the existing one, and keys are literal.
// deep is false for update: a map value replaces the field, and keys were already split on ".".
// Sentinel maps ({"__op": ...}) are resolved against the current value:
//
//	delete, serverTimestamp, increment, arrayUnion, arrayRemove.
func applyField(dst map[string]any, keys []string, v any, now string, deep bool) error {
	k := keys[0]
	if len(keys) > 1 {
		child, ok := dst[k].(map[string]any)
		if !ok {
			child = map[string]any{}
			dst[k] = child
		}
		return applyField(child, keys[1:], v, now, deep)
	}

	m, isMap := v.(map[string]any)
	if isMap {
		if opVal, has := m["__op"]; has {
			return applySentinel(dst, k, fmt.Sprint(opVal), m, now)
		}
	}

	if isMap && deep {
		child, ok := dst[k].(map[string]any)
		if !ok {
			child = map[string]any{}
		}
		for ck, cv := range m {
			if err := applyField(child, []string{ck}, cv, now, true); err != nil {
				return err
			}
		}
		dst[k] = child
		return nil
	}

	dst[k] = v
	return nil
}

func applySentinel(dst map[string]any, k, op string, m map[string]any, now string) error {
	switch op {
	case "delete":
		delete(dst, k)
	case "serverTimestamp":
		dst[k] = now
	case "increment":
		n, ok := toFloat(m["value"])
		if !ok {
			return badRequest("increment needs a number")
		}
		cur, _ := toFloat(dst[k])
		dst[k] = cur + n
	case "arrayUnion", "arrayRemove":
		values, _ := m["values"].([]any)
		current, _ := dst[k].([]any)
		if op == "arrayUnion" {
			for _, v := range values {
				if !containsValue(current, v) {
					current = append(current, v)
				}
			}
		} else {
			kept := current[:0:0]
			for _, c := range current {
				if !containsValue(values, c) {
					kept = append(kept, c)
				}
			}
			current = kept
		}
		dst[k] = current
	default:
		return badRequest(fmt.Sprintf("Unknown field operation %q", op))
	}
	return nil
}

func containsValue(list []any, v any) bool {
	for _, item := range list {
		if reflect.DeepEqual(item, v) {
			return true
		}
	}
	return false
}

func toFloat(v any) (float64, bool) {
	switch n := v.(type) {
	case float64:
		return n, true
	case int:
		return float64(n), true
	case int64:
		return float64(n), true
	}
	return 0, false
}

// getField reads a dotted field path from data.
func getField(data map[string]any, dotted string) (any, bool) {
	var cur any = data
	for _, part := range strings.Split(dotted, ".") {
		m, ok := cur.(map[string]any)
		if !ok {
			return nil, false
		}
		cur, ok = m[part]
		if !ok {
			return nil, false
		}
	}
	return cur, true
}

// --- queries ---------------------------------------------------------------

type queryFilter struct {
	Field string `json:"field"`
	Op    string `json:"op"`
	Value any    `json:"value"`
}

type queryOrder struct {
	Field     string `json:"field"`
	Direction string `json:"direction"` // "asc" (default) or "desc"
}

type queryRequest struct {
	Collection string        `json:"collection"`
	Where      []queryFilter `json:"where"`
	OrderBy    []queryOrder  `json:"orderBy"`
	Limit      int           `json:"limit"`
}

type docView struct {
	ID      string          `json:"id"`
	Path    string          `json:"path"`
	Data    json.RawMessage `json:"data"`
	Version int64           `json:"version"`
}

func toDocView(d *Document) docView {
	return docView{ID: d.ID, Path: d.Path, Data: json.RawMessage(d.Data), Version: d.Version}
}

// runQuery evaluates a query over one collection visible to uid.
func runQuery(db *gorm.DB, uid string, req queryRequest) ([]docView, error) {
	segs, err := splitPath(req.Collection)
	if err != nil {
		return nil, err
	}
	if isDocumentPath(segs) {
		return nil, badRequest("Query target must be a collection")
	}
	path := strings.Join(segs, "/")

	tx := db.Where("parent = ?", path)
	// teams and team-owned scoped collections are shared by membership; do not filter by uid owner.
	if teamID, ok := teamIDFromScopedPath(segs); ok {
		if !isTeamMember(db, teamID, uid) {
			return []docView{}, nil
		}
	} else if segs[0] != "teams" && !publicReadRoots[segs[0]] {
		// Flat collections (apis, mocks) may be personal (owner=uid) or team-owned
		// (owner=team-{id}). Narrow by the ownerId equality filter when present.
		if ownerFilter, ok := equalityFilterValue(req.Where, "ownerId"); ok {
			if ownerStr, ok := ownerFilter.(string); ok && ownerStr != "" {
				if teamID, isTeam := teamIDFromOwnerSegment(ownerStr); isTeam {
					if !isTeamMember(db, teamID, uid) {
						return []docView{}, nil
					}
					tx = tx.Where("owner = ?", ownerStr)
				} else if ownerStr == uid {
					tx = tx.Where("owner = ?", uid)
				} else {
					return []docView{}, nil
				}
			} else {
				tx = tx.Where("owner = ?", uid)
			}
		} else {
			tx = tx.Where("owner = ?", uid)
		}
	}
	var rows []Document
	if err := tx.Find(&rows).Error; err != nil {
		return nil, err
	}

	type candidate struct {
		doc  Document
		data map[string]any
	}
	var matches []candidate
	for _, row := range rows {
		data, err := decodeData(row.Data)
		if err != nil {
			continue
		}
		if segs[0] == "teams" {
			if !isTeamMemberRole(teamRoleFromData(data, uid)) {
				continue
			}
			if deleted, _ := data["deleted"].(bool); deleted {
				continue
			}
		}
		if !matchesAll(data, req.Where) {
			continue
		}
		matches = append(matches, candidate{doc: row, data: data})
	}

	// Firestore drops documents that lack an orderBy field.
	if len(req.OrderBy) > 0 {
		filtered := matches[:0]
		for _, c := range matches {
			ok := true
			for _, o := range req.OrderBy {
				if _, has := getField(c.data, o.Field); !has {
					ok = false
					break
				}
			}
			if ok {
				filtered = append(filtered, c)
			}
		}
		matches = filtered
		sort.SliceStable(matches, func(i, j int) bool {
			for _, o := range req.OrderBy {
				a, _ := getField(matches[i].data, o.Field)
				b, _ := getField(matches[j].data, o.Field)
				c := compareValues(a, b)
				if c == 0 {
					continue
				}
				if strings.EqualFold(o.Direction, "desc") {
					return c > 0
				}
				return c < 0
			}
			return matches[i].doc.Path < matches[j].doc.Path
		})
	} else {
		sort.SliceStable(matches, func(i, j int) bool { return matches[i].doc.Path < matches[j].doc.Path })
	}

	if req.Limit > 0 && len(matches) > req.Limit {
		matches = matches[:req.Limit]
	}

	out := make([]docView, 0, len(matches))
	for _, c := range matches {
		out = append(out, toDocView(&c.doc))
	}
	return out, nil
}

// equalityFilterValue returns the value of the first "==" filter on field, if any.
func equalityFilterValue(filters []queryFilter, field string) (any, bool) {
	for _, f := range filters {
		if f.Field == field && f.Op == "==" {
			return f.Value, true
		}
	}
	return nil, false
}

func matchesAll(data map[string]any, filters []queryFilter) bool {
	for _, f := range filters {
		if !matchesFilter(data, f) {
			return false
		}
	}
	return true
}

func matchesFilter(data map[string]any, f queryFilter) bool {
	field, has := getField(data, f.Field)
	switch f.Op {
	case "==":
		return has && valuesEqual(field, f.Value)
	case "!=":
		return !has || !valuesEqual(field, f.Value)
	case "<", "<=", ">", ">=":
		if !has {
			return false
		}
		c := compareValues(field, f.Value)
		switch f.Op {
		case "<":
			return c < 0
		case "<=":
			return c <= 0
		case ">":
			return c > 0
		default:
			return c >= 0
		}
	case "in":
		list, _ := f.Value.([]any)
		for _, v := range list {
			if has && valuesEqual(field, v) {
				return true
			}
		}
		return false
	case "not-in":
		list, _ := f.Value.([]any)
		for _, v := range list {
			if has && valuesEqual(field, v) {
				return false
			}
		}
		return has
	case "array-contains":
		list, _ := field.([]any)
		return has && containsValue(list, f.Value)
	case "array-contains-any":
		list, _ := field.([]any)
		want, _ := f.Value.([]any)
		for _, v := range want {
			if has && containsValue(list, v) {
				return true
			}
		}
		return false
	}
	return false
}

func valuesEqual(a, b any) bool {
	if na, ok := toFloat(a); ok {
		if nb, ok := toFloat(b); ok {
			return math.Abs(na-nb) < 1e-12
		}
	}
	return reflect.DeepEqual(a, b)
}

// compareValues orders numbers and strings. Other types compare as equal.
func compareValues(a, b any) int {
	if na, ok := toFloat(a); ok {
		if nb, ok := toFloat(b); ok {
			switch {
			case na < nb:
				return -1
			case na > nb:
				return 1
			}
			return 0
		}
	}
	sa, oka := a.(string)
	sb, okb := b.(string)
	if oka && okb {
		return strings.Compare(sa, sb)
	}
	return 0
}
