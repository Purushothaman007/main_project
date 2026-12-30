-- User profiles, week settings and teacher-edited marks.
-- Idempotent. Apply after 005, then restart the backend.

BEGIN;

-- Set for accounts an admin creates; cleared when the person picks their own password.
ALTER TABLE public.users
    ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS public.user_profiles (
    user_id BIGINT PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
    roll_no VARCHAR(30) NULL UNIQUE,  -- students only
    department VARCHAR(100) NOT NULL,
    date_of_birth DATE NOT NULL,
    phone VARCHAR(10) NOT NULL,
    address VARCHAR(500) NOT NULL,
    blood_group VARCHAR(3) NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- The first version of this file also stored Aadhaar numbers.
ALTER TABLE public.user_profiles
    DROP COLUMN IF EXISTS aadhaar_encrypted,
    DROP COLUMN IF EXISTS aadhaar_last4;
-- Only the backend may read this table, not Supabase's public API.
ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.lab_weeks
    ADD COLUMN IF NOT EXISTS allow_copy_paste BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS hints_enabled BOOLEAN NOT NULL DEFAULT TRUE;

-- Everyone who submitted gets the marks of this test, for example because it is wrong.
ALTER TABLE public.question_test_cases
    ADD COLUMN IF NOT EXISTS award_to_all BOOLEAN NOT NULL DEFAULT FALSE;

-- Final mark = (override_score, or else the best submission) + bonus, within 0..points.
CREATE TABLE IF NOT EXISTS public.score_adjustments (
    question_id BIGINT NOT NULL REFERENCES public.lab_questions(id) ON DELETE CASCADE,
    student_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    override_score NUMERIC(8, 2) NULL CHECK (override_score >= 0),
    bonus NUMERIC(8, 2) NOT NULL DEFAULT 0,
    reason VARCHAR(300) NULL,
    updated_by BIGINT NULL REFERENCES public.users(id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (question_id, student_id)
);
ALTER TABLE public.score_adjustments ENABLE ROW LEVEL SECURITY;

COMMIT;
