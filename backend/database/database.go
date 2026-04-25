package database

import (
	"context"
	"fmt"
	"log"
	"os"

	"github.com/jackc/pgx/v5/pgxpool"
)

var DB *pgxpool.Pool

func InitDB() {
	connStr := fmt.Sprintf("postgres://%s:%s@%s:%s/%s?sslmode=disable",
		os.Getenv("DB_USER"), os.Getenv("DB_PASSWORD"), os.Getenv("DB_HOST"), os.Getenv("DB_PORT"), os.Getenv("DB_NAME"))
	var err error
	DB, err = pgxpool.New(context.Background(), connStr)
	if err != nil {
		log.Fatalf("Unable to connect to database: %v", err)
	}

	applyMigrations()
	log.Println("Database initialized.")
}

func applyMigrations() {
	log.Println("Applying database migrations...")
	migrations := []string{
		// 1. Organizations
		`CREATE TABLE IF NOT EXISTS organizations (
            id UUID PRIMARY KEY,
            name VARCHAR(255) NOT NULL,
            org_id VARCHAR(100) NOT NULL UNIQUE,
            created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
        );`,
		// 2. Users
		`CREATE TABLE IF NOT EXISTS users (
            id UUID PRIMARY KEY,
            email VARCHAR(255) NOT NULL,
            name VARCHAR(255) NOT NULL,
            password_hash VARCHAR(255) NOT NULL,
            role VARCHAR(50) NOT NULL,
            status VARCHAR(20) NOT NULL DEFAULT 'pending',
            organization_id UUID NOT NULL REFERENCES organizations(id),
            created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(email, organization_id)
        );`,
		// 3. Member Votes
		`CREATE TABLE IF NOT EXISTS proposal_votes (
            proposal_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            voter_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (proposal_id, voter_id)
        );`,
		// 4. Documents (UPDATED: Added parent_id and version)
		`CREATE TABLE IF NOT EXISTS documents (
            id UUID PRIMARY KEY,
            name VARCHAR(255) NOT NULL,
            hash VARCHAR(255) NOT NULL,
            workspace VARCHAR(100) NOT NULL,
            owner_email VARCHAR(255) NOT NULL,
            status VARCHAR(50) NOT NULL DEFAULT 'pending',
            storage_id VARCHAR(255) NOT NULL,
            organization_id UUID NOT NULL REFERENCES organizations(id),
            required_approvals INT DEFAULT 1,
            upload_timestamp TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
            parent_id UUID REFERENCES documents(id), -- New Column
            version INT DEFAULT 1                    -- New Column
        );`,
		// 5. Document Votes
		`CREATE TABLE IF NOT EXISTS document_votes (
            document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
            voter_email VARCHAR(255) NOT NULL,
            vote_timestamp TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (document_id, voter_email)
        );`,
		// 6. Ledger (RESTORED: So it persists on reset)
		`CREATE TABLE IF NOT EXISTS ledger (
            id UUID PRIMARY KEY,
            transaction_id VARCHAR(64) NOT NULL UNIQUE,
            previous_hash VARCHAR(64) NOT NULL,
            data_hash VARCHAR(64) NOT NULL,
            event_type VARCHAR(50) NOT NULL,
            payload JSONB NOT NULL,
            created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
        );`,
	}

	for i, migration := range migrations {
		_, err := DB.Exec(context.Background(), migration)
		if err != nil {
			log.Fatalf("Failed to apply migration %d: %v", i+1, err)
		}
	}

	// Optional: Seed Genesis Block if ledger is empty
	DB.Exec(context.Background(), `
		INSERT INTO ledger (id, transaction_id, previous_hash, data_hash, event_type, payload)
		SELECT gen_random_uuid(), '0000000000000000', '0000000000000000', 'GENESIS_HASH', 'GENESIS', '{}'::jsonb
		WHERE NOT EXISTS (SELECT 1 FROM ledger);
	`)

	log.Println("Database migrations applied successfully.")
}
