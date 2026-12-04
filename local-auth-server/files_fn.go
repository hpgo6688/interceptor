package main

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

// maxFileSize caps one uploaded file.
const maxFileSize = 100 << 20

// blobPath maps a storage path to a file under data_dir/files. The hash keeps names flat and safe.
func (s *Server) blobPath(path string) string {
	sum := sha256.Sum256([]byte(path))
	return filepath.Join(s.cfg.DataDir, "files", hex.EncodeToString(sum[:]))
}

// storagePath reads the "*path" wildcard of a files route.
func storagePath(c *gin.Context) (string, error) {
	segs, err := splitPath(c.Param("path"))
	if err != nil {
		return "", err
	}
	return strings.Join(segs, "/"), nil
}

// PUT /api/files/*path   body: raw bytes   (uploadBytes)
func (s *Server) PutFile(c *gin.Context) {
	uid := s.currentUID(c)
	path, err := storagePath(c)
	if err != nil {
		failWithError(c, err)
		return
	}

	var existing FileRecord
	err = s.db.Where("path = ?", path).First(&existing).Error
	switch {
	case err == nil:
		if existing.Owner != uid {
			failWithError(c, permissionDenied())
			return
		}
	case errors.Is(err, gorm.ErrRecordNotFound):
	default:
		failWithError(c, err)
		return
	}

	if err := os.MkdirAll(filepath.Dir(s.blobPath(path)), 0o700); err != nil {
		failWithError(c, err)
		return
	}
	tmp := s.blobPath(path) + ".tmp"
	out, err := os.Create(tmp)
	if err != nil {
		failWithError(c, err)
		return
	}
	n, copyErr := io.Copy(out, c.Request.Body)
	closeErr := out.Close()
	if copyErr != nil || closeErr != nil {
		_ = os.Remove(tmp)
		fail(c, http.StatusRequestEntityTooLarge, "TOO_LARGE", fmt.Sprintf("Upload is larger than %d MB", maxFileSize>>20))
		return
	}
	if err := os.Rename(tmp, s.blobPath(path)); err != nil {
		failWithError(c, err)
		return
	}

	rec := FileRecord{
		Path:        path,
		Owner:       uid,
		ContentType: c.ContentType(),
		Size:        n,
		UpdatedAt:   time.Now().UTC(),
	}
	if err := s.db.Save(&rec).Error; err != nil {
		failWithError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"path": path, "size": n})
}

// GET /api/files/*path   (getDownloadURL / getBlob)
func (s *Server) GetFile(c *gin.Context) {
	uid := s.currentUID(c)
	path, err := storagePath(c)
	if err != nil {
		failWithError(c, err)
		return
	}
	var rec FileRecord
	if err := s.db.Where("path = ?", path).First(&rec).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			fail(c, http.StatusNotFound, "NOT_FOUND", "File does not exist")
			return
		}
		failWithError(c, err)
		return
	}
	if rec.Owner != uid {
		failWithError(c, permissionDenied())
		return
	}
	c.Header("Content-Type", rec.ContentType)
	c.File(s.blobPath(path))
}

// DELETE /api/files/*path   (deleteObject)
func (s *Server) DeleteFile(c *gin.Context) {
	uid := s.currentUID(c)
	path, err := storagePath(c)
	if err != nil {
		failWithError(c, err)
		return
	}
	var rec FileRecord
	if err := s.db.Where("path = ?", path).First(&rec).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			c.JSON(http.StatusOK, gin.H{"ok": true})
			return
		}
		failWithError(c, err)
		return
	}
	if rec.Owner != uid {
		failWithError(c, permissionDenied())
		return
	}
	if err := s.db.Where("path = ?", path).Delete(&FileRecord{}).Error; err != nil {
		failWithError(c, err)
		return
	}
	_ = os.Remove(s.blobPath(path))
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// POST /api/fn/:name   (httpsCallable)
//
// Cloud Functions are not part of phase 1. Every name is answered with 501 so the app can show
// a "not available yet" message instead of failing silently.
func (s *Server) CallFunction(c *gin.Context) {
	name := c.Param("name")
	fail(c, http.StatusNotImplemented, "NOT_ENABLED", fmt.Sprintf("%s is not available yet", name))
}
