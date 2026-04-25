package handlers

import (
	"context"
	"log"
	"net/http"
	"strings"
	"vault-chain/backend/database"
	"vault-chain/backend/models"
	"vault-chain/backend/utils"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
)

type RegisterRequest struct {
	Name     string `json:"name"`
	Email    string `json:"email"`
	Password string `json:"password"`
	OrgID    string `json:"orgId"`
}

// RegisterHandler (Join Organization)
func RegisterHandler(c *gin.Context) {
	var req RegisterRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid request"})
		return
	}

	req.Email = strings.ToLower(strings.TrimSpace(req.Email))

	// 1. Validate Org
	var orgUUID string
	err := database.DB.QueryRow(context.Background(), "SELECT id FROM organizations WHERE org_id=$1", req.OrgID).Scan(&orgUUID)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "Organization ID not found"})
		return
	}

	hashedPwd, _ := utils.HashPassword(req.Password)
	userID := uuid.New()

	// 2. Insert User (Status: Pending)
	_, err = database.DB.Exec(context.Background(),
		"INSERT INTO users (id, email, name, password_hash, role, status, organization_id) VALUES ($1, $2, $3, $4, 'Member', 'pending', $5)",
		userID, req.Email, req.Name, hashedPwd, orgUUID)

	if err != nil {
		c.JSON(http.StatusConflict, gin.H{"error": "User email already exists"})
		return
	}

	utils.RecordToLedger("MEMBER_PROPOSED", map[string]interface{}{
		"userId": userID.String(),
		"name":   req.Name,
		"email":  req.Email,
		"orgId":  req.OrgID,
		"method": "Self_Registration",
	})

	c.JSON(http.StatusCreated, gin.H{"message": "Registration successful. Please wait for admin approval."})
}

// LoginHandler - Authenticates and returns REAL Database IDs
func LoginHandler(c *gin.Context) {
	var req models.LoginRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid request"})
		return
	}

	req.Email = strings.ToLower(strings.TrimSpace(req.Email))

	var user models.User
	var status string
	var orgName string

	// Check Email AND OrgID (Join to get Org Name too)
	query := `
		SELECT u.id, u.name, u.email, u.password_hash, u.role, u.status, u.organization_id, o.name
		FROM users u
		JOIN organizations o ON u.organization_id = o.id
		WHERE u.email=$1
	`
	// Note: We relaxed the org_id check in query for simplicity, but you can add 'AND o.org_id=$2' back if needed.

	err := database.DB.QueryRow(context.Background(), query, req.Email).Scan(
		&user.ID, &user.Name, &user.Email, &user.PasswordHash, &user.Role, &status, &user.OrgID, &orgName,
	)

	if err != nil {
		log.Printf("Login Error: %v", err)
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Invalid credentials"})
		return
	}

	if status != "Active" && status != "active" {
		c.JSON(http.StatusForbidden, gin.H{"error": "Account is pending approval."})
		return
	}

	if !utils.CheckPasswordHash(req.Password, user.PasswordHash) {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Invalid credentials"})
		return
	}

	// Generate Token (Simulated)
	token, err := utils.GenerateToken(user.Email, user.Role, user.Name, user.OrgID)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to generate token"})
		return
	} // Using email as token for simple Bearer auth

	c.JSON(http.StatusOK, gin.H{
		"accessToken": token,
		"user": gin.H{
			"id":      user.ID, // Real UUID
			"email":   user.Email,
			"name":    user.Name,
			"role":    user.Role,
			"orgName": orgName,
		},
	})
}
