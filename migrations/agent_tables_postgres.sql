-- ShopEase Ops Desk AI Agent tables (PostgreSQL / psycopg v3)

CREATE TABLE IF NOT EXISTS agent_tasks (
    id SERIAL PRIMARY KEY,
    idempotency_key TEXT UNIQUE NOT NULL,
    entity_type TEXT NOT NULL DEFAULT 'product'
        CHECK (entity_type IN ('product', 'seller', 'order', 'digest')),
    entity_id INTEGER,
    skill TEXT NOT NULL
        CHECK (skill IN ('listing_seo', 'listing_policy', 'seller_triage', 'order_risk', 'daily_digest', 'unknown')),
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'draft_ready', 'approved', 'edited_approved', 'rejected', 'escalated', 'fallback_manual', 'failed')),
    requested_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    requested_role TEXT NOT NULL DEFAULT 'admin',
    reviewed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    reviewed_at TIMESTAMPTZ,
    confidence DOUBLE PRECISION,
    risk_level TEXT NOT NULL DEFAULT 'low'
        CHECK (risk_level IN ('low', 'medium', 'high')),
    input_snapshot_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    proposed_patch_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    applied_patch_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    output_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    flags_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    review_note TEXT NOT NULL DEFAULT '',
    error_message TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_agent_tasks_status_created
    ON agent_tasks (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_agent_tasks_skill_created
    ON agent_tasks (skill, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_agent_tasks_entity
    ON agent_tasks (entity_type, entity_id);

CREATE INDEX IF NOT EXISTS idx_agent_tasks_requested_by_created
    ON agent_tasks (requested_by, created_at DESC);

CREATE TABLE IF NOT EXISTS agent_runs (
    id SERIAL PRIMARY KEY,
    task_id INTEGER REFERENCES agent_tasks(id) ON DELETE CASCADE,
    stage TEXT NOT NULL
        CHECK (stage IN ('router', 'draft', 'policy', 'reasoning', 'validation', 'fallback', 'decision')),
    model TEXT NOT NULL DEFAULT '',
    provider TEXT NOT NULL DEFAULT 'openrouter',
    status TEXT NOT NULL
        CHECK (status IN ('ok', 'timeout', 'rate_limited', 'budget_exceeded', 'bad_json', 'disabled', 'missing_key', 'error', 'skipped')),
    prompt_tokens INTEGER NOT NULL DEFAULT 0,
    completion_tokens INTEGER NOT NULL DEFAULT 0,
    estimated_cost_usd DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    latency_ms INTEGER NOT NULL DEFAULT 0,
    error_code TEXT NOT NULL DEFAULT '',
    error_detail TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_agent_runs_task_id
    ON agent_runs (task_id, id);

CREATE INDEX IF NOT EXISTS idx_agent_runs_created_at
    ON agent_runs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_agent_runs_status_created
    ON agent_runs (status, created_at DESC);
