-- +goose Up
CREATE TABLE ledger (
    id UUID PRIMARY KEY,
    transaction_id VARCHAR(64) NOT NULL UNIQUE, -- The "TxID"
    previous_hash VARCHAR(64) NOT NULL,         -- Links to the previous row (The Blockchain part)
    data_hash VARCHAR(64) NOT NULL,             -- Hash of the actual data being stored
    event_type VARCHAR(50) NOT NULL,            -- e.g., "DOCUMENT_UPLOAD", "DOCUMENT_VERIFIED"
    payload JSONB NOT NULL,                     -- details: {docId: "...", owner: "..."}
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- Initialize with a genesis block if empty
INSERT INTO ledger (id, transaction_id, previous_hash, data_hash, event_type, payload)
SELECT gen_random_uuid(), '0000000000000000', '0000000000000000', 'GENESIS_HASH', 'GENESIS', '{}'::jsonb
WHERE NOT EXISTS (SELECT 1 FROM ledger);

-- +goose Down
DROP TABLE ledger;
