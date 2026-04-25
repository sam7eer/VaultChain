package handlers

import (
	"context"
	"log"
	"net/http"
	"vault-chain/backend/database"
	"vault-chain/backend/models"
	"vault-chain/backend/utils" // Ensure utils is imported

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
)

func CreateOrganizationHandler(c *gin.Context) {
	var req models.CreateOrganizationRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	hashedPwd, err := utils.HashPassword(req.Password)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to secure password"})
		return
	}

	tx, err := database.DB.Begin(context.Background())
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "DB Error"})
		return
	}
	defer tx.Rollback(context.Background())

	orgUUID := uuid.New()
	adminUUID := uuid.New()

	// 1. Create Org
	_, err = tx.Exec(context.Background(),
		"INSERT INTO organizations (id, name, org_id) VALUES ($1, $2, $3)",
		orgUUID, req.OrgName, req.OrgID)
	if err != nil {
		log.Printf("CreateOrg Error: %v", err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to create organization"})
		return
	}

	// 2. Create Admin (Status: Active)
	_, err = tx.Exec(context.Background(),
		"INSERT INTO users (id, email, name, password_hash, role, status, organization_id) VALUES ($1, $2, $3, $4, $5, 'Active', $6)",
		adminUUID, req.CreatorEmail, req.CreatorName, hashedPwd, "Admin", orgUUID)

	if err != nil {
		log.Printf("CreateUser Error: %v", err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to create admin user"})
		return
	}

	tx.Commit(context.Background())

	// --- LEDGER: RECORD GENESIS EVENTS ---
	// Record Organization Creation
	utils.RecordToLedger("ORGANIZATION_CREATED", map[string]interface{}{
		"orgId":   req.OrgID,
		"orgName": req.OrgName,
		"creator": req.CreatorEmail,
	})

	// Record Admin Activation
	utils.RecordToLedger("MEMBER_ACTIVATED", map[string]interface{}{
		"userId": adminUUID.String(),
		"email":  req.CreatorEmail,
		"name":   req.CreatorName,
		"role":   "Admin",
		"method": "Genesis_Admin",
	})

	c.JSON(http.StatusCreated, gin.H{"orgId": req.OrgID, "message": "Organization created successfully"})
}
