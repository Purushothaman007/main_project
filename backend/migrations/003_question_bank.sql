-- Question bank, versioning, teacher solutions and automatic test case generation.
-- Idempotent and transactional. Apply after 001 and 002, then restart the backend
-- with the matching code (the previous backend version cannot create questions
-- once this migration has run).
--
-- public.lab_questions keeps its ids and becomes the week <-> question link
-- (order, points, published state), so submissions and drafts are unaffected.
-- Its old content columns are kept as a backup and are no longer read or written.

BEGIN;

-- 1. Question bank. Each row is one version; root_question_id is NULL on version 1.
CREATE TABLE IF NOT EXISTS public.questions (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    root_question_id BIGINT NULL
        REFERENCES public.questions(id) ON DELETE CASCADE,
    version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
    author_id BIGINT NULL
        REFERENCES public.users(id) ON DELETE SET NULL,
    title VARCHAR(200) NOT NULL,
    problem_statement TEXT NOT NULL,
    input_format TEXT,
    output_format TEXT,
    constraints_text TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- Set only on rows copied from lab_questions by this migration.
    migrated_from_lab_question_id BIGINT UNIQUE,

    CONSTRAINT uq_questions_root_version
        UNIQUE (root_question_id, version)
);

CREATE INDEX IF NOT EXISTS idx_questions_author_id ON public.questions(author_id);

-- 2. Teacher reference solution, one per question version.
CREATE TABLE IF NOT EXISTS public.question_solutions (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    question_id BIGINT NOT NULL UNIQUE
        REFERENCES public.questions(id) ON DELETE CASCADE,
    language VARCHAR(30) NOT NULL
        CHECK (language IN ('python', 'java', 'cpp')),
    source_code TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 3. Background generation jobs.
CREATE TABLE IF NOT EXISTS public.test_generation_jobs (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    question_id BIGINT NOT NULL
        REFERENCES public.questions(id) ON DELETE CASCADE,
    requested_by BIGINT NULL
        REFERENCES public.users(id) ON DELETE SET NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'queued'
        CHECK (status IN ('queued', 'running', 'completed', 'needs_attention', 'failed')),
    step VARCHAR(100),
    error TEXT,
    seed INTEGER NOT NULL,
    model VARCHAR(100),
    generator_script TEXT,
    validator_script TEXT,
    report JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    finished_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_test_generation_jobs_question_id
    ON public.test_generation_jobs(question_id);

-- At most one active job per question.
CREATE UNIQUE INDEX IF NOT EXISTS uq_test_generation_jobs_active
    ON public.test_generation_jobs(question_id)
    WHERE status IN ('queued', 'running');

-- 4. Copy every existing week question into the bank.
ALTER TABLE public.lab_questions
    ADD COLUMN IF NOT EXISTS question_id BIGINT NULL
        REFERENCES public.questions(id) ON DELETE RESTRICT;

INSERT INTO public.questions (
    author_id, title, problem_statement, input_format, output_format,
    constraints_text, created_at, migrated_from_lab_question_id
)
SELECT l.teacher_id, lq.title, lq.problem_statement, lq.input_format,
       lq.output_format, lq.constraints_text, lq.created_at, lq.id
FROM public.lab_questions lq
JOIN public.lab_weeks w ON w.id = lq.week_id
JOIN public.labs l ON l.id = w.lab_id
WHERE lq.question_id IS NULL
ON CONFLICT (migrated_from_lab_question_id) DO NOTHING;

UPDATE public.lab_questions lq
SET question_id = q.id
FROM public.questions q
WHERE lq.question_id IS NULL
  AND q.migrated_from_lab_question_id = lq.id;

ALTER TABLE public.lab_questions ALTER COLUMN question_id SET NOT NULL;
ALTER TABLE public.lab_questions ALTER COLUMN title DROP NOT NULL;
ALTER TABLE public.lab_questions ALTER COLUMN problem_statement DROP NOT NULL;

CREATE INDEX IF NOT EXISTS idx_lab_questions_question_id
    ON public.lab_questions(question_id);

-- 5. Attach test cases to the bank question instead of the week link.
ALTER TABLE public.question_test_cases
    ADD COLUMN IF NOT EXISTS bank_question_id BIGINT NULL
        REFERENCES public.questions(id) ON DELETE CASCADE,
    ADD COLUMN IF NOT EXISTS source VARCHAR(20) NOT NULL DEFAULT 'teacher'
        CHECK (source IN ('teacher', 'generated')),
    ADD COLUMN IF NOT EXISTS category VARCHAR(20) NULL
        CHECK (category IN ('minimum', 'maximum', 'random', 'special')),
    ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'approved'
        CHECK (status IN ('draft', 'approved', 'stale')),
    ADD COLUMN IF NOT EXISTS job_id BIGINT NULL
        REFERENCES public.test_generation_jobs(id) ON DELETE SET NULL;

UPDATE public.question_test_cases tc
SET bank_question_id = lq.question_id
FROM public.lab_questions lq
WHERE tc.bank_question_id IS NULL
  AND lq.id = tc.question_id;

ALTER TABLE public.question_test_cases ALTER COLUMN bank_question_id SET NOT NULL;
ALTER TABLE public.question_test_cases ALTER COLUMN question_id DROP NOT NULL;

-- Removing a question from a week must no longer delete its test cases.
DO $$
DECLARE
    fk_name TEXT;
BEGIN
    FOR fk_name IN
        SELECT con.conname
        FROM pg_constraint con
        WHERE con.conrelid = 'public.question_test_cases'::regclass
          AND con.confrelid = 'public.lab_questions'::regclass
          AND con.contype = 'f'
    LOOP
        EXECUTE format(
            'ALTER TABLE public.question_test_cases DROP CONSTRAINT %I', fk_name
        );
    END LOOP;
END $$;

ALTER TABLE public.question_test_cases
    ADD CONSTRAINT question_test_cases_question_id_fkey
    FOREIGN KEY (question_id) REFERENCES public.lab_questions(id) ON DELETE SET NULL;

ALTER TABLE public.question_test_cases
    DROP CONSTRAINT IF EXISTS uq_question_test_cases_sequence;

CREATE UNIQUE INDEX IF NOT EXISTS uq_question_test_cases_bank_sequence
    ON public.question_test_cases(bank_question_id, source, sequence_number);

COMMIT;
