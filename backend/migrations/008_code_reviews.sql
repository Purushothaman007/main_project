-- AI reviews of the code that students submitted in a CAT.
-- Idempotent. Apply after 007, then restart the backend.

BEGIN;

CREATE TABLE IF NOT EXISTS public.code_reviews (
    submission_id BIGINT PRIMARY KEY REFERENCES public.code_submissions(id) ON DELETE CASCADE,
    status VARCHAR(20) NOT NULL DEFAULT 'queued'
        CHECK (status IN ('queued', 'running', 'done', 'failed')),
    review JSONB NULL,  -- set when the status is done
    error TEXT NULL,    -- set when the status is failed
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Only the backend may read this table, not Supabase's public API.
ALTER TABLE public.code_reviews ENABLE ROW LEVEL SECURITY;

COMMIT;
