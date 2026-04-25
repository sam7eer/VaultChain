package handlers

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
	"vault-chain/backend/database"
	"vault-chain/backend/utils" // Ensure this is imported for RecordToLedger

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
)

func finalizeApproval(docID, approverEmail string, version int, parentID string) {
	// 1. Mark NEW document as verified
	database.DB.Exec(context.Background(), "UPDATE documents SET status='verified' WHERE id=$1", docID)

	// 2. If this is an update, mark the OLD document (Parent) as 'archived'
	if parentID != "" && version > 1 {
		database.DB.Exec(context.Background(), "UPDATE documents SET status='archived' WHERE id=$1", parentID)
	}

	// 3. Ledger
	utils.RecordToLedger("DOCUMENT_VERIFIED", map[string]interface{}{
		"docId":            docID,
		"status":           "Verified",
		"version":          version,
		"consensusReached": true,
		"finalApprover":    approverEmail,
	})
}

func ProposeDocumentHandler(c *gin.Context) {
	file, err := c.FormFile("file")
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "File not provided"})
		return
	}
	workspace := c.PostForm("workspace")
	parentID := c.PostForm("parentId") // <--- NEW: Check if this is an update
	proposerEmail := strings.ToLower(strings.TrimSpace(c.GetString("userEmail")))
	orgID := c.GetString("orgID")

	// 1. Save File Locally
	docID := uuid.New().String()
	if _, err := os.Stat("uploads"); os.IsNotExist(err) {
		os.Mkdir("uploads", 0755)
	}

	src, err := file.Open()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to open file"})
		return
	}
	defer src.Close()

	hash := sha256.New()
	io.Copy(hash, src)
	hashStr := hex.EncodeToString(hash.Sum(nil))
	src.Seek(0, 0)

	if err := c.SaveUploadedFile(file, filepath.Join("uploads", fmt.Sprintf("%s_%s", docID, file.Filename))); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to save file"})
		return
	}

	// 2. Calculate Required Approvals
	var totalActive int
	database.DB.QueryRow(context.Background(),
		"SELECT COUNT(*) FROM users WHERE organization_id=$1 AND (status='Active' OR status='active')", orgID).Scan(&totalActive)
	if totalActive == 0 {
		totalActive = 1
	}

	// 3. Determine Version & Parent (For Updates)
	version := 1
	var dbParentID interface{} = nil // Go way to handle SQL NULL

	if parentID != "" {
		var lastVersion int
		// Fetch version of the parent to increment
		err := database.DB.QueryRow(context.Background(), "SELECT version FROM documents WHERE id=$1", parentID).Scan(&lastVersion)
		if err == nil {
			version = lastVersion + 1
			dbParentID = parentID
		}
	}

	// 4. Insert into Database (With Version & Parent)
	_, err = database.DB.Exec(context.Background(),
		`INSERT INTO documents (id, name, hash, workspace, owner_email, status, storage_id, organization_id, required_approvals, parent_id, version)
         VALUES ($1, $2, $3, $4, $5, 'pending', $6, $7, $8, $9, $10)`,
		docID, file.Filename, hashStr, workspace, proposerEmail, docID, orgID, totalActive, dbParentID, version)

	if err != nil {
		log.Printf("DB Error: %v", err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Database insert failed"})
		return
	}

	// 5. Auto-Vote & Ledger (Same as before)
	database.DB.Exec(context.Background(), "INSERT INTO document_votes (document_id, voter_email) VALUES ($1, $2)", docID, proposerEmail)

	eventType := "DOCUMENT_PROPOSED"
	if version > 1 {
		eventType = "MODIFICATION_PROPOSED"
	}

	utils.RecordToLedger(eventType, map[string]interface{}{
		"docId":     docID,
		"filename":  file.Filename,
		"version":   version,
		"parentId":  parentID,
		"proposer":  proposerEmail,
		"autoVoted": true,
	})

	// 6. Immediate Consensus Check
	if totalActive == 1 {
		// If explicit consensus reached (1/1 user)
		finalizeApproval(docID, proposerEmail, version, parentID)
	}

	c.JSON(http.StatusCreated, gin.H{"message": "Proposal submitted successfully", "docId": docID})
}

