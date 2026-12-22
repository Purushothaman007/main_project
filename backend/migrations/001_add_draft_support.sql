-- Minimal, idempotent migration to support Weekly Assignment draft autosave
-- in public.code_submissions (no new tables or columns required).

-- 1. Drop any existing CHECK constraint on public.code_submissions.status
--    (handles both default and custom constraint names safely).
DO $$
DECLARE
    constraint_name TEXT;
BEGIN
    FOR constraint_name IN
        SELECT con.conname
        FROM pg_constraint con
        JOIN pg_class rel ON rel.oid = con.conrelid
        JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
        WHERE nsp.nspname = 'public'
          AND rel.relname = 'code_submissions'
          AND con.contype = 'c'
          AND pg_get_constraintdef(con.oid) ILIKE '%status%'
    LOOP
        EXECUTE format(
            'ALTER TABLE public.code_submissions DROP CONSTRAINT %I',
            constraint_name
        );
    END LOOP;
END $$;

-- 2. Re-add status CHECK constraint allowing 'draft' and 'error'.
ALTER TABLE public.code_submissions
    ADD CONSTRAINT code_submissions_status_check
    CHECK (status IN ('draft', 'saved', 'running', 'completed', 'failed', 'error'));

-- 3. Enforce at most one active draft row per (student_id, question_id, language).
CREATE UNIQUE INDEX IF NOT EXISTS uq_code_submissions_active_draft
    ON public.code_submissions (student_id, question_id, language)
    WHERE status = 'draft';
