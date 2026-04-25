package handlers

import (
	"context"
	"fmt"
	"net/http"
	"vault-chain/backend/database"
	"vault-chain/backend/utils"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
)

// GetMembersHandler
func GetMembersHandler(c *gin.Context) {
	orgID := c.GetString("orgID")
	rows, err := database.DB.Query(context.Background(),
		"SELECT id, name, email, role, status FROM users WHERE organization_id=$1", orgID)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Database error"})
		return
	}
	defer rows.Close()

	type MemberResponse struct {
		ID     string `json:"id"`
		Name   string `json:"name"`
		Email  string `json:"email"`
		Role   string `json:"role"`
		Status string `json:"status"`
	}
	var members []MemberResponse
	for rows.Next() {
		var m MemberResponse
		rows.Scan(&m.ID, &m.Name, &m.Email, &m.Role, &m.Status)
		members = append(members, m)
	}
	c.JSON(http.StatusOK, gin.H{"members": members})
}

// InviteMemberHandler
func InviteMemberHandler(c *gin.Context) {
	type InviteRequest struct {
		Email    string `json:"email"`
		Name     string `json:"name"`
		Role     string `json:"role"`
		Password string `json:"password"`
	}
	var req InviteRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	orgID := c.GetString("orgID")
	hashedPwd, _ := utils.HashPassword(req.Password)
	userID := uuid.New()

	_, err := database.DB.Exec(context.Background(),
		"INSERT INTO users (id, email, name, password_hash, role, status, organization_id) VALUES ($1, $2, $3, $4, $5, 'pending', $6)",
		userID, req.Email, req.Name, hashedPwd, req.Role, orgID)

	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "User already exists"})
		return
	}

	inviter := c.GetString("userEmail")

	utils.RecordToLedger("MEMBER_PROPOSED", map[string]interface{}{
		"userId":    userID.String(),
		"email":     req.Email,
		"name":      req.Name,
		"role":      req.Role,
		"invitedBy": inviter,
		"method":    "Invitation",
	})

	c.JSON(http.StatusOK, gin.H{"success": true, "message": "Invite sent"})
}

// GetMemberProposalsHandler
func GetMemberProposalsHandler(c *gin.Context) {
	orgID := c.GetString("orgID")

	// 1. Get Required Votes (Total Active)
	var totalActive int
	database.DB.QueryRow(context.Background(),
		"SELECT COUNT(*) FROM users WHERE organization_id=$1 AND (status='Active' OR status='active')", orgID).Scan(&totalActive)

	// 2. Get Pending Users
	rows, err := database.DB.Query(context.Background(),
		"SELECT id, name, email, role FROM users WHERE organization_id=$1 AND LOWER(status)='pending'", orgID)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Database error"})
		return
	}
	defer rows.Close()

	var proposals []gin.H
	for rows.Next() {
		var pid, name, email, role string
		rows.Scan(&pid, &name, &email, &role)

		// 3. Get Votes
		voteRows, _ := database.DB.Query(context.Background(), "SELECT voter_id FROM proposal_votes WHERE proposal_id=$1", pid)
		var approvals []gin.H
		for voteRows.Next() {
			var vid string
			voteRows.Scan(&vid)
			approvals = append(approvals, gin.H{"userId": vid, "approved": true})
		}
		voteRows.Close()

		proposals = append(proposals, gin.H{
			"id":                pid,
			"name":              name,
			"email":             email,
			"role":              role,
			"requestedBy":       "Self-Registered",
			"status":            "pending",
			"approvals":         approvals,
			"requiredApprovals": totalActive,
			"timestamp":         "2023-01-01T00:00:00Z",
		})
	}

	if proposals == nil {
		proposals = []gin.H{}
	}
	c.JSON(http.StatusOK, gin.H{"proposals": proposals})
}

// ApproveMemberHandler
// ApproveMemberHandler
func ApproveMemberHandler(c *gin.Context) {
	proposalID := c.Param("id")
	voterID := c.GetString("userID")
	orgID := c.GetString("orgID")

	var req struct {
		Approved bool `json:"approved"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid request"})
		return
	}

	// 1. Handle Rejection
	if !req.Approved {
		database.DB.Exec(context.Background(), "DELETE FROM users WHERE id=$1", proposalID)
		database.DB.Exec(context.Background(), "DELETE FROM proposal_votes WHERE proposal_id=$1", proposalID)

		// LEDGER: Record Rejection
		utils.RecordToLedger("MEMBER_REJECTED", map[string]interface{}{
			"proposalId": proposalID,
			"rejectedBy": c.GetString("userEmail"),
		})

		c.JSON(http.StatusOK, gin.H{"success": true, "message": "Member rejected"})
		return
	}

	// 2. Record Vote
	_, err := database.DB.Exec(context.Background(),
		"INSERT INTO proposal_votes (proposal_id, voter_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
		proposalID, voterID)

	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to record vote"})
		return
	}

	// 3. Check Consensus
	var voteCount int
	database.DB.QueryRow(context.Background(), "SELECT COUNT(*) FROM proposal_votes WHERE proposal_id=$1", proposalID).Scan(&voteCount)

	var totalActive int
	database.DB.QueryRow(context.Background(), "SELECT COUNT(*) FROM users WHERE organization_id=$1 AND (status='Active' OR status='active')", orgID).Scan(&totalActive)

	if voteCount >= totalActive {
		// --- FETCH APPROVERS (Before Deleting Votes) ---
		voteRows, _ := database.DB.Query(context.Background(),
			"SELECT u.email FROM proposal_votes pv JOIN users u ON pv.voter_id = u.id WHERE pv.proposal_id=$1", proposalID)

		var approvers []string
		for voteRows.Next() {
			var email string
			voteRows.Scan(&email)
			approvers = append(approvers, email)
		}
		voteRows.Close()

		// --- UPDATE STATUS ---
		database.DB.Exec(context.Background(), "UPDATE users SET status='Active' WHERE id=$1", proposalID)

		// --- LEDGER: RECORD ACTIVATION ---
		utils.RecordToLedger("MEMBER_ACTIVATED", map[string]interface{}{
			"userId":    proposalID,
			"approvers": approvers,
			"consensus": true,
		})

		// --- CLEANUP ---
		database.DB.Exec(context.Background(), "DELETE FROM proposal_votes WHERE proposal_id=$1", proposalID)

		c.JSON(http.StatusOK, gin.H{"success": true, "message": "Consensus reached! Member activated."})
	} else {
		c.JSON(http.StatusOK, gin.H{"success": true, "message": fmt.Sprintf("Vote recorded. %d/%d approvals.", voteCount, totalActive)})
	}
}
