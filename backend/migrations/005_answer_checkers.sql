-- Optional checker program per question version, for questions with several correct answers.
-- Idempotent. Apply after 004, then restart the backend.

BEGIN;

CREATE TABLE IF NOT EXISTS public.question_checkers (
    question_id BIGINT PRIMARY KEY
        REFERENCES public.questions(id) ON DELETE CASCADE,
    source_code TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

COMMIT;
