"""Runs 003_question_bank.sql against a throwaway PostgreSQL container."""
import time
from pathlib import Path

import docker
import psycopg
import pytest

MIGRATION = Path(__file__).resolve().parents[1] / "migrations" / "003_question_bank.sql"

OLD_SCHEMA = """
CREATE TABLE users (id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name TEXT);
CREATE TABLE labs (id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    teacher_id BIGINT NOT NULL REFERENCES users(id));
CREATE TABLE lab_weeks (id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    lab_id BIGINT NOT NULL REFERENCES labs(id) ON DELETE CASCADE);
CREATE TABLE lab_questions (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    week_id BIGINT NOT NULL REFERENCES lab_weeks(id) ON DELETE CASCADE,
    title VARCHAR(200) NOT NULL, problem_statement TEXT NOT NULL,
    input_format TEXT, output_format TEXT, constraints_text TEXT,
    sample_input TEXT, sample_output TEXT,
    points INTEGER NOT NULL DEFAULT 0, sequence_number INTEGER NOT NULL DEFAULT 1,
    is_published BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_lab_questions_week_sequence UNIQUE (week_id, sequence_number));
CREATE TABLE question_test_cases (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    question_id BIGINT NOT NULL REFERENCES lab_questions(id) ON DELETE CASCADE,
    input_data TEXT NOT NULL, expected_output TEXT NOT NULL,
    is_sample BOOLEAN NOT NULL DEFAULT FALSE, sequence_number INTEGER NOT NULL,
    CONSTRAINT uq_question_test_cases_sequence UNIQUE (question_id, sequence_number));
INSERT INTO users (name) VALUES ('Teacher');
INSERT INTO labs (teacher_id) VALUES (1);
INSERT INTO lab_weeks (lab_id) VALUES (1);
INSERT INTO lab_questions (week_id, title, problem_statement, constraints_text, sequence_number)
    VALUES (1, 'Sum', 'Add', '1 <= n', 1), (1, 'Max', 'Find max', NULL, 2);
INSERT INTO question_test_cases (question_id, input_data, expected_output, is_sample, sequence_number)
    VALUES (1, '1 2', '3', TRUE, 1), (1, '4 5', '9', FALSE, 2), (2, '1 7', '7', TRUE, 1);
"""


@pytest.fixture(scope="module")
def pg():
    try:
        client = docker.from_env()
        client.ping()
        container = client.containers.run(
            "postgres:16-alpine",
            environment={"POSTGRES_PASSWORD": "test"},
            ports={"5432/tcp": ("127.0.0.1", None)},
            detach=True,
        )
    except docker.errors.DockerException as exc:
        pytest.skip(f"Docker unavailable: {exc}")
    try:
        container.reload()
        port = container.ports["5432/tcp"][0]["HostPort"]
        deadline = time.time() + 45
        while True:
            try:
                conn = psycopg.connect(
                    f"host=127.0.0.1 port={port} user=postgres password=test connect_timeout=3",
                    autocommit=True,
                )
                break
            except psycopg.OperationalError:
                if time.time() > deadline:
                    raise
                time.sleep(0.5)
        yield conn
        conn.close()
    finally:
        container.remove(force=True, v=True)


def test_migration_moves_data_and_is_idempotent(pg):
    pg.execute(OLD_SCHEMA)
    sql = MIGRATION.read_text(encoding="utf-8")
    pg.execute(sql)
    pg.execute(sql)  # running it twice must change nothing

    rows = pg.execute(
        "SELECT lq.id, q.title, q.version, q.author_id, q.constraints_text "
        "FROM lab_questions lq JOIN questions q ON q.id = lq.question_id ORDER BY lq.id"
    ).fetchall()
    assert rows == [(1, "Sum", 1, 1, "1 <= n"), (2, "Max", 1, 1, None)]
    assert pg.execute("SELECT count(*) FROM questions").fetchone() == (2,)

    tests = pg.execute(
        "SELECT q.title, tc.input_data, tc.is_sample, tc.source, tc.status "
        "FROM question_test_cases tc JOIN questions q ON q.id = tc.bank_question_id ORDER BY tc.id"
    ).fetchall()
    assert tests == [
        ("Sum", "1 2", True, "teacher", "approved"),
        ("Sum", "4 5", False, "teacher", "approved"),
        ("Max", "1 7", True, "teacher", "approved"),
    ]

    # 004 adds weights and scores on top.
    pg.execute("CREATE TABLE code_submissions (id BIGINT PRIMARY KEY)")
    pg.execute("INSERT INTO code_submissions VALUES (1)")
    scoring = MIGRATION.with_name("004_test_weights_and_scores.sql").read_text(encoding="utf-8")
    pg.execute(scoring)
    pg.execute(scoring)
    assert pg.execute("SELECT DISTINCT weight FROM question_test_cases").fetchall() == [(1,)]
    assert pg.execute("SELECT grading_status, score FROM code_submissions").fetchone() == (None, None)

    # 006 adds profiles, week settings and marks.
    marks = MIGRATION.with_name("006_profiles_week_settings_marks.sql").read_text(encoding="utf-8")
    pg.execute(marks)
    pg.execute(marks)
    assert pg.execute("SELECT must_change_password FROM users").fetchall() == [(False,)]
    assert pg.execute("SELECT allow_copy_paste, hints_enabled FROM lab_weeks").fetchall() == [
        (False, True)
    ]
    assert pg.execute("SELECT DISTINCT award_to_all FROM question_test_cases").fetchall() == [
        (False,)
    ]

    # 007 adds languages and CATs. Weeks and CATs are numbered separately.
    pg.execute(
        "ALTER TABLE lab_weeks ADD week_number INT NOT NULL DEFAULT 1, "
        "ADD CONSTRAINT uq_lab_weeks_lab_week UNIQUE (lab_id, week_number); "
        "ALTER TABLE code_submissions ADD question_id BIGINT"
    )
    cats = MIGRATION.with_name("007_cat_and_languages.sql").read_text(encoding="utf-8")
    pg.execute(cats)
    pg.execute(cats)
    assert pg.execute("SELECT kind, allowed_languages FROM lab_weeks").fetchall() == [
        ("lab", ["python", "java", "cpp"])
    ]
    pg.execute("INSERT INTO lab_weeks (lab_id, week_number, kind) VALUES (1, 1, 'cat')")
    with pytest.raises(psycopg.errors.UniqueViolation):
        pg.execute("INSERT INTO lab_weeks (lab_id, week_number, kind) VALUES (1, 1, 'cat')")

    # Removing a question from a week keeps the bank question and its tests.
    pg.execute("DELETE FROM lab_questions WHERE id = 1")
    assert pg.execute(
        "SELECT count(*) FROM question_test_cases tc JOIN questions q ON q.id = tc.bank_question_id "
        "WHERE q.title = 'Sum'"
    ).fetchone() == (2,)

    # Only one active job per question.
    pg.execute("INSERT INTO test_generation_jobs (question_id, seed) VALUES (1, 1)")
    with pytest.raises(psycopg.errors.UniqueViolation):
        pg.execute("INSERT INTO test_generation_jobs (question_id, seed) VALUES (1, 2)")