// ApproveDocumentHandler (Records Vote & Checks Consensus)
func ApproveDocumentHandler(c *gin.Context) {
	docID := c.Param("id")
	userEmail := strings.ToLower(strings.TrimSpace(c.GetString("userEmail")))

	var req struct {
		Approved bool `json:"approved"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid request"})
		return
	}

	// 1. Handle Rejection
	if !req.Approved {
		_, err := database.DB.Exec(context.Background(), "UPDATE documents SET status='rejected' WHERE id=$1", docID)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to update status"})
			return
		}

		// Record rejection to ledger
		utils.RecordToLedger("DOCUMENT_REJECTED", map[string]interface{}{
			"docId":    docID,
			"rejecter": userEmail,
		})

		c.JSON(http.StatusOK, gin.H{"message": "Document rejected"})
		return
	}

	// 2. Record Vote
	_, err := database.DB.Exec(context.Background(),
		"INSERT INTO document_votes (document_id, voter_email) VALUES ($1, $2) ON CONFLICT DO NOTHING",
		docID, userEmail)

	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to record vote"})
		return
	}

	// 3. Check Consensus
	var voteCount, required int
	// We count votes...
	database.DB.QueryRow(context.Background(), "SELECT COUNT(*) FROM document_votes WHERE document_id=$1", docID).Scan(&voteCount)
	// We check requirement...
	database.DB.QueryRow(context.Background(), "SELECT required_approvals FROM documents WHERE id=$1", docID).Scan(&required)

	// 4. Update Status if Threshold Met
	if voteCount >= required {
		// Fetch version info to handle archiving
		var version int
		var parentIDSql *string // Handle SQL NULL

		// Get the version and parent_id of the document being approved
		err := database.DB.QueryRow(context.Background(), "SELECT version, parent_id FROM documents WHERE id=$1", docID).Scan(&version, &parentIDSql)
		if err != nil {
			log.Printf("Error fetching doc metadata: %v", err)
		}

		parentID := ""
		if parentIDSql != nil {
			parentID = *parentIDSql
		}

		// Call the helper to finalize (Verify New + Archive Old + Ledger)
		finalizeApproval(docID, userEmail, version, parentID)

		c.JSON(http.StatusOK, gin.H{"message": "Document Verified (Consensus Reached)"})
	} else {
		c.JSON(http.StatusOK, gin.H{"message": fmt.Sprintf("Vote recorded. %d/%d approvals.", voteCount, required)})
	}
}

// GetPendingDocumentsHandler (Returns documents with status='pending')
func GetPendingDocumentsHandler(c *gin.Context) {
	orgID := c.GetString("orgID")
	userEmail := strings.ToLower(c.GetString("userEmail"))

	rows, err := database.DB.Query(context.Background(),
		"SELECT id, name, hash, workspace, owner_email, status, upload_timestamp, required_approvals FROM documents WHERE organization_id=$1 AND status='pending'", orgID)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	defer rows.Close()

	var pendingDocs []gin.H

	for rows.Next() {
		var d struct {
			ID, Name, Hash, Workspace, Owner, Status string
			Time                                     time.Time
			Req                                      int
		}
		rows.Scan(&d.ID, &d.Name, &d.Hash, &d.Workspace, &d.Owner, &d.Status, &d.Time, &d.Req)

		// Check if I have voted
		var hasVoted bool
		database.DB.QueryRow(context.Background(), "SELECT EXISTS(SELECT 1 FROM document_votes WHERE document_id=$1 AND voter_email=$2)", d.ID, userEmail).Scan(&hasVoted)

		// Filter: Show if I have NOT voted yet
		if !hasVoted {
			// Fetch current approvals
			var approvers []gin.H
			vRows, _ := database.DB.Query(context.Background(), "SELECT voter_email FROM document_votes WHERE document_id=$1", d.ID)
			for vRows.Next() {
				var vEmail string
				vRows.Scan(&vEmail)
				approvers = append(approvers, gin.H{"userId": vEmail, "approved": true})
			}
			vRows.Close()

			// Fill remaining slots for UI
			currentCount := len(approvers)
			for i := currentCount; i < d.Req; i++ {
				approvers = append(approvers, gin.H{"userId": "waiting", "approved": false})
			}

			pendingDocs = append(pendingDocs, gin.H{
				"id": d.ID, "name": d.Name, "hash": d.Hash, "workspace": d.Workspace,
				"uploadedBy": d.Owner, "status": d.Status, "uploadDate": d.Time,
				"requiredApprovals": d.Req, "approvals": approvers,
			})
		}
	}

	if pendingDocs == nil {
		pendingDocs = []gin.H{}
	}
	c.JSON(http.StatusOK, pendingDocs)
}

// GetAllDocumentsHandler (Returns all documents)
func GetAllDocumentsHandler(c *gin.Context) {
	orgID := c.GetString("orgID")

	// UPDATED QUERY: Added 'parent_id' to the SELECT list
	rows, err := database.DB.Query(context.Background(),
		`SELECT id, name, hash, workspace, owner_email, status, upload_timestamp, required_approvals, version, parent_id
         FROM documents WHERE organization_id=$1 ORDER BY upload_timestamp DESC`, orgID)

	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	defer rows.Close()

	var allDocs []gin.H
	for rows.Next() {
		var d struct {
			ID, Name, Hash, Workspace, Owner, Status string
			Time                                     time.Time
			Req, Version                             int
		}
		var parentIDSql *string // Handle SQL NULL for parent_id

		// Scan version AND parent_id
		err := rows.Scan(&d.ID, &d.Name, &d.Hash, &d.Workspace, &d.Owner, &d.Status, &d.Time, &d.Req, &d.Version, &parentIDSql)
		if err != nil {
			log.Printf("Scan error: %v", err)
			continue
		}

		var parentID string
		if parentIDSql != nil {
			parentID = *parentIDSql
		}

		var approvers []gin.H
		vRows, _ := database.DB.Query(context.Background(), "SELECT voter_email FROM document_votes WHERE document_id=$1", d.ID)
		for vRows.Next() {
			var vEmail string
			vRows.Scan(&vEmail)
			approvers = append(approvers, gin.H{"userId": vEmail, "approved": true})
		}
		vRows.Close()

		allDocs = append(allDocs, gin.H{
			"id":                d.ID,
			"name":              d.Name,
			"hash":              d.Hash,
			"workspace":         d.Workspace,
			"uploadedBy":        d.Owner,
			"status":            d.Status,
			"uploadDate":        d.Time,
			"requiredApprovals": d.Req,
			"approvals":         approvers,
			"version":           d.Version,
			"parentId":          parentID, // <--- Sent to Frontend
		})
	}

	if allDocs == nil {
		allDocs = []gin.H{}
	}
	c.JSON(http.StatusOK, allDocs)
}

// GetDocumentContentHandler
func GetDocumentContentHandler(c *gin.Context) {
	docID := c.Param("id")
	var name string
	err := database.DB.QueryRow(context.Background(), "SELECT name FROM documents WHERE id=$1", docID).Scan(&name)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "Document not found"})
		return
	}

	filename := fmt.Sprintf("%s_%s", docID, name)
	c.File(filepath.Join("uploads", filename))
}

// GetDocumentHistoryHandler (REAL Ledger Audit Trail)
// backend/handlers/document_handler.go

func GetDocumentHistoryHandler(c *gin.Context) {
	orgID := c.GetString("orgID")

	// QUERY: Uses LEFT JOIN and ::text casts to prevent "operator does not exist: uuid = text" errors
	query := `
		SELECT
			l.transaction_id, l.created_at, l.event_type, l.payload,
			COALESCE(d.name, 'System Event') as doc_name,
			COALESCE(d.id::text, '') as doc_id
		FROM ledger l
		LEFT JOIN documents d ON l.payload->>'docId' = d.id::text
		WHERE
            l.payload->>'orgId' = $1
            OR
            d.organization_id::text = $1
		ORDER BY l.created_at DESC
	`

	rows, err := database.DB.Query(context.Background(), query, orgID)
	if err != nil {
		log.Printf("History Query Error: %v", err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to fetch audit trail"})
		return
	}
	defer rows.Close()

	var history []gin.H

	for rows.Next() {
		var txID, eventType, docName, docID string
		var ts time.Time
		var payloadBytes []byte

		if err := rows.Scan(&txID, &ts, &eventType, &payloadBytes, &docName, &docID); err != nil {
			log.Printf("Row Scan Error: %v", err)
			continue
		}

		// Decode the JSONB payload (this contains 'version' if we saved it)
		var dataMap map[string]interface{}
		if err := json.Unmarshal(payloadBytes, &dataMap); err != nil {
			dataMap = map[string]interface{}{"error": "Corrupt ledger data"}
		}

		if _, ok := dataMap["Status"]; !ok {
			dataMap["Status"] = eventType
		}

		// Handle Member Name for non-document events
		displayTitle := docName
		if docName == "System Event" && dataMap["name"] != nil {
			if nameStr, ok := dataMap["name"].(string); ok {
				displayTitle = fmt.Sprintf("Member: %s", nameStr)
			}
		}

		// Fetch approvers for the "Details" popup
		var currentApprovers []string
		// Only query if docID is a valid UUID
		if len(docID) > 10 {
			voteRows, err := database.DB.Query(context.Background(),
				"SELECT voter_email FROM document_votes WHERE document_id=$1::uuid", docID)

			if err == nil {
				for voteRows.Next() {
					var email string
					voteRows.Scan(&email)
					currentApprovers = append(currentApprovers, email)
				}
				voteRows.Close()
			}
		}

		history = append(history, gin.H{
			"txId":      txID,
			"timestamp": ts,
			"docId":     docID,
			"docName":   displayTitle,
			"data":      dataMap, // Frontend accesses entry.data.version from here
			"approvers": currentApprovers,
		})
	}

	if history == nil {
		history = []gin.H{}
	}

	c.JSON(http.StatusOK, history)
}

func GetDocumentByIDHandler(c *gin.Context) {
	c.JSON(200, gin.H{})
}

func VerifyDocumentHandler(c *gin.Context) {
	var req struct {
		Hash string `json:"hash" binding:"required"`
	}

	// Validate input
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Hash is required"})
		return
	}

	// 1. Check if the document exists in the 'documents' table using the Hash
	var docID, name, workspace, owner, status string
	var uploadTime time.Time

	err := database.DB.QueryRow(context.Background(),
		"SELECT id, name, workspace, owner_email, status, upload_timestamp FROM documents WHERE hash=$1",
		req.Hash).Scan(&docID, &name, &workspace, &owner, &status, &uploadTime)

	if err != nil {
		// Case A: Hash does not exist in our system at all
		c.JSON(http.StatusOK, gin.H{
			"status":  "not_found",
			"message": "No document with this hash exists in the system.",
		})
		return
	}

	// 2. Check the Immutable Ledger for a 'DOCUMENT_VERIFIED' event linked to this DocID
	var txID string
	var verifiedAt time.Time

	// We query the ledger for the specific event type and matching docId in the JSON payload
	err = database.DB.QueryRow(context.Background(),
		`SELECT transaction_id, created_at
         FROM ledger
         WHERE event_type='DOCUMENT_VERIFIED' AND payload->>'docId' = $1
         ORDER BY created_at DESC LIMIT 1`,
		docID).Scan(&txID, &verifiedAt)

	if err != nil {
		// Case B: Document exists in DB, but has NO verification record in Ledger
		// This means it is either still pending, rejected, or the DB was manually tampered with.
		c.JSON(http.StatusOK, gin.H{
			"status":  "unverified",
			"message": "Document exists but has not been verified on the ledger.",
			"details": gin.H{
				"currentStatus": status, // e.g., 'pending'
				"fileName":      name,
				"uploadedBy":    owner,
				"uploadedAt":    uploadTime,
			},
		})
		return
	}

	// Case C: Success - Document exists AND is recorded as Verified in the Ledger
	c.JSON(http.StatusOK, gin.H{
		"status":  "verified",
		"message": "✅ Document is authentic and verified on the ledger.",
		"ledgerRecord": gin.H{
			"transactionId": txID,
			"verifiedAt":    verifiedAt,
		},
		"document": gin.H{
			"name":       name,
			"owner":      owner,
			"workspace":  workspace,
			"uploadedAt": uploadTime,
		},
	})
}
