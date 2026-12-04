package main

import (
	"errors"
	"net/http"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	"golang.org/x/crypto/bcrypt"
	"gorm.io/gorm"
)

const (
	minPasswordLen = 8
	maxPasswordLen = 72 // bcrypt only uses the first 72 bytes
	maxFailedLogin = 5
	lockDuration   = 15 * time.Minute
)

var usernamePattern = regexp.MustCompile(`^[A-Za-z0-9_.-]{3,32}$`)

// Pre-computed hash used to equalize timing when the username does not exist.
var dummyHash, _ = bcrypt.GenerateFromPassword([]byte("dummy-password"), bcrypt.DefaultCost)

type Server struct {
	cfg     *Config
	db      *gorm.DB
	hub     *hub
	nodeHub *nodeHub
}

type credentials struct {
	Username    string `json:"username"`
	Password    string `json:"password"`
	DisplayName string `json:"displayName"`
}

type userView struct {
	UID         string    `json:"uid"`
	Username    string    `json:"username"`
	DisplayName string    `json:"displayName"`
	CreatedAt   time.Time `json:"createdAt"`
}

func toView(u *User) userView {
	return userView{UID: u.ID, Username: u.Username, DisplayName: u.DisplayName, CreatedAt: u.CreatedAt}
}

func fail(c *gin.Context, status int, code, message string) {
	c.AbortWithStatusJSON(status, gin.H{"code": code, "message": message})
}

func (s *Server) issueToken(u *User) (string, error) {
	now := time.Now()
	claims := jwt.RegisteredClaims{
		Subject:   u.ID,
		IssuedAt:  jwt.NewNumericDate(now),
		ExpiresAt: jwt.NewNumericDate(now.Add(s.cfg.TokenTTL)),
	}
	return jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString(s.cfg.JWTSecret)
}

func (s *Server) respondWithSession(c *gin.Context, status int, u *User) {
	token, err := s.issueToken(u)
	if err != nil {
		fail(c, http.StatusInternalServerError, "INTERNAL", "Could not create session")
		return
	}
	c.JSON(status, gin.H{"token": token, "user": toView(u)})
}

// POST /api/auth/register
func (s *Server) Register(c *gin.Context) {
	var in credentials
	if err := c.ShouldBindJSON(&in); err != nil {
		fail(c, http.StatusBadRequest, "BAD_REQUEST", "Invalid request body")
		return
	}

	username := strings.TrimSpace(in.Username)
	if !usernamePattern.MatchString(username) {
		fail(c, http.StatusBadRequest, "INVALID_USERNAME",
			"Username must be 3-32 characters: letters, numbers, '_', '.' or '-'")
		return
	}
	if utf8.RuneCountInString(in.Password) < minPasswordLen {
		fail(c, http.StatusBadRequest, "WEAK_PASSWORD", "Password must be at least 8 characters")
		return
	}
	if len(in.Password) > maxPasswordLen {
		fail(c, http.StatusBadRequest, "INVALID_PASSWORD", "Password must be at most 72 bytes")
		return
	}

	displayName := strings.TrimSpace(in.DisplayName)
	if displayName == "" {
		displayName = username
	}
	if utf8.RuneCountInString(displayName) > 64 {
		fail(c, http.StatusBadRequest, "INVALID_DISPLAY_NAME", "Display name must be at most 64 characters")
		return
	}

	hash, err := bcrypt.GenerateFromPassword([]byte(in.Password), bcrypt.DefaultCost)
	if err != nil {
		fail(c, http.StatusInternalServerError, "INTERNAL", "Could not create account")
		return
	}

	user := &User{
		ID:            uuid.NewString(),
		Username:      username,
		UsernameLower: strings.ToLower(username),
		DisplayName:   displayName,
		PasswordHash:  string(hash),
	}
	if err := s.db.Create(user).Error; err != nil {
		if errors.Is(err, gorm.ErrDuplicatedKey) {
			fail(c, http.StatusConflict, "USERNAME_TAKEN", "This username is already taken")
			return
		}
		fail(c, http.StatusInternalServerError, "INTERNAL", "Could not create account")
		return
	}

	s.respondWithSession(c, http.StatusCreated, user)
}

// POST /api/auth/login
func (s *Server) Login(c *gin.Context) {
	var in credentials
	if err := c.ShouldBindJSON(&in); err != nil {
		fail(c, http.StatusBadRequest, "BAD_REQUEST", "Invalid request body")
		return
	}

	const invalidMsg = "Invalid username or password"
	lower := strings.ToLower(strings.TrimSpace(in.Username))

	var user User
	err := s.db.Where("username_lower = ?", lower).First(&user).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			// Burn the same CPU time as a real check so response time does not reveal valid usernames.
			_ = bcrypt.CompareHashAndPassword(dummyHash, []byte(in.Password))
			fail(c, http.StatusUnauthorized, "INVALID_CREDENTIALS", invalidMsg)
			return
		}
		fail(c, http.StatusInternalServerError, "INTERNAL", "Could not sign in")
		return
	}

	if user.LockedUntil != nil && time.Now().Before(*user.LockedUntil) {
		fail(c, http.StatusTooManyRequests, "ACCOUNT_LOCKED",
			"Too many failed attempts. Please try again later")
		return
	}

	if bcrypt.CompareHashAndPassword([]byte(user.PasswordHash), []byte(in.Password)) != nil {
		updates := map[string]any{"failed_attempts": user.FailedAttempts + 1}
		if user.FailedAttempts+1 >= maxFailedLogin {
			updates["failed_attempts"] = 0
			updates["locked_until"] = time.Now().Add(lockDuration)
		}
		s.db.Model(&user).Updates(updates)
		fail(c, http.StatusUnauthorized, "INVALID_CREDENTIALS", invalidMsg)
		return
	}

	if user.FailedAttempts != 0 || user.LockedUntil != nil {
		s.db.Model(&user).Updates(map[string]any{"failed_attempts": 0, "locked_until": nil})
	}
	s.respondWithSession(c, http.StatusOK, &user)
}

// GET /api/auth/me
func (s *Server) Me(c *gin.Context) {
	user := c.MustGet("user").(*User)
	c.JSON(http.StatusOK, gin.H{"user": toView(user)})
}

// requireAuth validates the Bearer token and loads the user into the context.
func (s *Server) requireAuth(c *gin.Context) {
	header := c.GetHeader("Authorization")
	raw, ok := strings.CutPrefix(header, "Bearer ")
	if !ok || raw == "" {
		fail(c, http.StatusUnauthorized, "UNAUTHORIZED", "Missing token")
		return
	}

	claims := &jwt.RegisteredClaims{}
	token, err := jwt.ParseWithClaims(raw, claims, func(t *jwt.Token) (any, error) {
		return s.cfg.JWTSecret, nil
	}, jwt.WithValidMethods([]string{jwt.SigningMethodHS256.Alg()}), jwt.WithExpirationRequired())
	if err != nil || !token.Valid || claims.Subject == "" {
		fail(c, http.StatusUnauthorized, "UNAUTHORIZED", "Invalid or expired token")
		return
	}

	var user User
	if err := s.db.First(&user, "id = ?", claims.Subject).Error; err != nil {
		fail(c, http.StatusUnauthorized, "UNAUTHORIZED", "Account no longer exists")
		return
	}
	c.Set("user", &user)
	c.Next()
}
