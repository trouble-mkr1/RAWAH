-- Run on the existing RAWAH database after schema.sql.
-- A repeated request must never create duplicate stock or payment movements.
BEGIN;

CREATE TABLE IF NOT EXISTS delivery_requests (
    recorded_by BIGINT NOT NULL REFERENCES users(id),
    request_id UUID NOT NULL,
    payload_hash TEXT NOT NULL CHECK (length(payload_hash) = 64),
    response JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (recorded_by, request_id)
);

COMMIT;
