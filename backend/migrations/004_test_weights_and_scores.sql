-- Test case weights and automatic scoring of student submissions.
-- Idempotent. Apply after 003, then restart the backend.

BEGIN;

-- Marks for a test = weight / sum of all approved weights * question points.
ALTER TABLE public.question_test_cases
    ADD COLUMN IF NOT EXISTS weight INTEGER NOT NULL DEFAULT 1
        CHECK (weight BETWEEN 0 AND 100);

-- grading_status is NULL for drafts, older submissions, and questions without test cases.
ALTER TABLE public.code_submissions
    ADD COLUMN IF NOT EXISTS grading_status VARCHAR(20) NULL
        CHECK (grading_status IN ('queued', 'running', 'done', 'failed')),
    ADD COLUMN IF NOT EXISTS score NUMERIC(8, 2) NULL,
    ADD COLUMN IF NOT EXISTS max_score INTEGER NULL,
    ADD COLUMN IF NOT EXISTS grading_report JSONB NULL;

COMMIT;
