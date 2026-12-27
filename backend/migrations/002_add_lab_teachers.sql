-- Idempotent migration to support shared labs (co-teachers) in public.lab_teachers.
-- public.labs.teacher_id remains the parent teacher (lab creator / owner).

CREATE TABLE IF NOT EXISTS public.lab_teachers (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    lab_id BIGINT NOT NULL
        REFERENCES public.labs(id) ON DELETE CASCADE,
    teacher_id BIGINT NOT NULL
        REFERENCES public.users(id) ON DELETE CASCADE,
    added_by BIGINT NULL
        REFERENCES public.users(id) ON DELETE SET NULL,
    added_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT uq_lab_teachers_lab_teacher
        UNIQUE (lab_id, teacher_id)
);

CREATE INDEX IF NOT EXISTS idx_lab_teachers_lab_id
    ON public.lab_teachers(lab_id);

CREATE INDEX IF NOT EXISTS idx_lab_teachers_teacher_id
    ON public.lab_teachers(teacher_id);
