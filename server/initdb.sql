DROP TABLE IF EXISTS blockchain_operation CASCADE;
DROP TABLE IF EXISTS wallet_record CASCADE;
DROP TABLE IF EXISTS oidc CASCADE;

CREATE TABLE oidc(
    sno BIGSERIAL PRIMARY KEY,
    op TEXT not null,
    sub TEXT not null,
    uid TEXT,
    gid TEXT,
    UNIQUE(op, sub)
);

CREATE TABLE wallet_record(
    sno BIGSERIAL PRIMARY KEY,
    oidc_account_id BIGINT not null REFERENCES oidc(sno) ON DELETE CASCADE,
    uid TEXT not null,
    wallet_address TEXT not null,
    oidc_share BYTEA not null CHECK(octet_length(oidc_share) = 32),
    sealed_backup JSONB not null,
    credential_id BYTEA,
    credential_transports JSONB,
    credential_label TEXT,
    UNIQUE(oidc_account_id, wallet_address),
    UNIQUE(credential_id)
);

CREATE TABLE blockchain_operation(
    sno BIGSERIAL PRIMARY KEY,
    oidc_account_id BIGINT not null REFERENCES oidc(sno) ON DELETE CASCADE,
    uid TEXT,
    type TEXT not null,
    txid TEXT not null UNIQUE,
    request BYTEA not null,
    payload JSONB not null,
    gid TEXT UNIQUE,
    status TEXT not null CHECK(status IN ('pending', 'completed', 'failed')),
    response JSONB,
    created_at TIMESTAMPTZ not null DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX blockchain_operation_one_pending_per_account
    ON blockchain_operation(oidc_account_id)
    WHERE status='pending';
