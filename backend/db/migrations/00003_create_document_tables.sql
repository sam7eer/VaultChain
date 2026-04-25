-- +goose Up
CREATE TABLE documents (
    id UUID PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    hash VARCHAR(255) NOT NULL,
    workspace VARCHAR(100) NOT NULL,
    owner_email VARCHAR(255) NOT NULL,
    status VARCHAR(50) NOT NULL DEFAULT 'pending',
    storage_id VARCHAR(255) NOT NULL,
    organization_id UUID NOT NULL REFERENCES organizations(id),
    required_approvals INT DEFAULT 1,
    upload_timestamp TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE document_votes (
    document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    voter_email VARCHAR(255) NOT NULL,
    vote_timestamp TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (document_id, voter_email)
);

-- +goose Down
DROP TABLE document_votes;
DROP TABLE documents;
