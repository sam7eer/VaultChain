package utils

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"vault-chain/backend/database"

	"github.com/google/uuid"
)

// RecordToLedger adds an immutable entry linked to the previous one
func RecordToLedger(eventType string, payload map[string]interface{}) error {
	// 1. Get the hash of the LAST entry
	var prevHash string
	err := database.DB.QueryRow(context.Background(),
		"SELECT data_hash FROM ledger ORDER BY created_at DESC LIMIT 1").Scan(&prevHash)
	if err != nil {
		prevHash = "0000000000000000" // Fallback for very first entry
	}

	// 2. Create the data hash for THIS entry (PrevHash + Data)
	payloadBytes, _ := json.Marshal(payload)
	hashInput := fmt.Sprintf("%s%s%s", prevHash, eventType, string(payloadBytes))

	hasher := sha256.New()
	hasher.Write([]byte(hashInput))
	currentHash := hex.EncodeToString(hasher.Sum(nil))

	// 3. Generate a fake "TxID" (just for UI consistency)
	txID := uuid.New().String()

	// 4. Insert into DB
	_, err = database.DB.Exec(context.Background(),
		`INSERT INTO ledger (id, transaction_id, previous_hash, data_hash, event_type, payload)
         VALUES ($1, $2, $3, $4, $5, $6)`,
		uuid.New(), txID, prevHash, currentHash, eventType, payloadBytes)

	return err
}
