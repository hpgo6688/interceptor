// Local backend for Requestly: accounts (username and password), a generic document store
// (replacing Firestore and Realtime Database), file storage (replacing Cloud Storage), and
// a stub for Cloud Functions. Data lives in a local database; no cloud service is involved.
package main

import (
	"log"
	"net"
	"net/http"
	"time"

	"github.com/gin-contrib/cors"
	"github.com/gin-gonic/gin"
)

// limitBody caps the request body size for a route group.
func limitBody(max int64) gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, max)
		c.Next()
	}
}

const (
	authBodyLimit = 1 << 16 // credentials are tiny
	dbBodyLimit   = 8 << 20 // documents can hold rules and mocks
)

func newRouter(s *Server) *gin.Engine {
	r := gin.New()
	_ = r.SetTrustedProxies(nil)
	r.Use(gin.Logger(), gin.Recovery())
	r.Use(cors.New(cors.Config{
		AllowOrigins: s.cfg.AllowedOrigins,
		AllowMethods: []string{"GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"},
		AllowHeaders: []string{"Authorization", "Content-Type"},
		MaxAge:       12 * time.Hour,
	}))

	r.GET("/healthz", func(c *gin.Context) { c.JSON(http.StatusOK, gin.H{"status": "ok"}) })

	auth := r.Group("/api/auth", limitBody(authBodyLimit))
	auth.POST("/register", s.Register)
	auth.POST("/login", s.Login)
	auth.GET("/me", s.requireAuth, s.Me)

	db := r.Group("/api/db", s.requireAuth, limitBody(dbBodyLimit))
	db.GET("/doc", s.GetDoc)
	db.PUT("/doc", s.WriteDoc)
	db.PATCH("/doc", s.WriteDoc)
	db.DELETE("/doc", s.WriteDoc)
	db.POST("/doc", s.AddDoc)
	db.POST("/query", s.Query)
	db.POST("/batch", s.Batch)
	db.GET("/stream", s.Stream)

	rtdb := r.Group("/api/rtdb", s.requireAuth, limitBody(dbBodyLimit))
	rtdb.GET("/value", s.GetNode)
	rtdb.PUT("/value", s.WriteNode)
	rtdb.PATCH("/value", s.WriteNode)
	rtdb.DELETE("/value", s.WriteNode)
	rtdb.GET("/stream", s.StreamNode)

	files := r.Group("/api/files", s.requireAuth, limitBody(maxFileSize))
	files.PUT("/*path", s.PutFile)
	files.GET("/*path", s.GetFile)
	files.DELETE("/*path", s.DeleteFile)

	fn := r.Group("/api/fn", s.requireAuth)
	fn.POST("/:name", s.CallFunction)

	return r
}

func main() {
	cfg, err := loadConfig()
	if err != nil {
		log.Fatalf("invalid configuration: %v", err)
	}
	db, err := openDB(cfg)
	if err != nil {
		log.Fatalf("cannot open database: %v", err)
	}

	srv := &Server{cfg: cfg, db: db, hub: newHub(), nodeHub: newNodeHub()}
	addr := net.JoinHostPort(cfg.Host, cfg.Port)
	log.Printf("local-auth-server listening on http://%s (db driver: %s)", addr, cfg.DBDriver)
	if err := newRouter(srv).Run(addr); err != nil {
		log.Fatal(err)
	}
}
