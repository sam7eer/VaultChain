-- +goose Up
CREATE TABLE member_proposals (
    id UUID PRIMARY KEY,
    email VARCHAR(255) NOT NULL,
    role VARCHAR(50) NOT NULL,
    proposer_id UUID NOT NULL REFERENCES users(id),
    status VARCHAR(50) NOT NULL DEFAULT 'pending',
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- New table to track votes for member approvals
CREATE TABLE proposal_votes (
    proposal_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    voter_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (proposal_id, voter_id)
);

-- +goose Down
DROP TABLE proposal_votes;
DROP TABLE member_proposals;
