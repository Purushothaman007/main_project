-- Allowed languages for weeks, and CAT exams.
-- Idempotent. Apply after 006, then restart the backend.

BEGIN;

ALTER TABLE public.lab_weeks
    ADD COLUMN IF NOT EXISTS allowed_languages JSONB NOT NULL DEFAULT '["python", "java", "cpp"]',
    -- lab = weekly assignment, cat = exam with a row in cat_settings
    ADD COLUMN IF NOT EXISTS kind VARCHAR(10) NOT NULL DEFAULT 'lab' CHECK (kind IN ('lab', 'cat'));

-- Weeks and CATs are numbered separately.
ALTER TABLE public.lab_weeks DROP CONSTRAINT IF EXISTS uq_lab_weeks_lab_week;
CREATE UNIQUE INDEX IF NOT EXISTS uq_lab_weeks_lab_kind_number
    ON public.lab_weeks (lab_id, kind, week_number);

CREATE TABLE IF NOT EXISTS public.cat_settings (
    week_id BIGINT PRIMARY KEY REFERENCES public.lab_weeks(id) ON DELETE CASCADE,
    starts_at TIMESTAMPTZ NOT NULL,
    ends_at TIMESTAMPTZ NOT NULL,
    duration_minutes INTEGER NULL CHECK (duration_minutes > 0),  -- NULL = until ends_at
    allow_run BOOLEAN NOT NULL DEFAULT TRUE,
    free_switches INTEGER NOT NULL DEFAULT 1 CHECK (free_switches >= 0),
    -- Percent of the total marks taken off for each switch after the free ones.
    -- One more switch than the list has submits the CAT.
    reductions JSONB NOT NULL DEFAULT '[5, 10, 15, 20]',
    results_released BOOLEAN NOT NULL DEFAULT FALSE,
    CHECK (ends_at > starts_at)
);

CREATE TABLE IF NOT EXISTS public.cat_attempts (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    week_id BIGINT NOT NULL REFERENCES public.lab_weeks(id) ON DELETE CASCADE,
    student_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    started_at TIMESTAMPTZ NOT NULL,
    extended_until TIMESTAMPTZ NULL,  -- set when a teacher gives this student more time
    finished_at TIMESTAMPTZ NULL,
    finish_reason VARCHAR(20) NULL,  -- student | time | switches | teacher
    device_key VARCHAR(64) NOT NULL,
    last_seen_at TIMESTAMPTZ NOT NULL,
    UNIQUE (week_id, student_id)
);
CREATE INDEX IF NOT EXISTS idx_cat_attempts_student ON public.cat_attempts (student_id);

-- One row for each time a student left the exam screen.
CREATE TABLE IF NOT EXISTS public.cat_switches (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    attempt_id BIGINT NOT NULL REFERENCES public.cat_attempts(id) ON DELETE CASCADE,
    kind VARCHAR(20) NOT NULL,  -- tab | window | fullscreen | closed | disconnected
    left_at TIMESTAMPTZ NOT NULL,
    returned_at TIMESTAMPTZ NULL,
    ignored BOOLEAN NOT NULL DEFAULT FALSE  -- TRUE = does not count
);
CREATE INDEX IF NOT EXISTS idx_cat_switches_attempt ON public.cat_switches (attempt_id);

-- The teacher's decision on the final mark of a student.
CREATE TABLE IF NOT EXISTS public.cat_marks (
    week_id BIGINT NOT NULL REFERENCES public.lab_weeks(id) ON DELETE CASCADE,
    student_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    choice VARCHAR(10) NOT NULL CHECK (choice IN ('score', 'reduced', 'custom')),
    custom_mark NUMERIC(8, 2) NULL CHECK (custom_mark >= 0),
    decided_by BIGINT NULL REFERENCES public.users(id) ON DELETE SET NULL,
    decided_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (week_id, student_id)
);

-- Only the backend may read these tables, not Supabase's public API.
ALTER TABLE public.cat_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cat_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cat_switches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cat_marks ENABLE ROW LEVEL SECURITY;

-- Marks and submission pages look submissions up by question.
CREATE INDEX IF NOT EXISTS idx_code_submissions_question ON public.code_submissions (question_id);

COMMIT;
