# Standardized Browser-Based Coding Environment (Module 1)

Module 1 of a college programming laboratory and examination platform: a browser-based IDE that executes student code inside isolated, resource-limited Docker containers.

---

## Technical Architecture & Stack

* **Frontend:** React + Vite + TypeScript, Axios (Clean academic auth & role portals UI).
* **Backend:** Python + FastAPI + Pydantic v2 + SQLAlchemy + `psycopg` + `bcrypt` + `PyJWT` + Uvicorn.
* **Execution Sandboxing:** Docker Engine, one image per language, strict resource limits (1 CPU core, 256MB RAM, 64 PIDs, network disabled, capability drop `ALL`, non-root `sandbox` UID 1000).
* **Supported Languages (v1):** Python 3.11, Java 17, C++ (GCC).

---

## Project Structure

```
project-root/
├── frontend/                  # React + Vite + TypeScript Frontend
│   ├── src/
│   │   ├── components/        # Header, CodeEditor, StdinPanel, OutputPanel
│   │   ├── api/               # Axios API client
│   │   ├── types/             # Shared TS types mirroring backend schemas
│   │   ├── utils/             # Default code snippets
│   │   └── App.tsx
│   ├── package.json
│   └── vite.config.ts
│
├── backend/                   # FastAPI Code Execution Engine
│   ├── app/
│   │   ├── main.py            # FastAPI entrypoint & router registry
│   │   ├── api/v1/            # API route handlers (/execute, /health)
│   │   ├── services/          # ExecutionService & DockerService
│   │   ├── models/            # Language configuration definitions
│   │   ├── schemas/           # Pydantic request/response models
│   │   ├── core/              # Config settings & structured logging
│   │   └── utils/             # Workspace & ID utilities
│   ├── tests/                 # Comprehensive test suite (29 tests)
│   └── requirements.txt
│
├── docker/                    # Language Sandbox Dockerfiles
│   ├── python/Dockerfile      # college-code-python:3.11
│   ├── java/Dockerfile        # college-code-java:17
│   └── cpp/Dockerfile         # college-code-cpp:gcc
│
├── docs/                      # Architectural & Security Documentation
│   ├── architecture.md
│   ├── execution-flow.md
│   ├── security.md
│   └── troubleshooting.md
│
├── docker-compose.yml
└── README.md
```

---

## Quickstart Guide

### 1. Build Required Docker Sandbox Images
From the project root directory, run:

```bash
docker build -t college-code-python:3.11 -f docker/python/Dockerfile docker/python
docker build -t college-code-java:17 -f docker/java/Dockerfile docker/java
docker build -t college-code-cpp:gcc -f docker/cpp/Dockerfile docker/cpp
```

### 2. Configure Environment & Start the Backend API Server
Copy `backend/.env.example` to `backend/.env` and fill in your PostgreSQL (`coding_lab_db`) credentials and `AUTH_SECRET_KEY`:

```env
DB_HOST=localhost
DB_PORT=5432
DB_NAME=coding_lab_db
DB_USER=your_postgres_username
DB_PASSWORD=your_postgres_password
AUTH_SECRET_KEY=change-this-to-a-long-random-secret-key
AUTH_TOKEN_EXPIRE_MINUTES=480
```

Then activate the virtual environment, install dependencies, and start Uvicorn:
```bash
cd backend
python -m venv .venv
.\.venv\Scripts\activate
pip install -r requirements.txt
uvicorn app.main:app --host 127.0.0.1 --port 8001 --reload
```
Swagger UI will be accessible at: `http://127.0.0.1:8001/docs`

### 3. Start the Frontend
In a new terminal:
```bash
cd frontend
npm install
npm run dev
```
Open `http://localhost:3000` in your browser.

---

## Profiles, Week Settings & Marks

### Setup

Run `backend/migrations/006_profiles_week_settings_marks.sql` after `005`, **before** starting this
version of the backend. Signing in fails without it. Then run `backend/migrations/007_cat_and_languages.sql`
(allowed languages and CATs); weeks do not load without it. Then run
`backend/migrations/008_code_reviews.sql` (AI code reviews); the **Result** page of a CAT does not load without it.

### How it works

- **First sign-in:** students and teachers fill in their details once (roll number for students only).
  Teachers created by an admin first replace the password the admin gave them.
  The server refuses everything else until this is done.
- **Forgotten passwords:** an admin resets them on the **Accounts** page. The new password is temporary and shown
  once.
- **Running code:** needs an account, and each person can run code 20 times a minute (`EXECUTIONS_PER_MINUTE` in
  `backend/.env`).
- **Lab scores:** the lab's **Scores** tab lists each student's total per week, with a CSV download. A draft week is
  included once it has marks.
- **Week settings:** copy and paste is off, AI hints are on and all languages are allowed by default. The copy and paste block runs in
  the browser, so it discourages copying but cannot fully prevent it.
- **Marks:** `final mark = (mark set by a teacher, or else the best submission) + added marks`, kept between
  0 and the question's points.
- **Wrong test case:** in **Scores**, everyone who submitted can be given the marks of one test case. It is no
  longer run, and all submissions are scored again.

---

## CAT Exams

Teachers create a CAT in the lab's **CAT** tab, with the same questions and test cases as a week.

- **Time:** a CAT opens between its start and end time while it is published. The teacher can change the times,
  stop it, give one student or everyone more time, or open it again. The server keeps the time.
- **Exam screen:** full screen, no AI hints, one browser per student. Leaving full screen, switching tab or
  window, and closing or reloading the page count as switches. Losing focus for under 2 seconds does not.
- **Reductions:** set per CAT: free switches, then a percentage of the **total** marks for each further switch.
  One more switch than the list submits the CAT.
- **Submitting:** code is saved while the student writes. When the CAT ends, the last saved code of each question
  is submitted.
- **Final marks:** in **Result** the teacher chooses once for all students whether the full score or the score
  after the reductions counts (at first the reduced one). The teacher can edit the mark of a single student, ignore
  unfair switches, and then release the marks. Students see no scores before that.
- **AI code review:** when a student has submitted and the code is scored, the test generation model
  (`TESTGEN_BASE_URL`, `TESTGEN_MODEL`) reviews the submission that counts for each question: complexity, code
  quality, possible issues and suggestions. Reviews are written one after the other, about 10 seconds each. Teachers
  open them in **Result**, students on the page of the CAT once it is over for everyone. They never change a mark.
- **Limits:** a web page cannot fully block Alt+Tab, a second device or a changed browser. Keep an invigilator in
  the room.

---

## Speed

Most of the waiting time is the distance to the database: every query is one trip. Create the Supabase project in
the region closest to the backend (Mumbai, `ap-south-1`, for India).

---

## Question Bank & Test Case Generation

Teachers can reuse questions across weeks and generate hidden test cases from their own solution.

### Question Bank page

**Question Bank** in the teacher menu lists the questions the signed-in teacher made, whether or
not they are in a week. There the teacher can search, create, edit, copy and delete them, prepare
their source code and test cases, and add them to a week or CAT.

- An edit in the bank also reaches the weeks of the teacher that use the same version. A week in
  which the question was edited separately keeps its own version, and so do the labs of other
  teachers. The edit page names these weeks.
- If the question is published, answered or shared, an edit makes a new version. Earlier
  submissions keep the version they were answered with.
- A question can be deleted only when no week or CAT uses it.

### Setup

1. **Database:** back up the database, then run `backend/migrations/003_question_bank.sql` once
   (after `001` and `002`), for example in the Supabase SQL editor. Restart the backend with this
   version of the code right after; the older backend cannot create questions on the new schema.
   Then run `backend/migrations/004_test_weights_and_scores.sql` (test weights and scores) and
   `backend/migrations/005_answer_checkers.sql` (answer checkers).
2. **Model:** install [Ollama](https://ollama.com) and run `ollama pull qwen2.5-coder:7b`.
3. **Sandbox:** Docker must be running with the three images from the Quickstart.

Optional settings in `backend/.env` (defaults shown):

```env
TESTGEN_BASE_URL=http://localhost:11434
TESTGEN_MODEL=qwen2.5-coder:14b
TESTGEN_TIMEOUT_SEC=300
TESTGEN_SEED=42
```

When the backend runs in Docker Compose, use `TESTGEN_BASE_URL=http://host.docker.internal:11434`.

### How it works

`Details -> Source code -> Generate -> Review`. A background thread runs one job at a time:

1. The teacher's code must reproduce every sample, or the job stops and shows the difference.
2. The model writes a constraint checker, about 8 edge inputs and a seeded input generator.
   An unchanged question reuses the checker from its last clean run.
3. Inputs that are invalid, duplicated or over 100 KB are removed.
4. The teacher's code runs twice on each input. That output is the expected output; the model
   never supplies one. Inputs that crash the code or give unstable output are left out.
5. Up to 30 tests are kept across minimum, maximum, special and random. Fewer than 20, or a
   missing category, flags the job for the teacher.
6. The constraint checker must also reject samples changed to break the limits. A script that
   fails its checks goes back to the model with the error, at most twice.

### Speed

Most of the time is the model writing, so the GPU decides it. On a 4 GB RTX 2050, `qwen2.5-coder:7b`
takes about 1 to 2.5 minutes per question. `qwen2.5-coder:3b` is faster but is not recommended: in
our trials it could not write a working constraint checker for most questions. The model stays
loaded for 30 minutes after each job, and the teacher's code runs in 4 containers at once.

### Samples, weights and scores

On the **Test Cases** page, each test case has a **Sample test case** checkbox (students see its input
and output) and a **Weight** (whole number, 0 to 100, default 1).

`marks for a test = its weight / sum of all approved tests' weights x the question's points`

For example, weights 1, 3 and 1 on a 20-point question give 4, 12 and 4 marks. Equal weights give equal
marks, and weight 0 means the test is not counted.

- Saving a submission runs it on every approved test in the sandbox and adds up the marks of the
  tests that pass. Students see their score and which tests passed, never hidden inputs or outputs.
- Existing scores do not change when weights or tests change. Click **Score Again** to update them;
  this also scores submissions made before this feature existed.
- A question without approved tests is not scored.

### Questions with several correct answers

An input such as `4 / 1 1 1 1 / 2` has many correct pairs. There are two ways to be fair to students:

- **Allow one answer only.** Write "Exactly one valid pair exists." (or "At most one ...") in the
  constraints. The model then also writes a script that counts the correct answers of each input, and
  inputs with a wrong count are left out. Read that script under **Scripts written by the AI**.
- **Accept any correct answer.** On the **Test Cases** page, tick **This question can have more than
  one correct answer** and write `check(input_text, expected, actual)` in Python. It runs in the
  sandbox, only for outputs that differ from the expected one. It must accept the expected output of
  every test case before it is saved. Click **Score Again** to apply it to existing submissions.

Rules worth knowing:

- Generated tests are drafts until approved, one by one or with **Approve All**. Approved tests from an
  earlier generation keep counting until no draft is left. **Delete All Generated** never removes test
  cases entered by hand. A question can be started without generated tests.
- **Start** shows a question to students and accepts submissions (its week must also be published).
  **Pause** hides it and rejects submissions. Existing submissions and drafts are kept, so it can be
  started again at any time.
- Editing a question that is started, has submissions, or is in another week creates a new
  version for the current week only. Changing its formats, constraints, samples or solution marks
  generated tests as outdated.
- Teachers can search their own questions and those in labs shared with them.
- Run a single backend process: jobs live in that process, and a restart marks active ones failed.

### Tests

```powershell
cd backend
# Fast: fake model and sandbox
pytest tests/test_test_generation.py
# Needs Docker (the migration test downloads postgres:16-alpine)
pytest tests/test_test_generation_sandbox.py tests/test_question_bank_migration.py
# Needs Docker and Ollama, takes several minutes
$env:TESTGEN_LIVE = "1"; pytest -s tests/test_test_generation_ollama.py
```

---

## Authentication & Admin API

### `GET /health/db`
Verifies connectivity to PostgreSQL (`coding_lab_db`) and `public.users`.

### `POST /api/auth/login`
```json
{
  "email": "admin@college.edu",
  "password": "your-password"
}
```
Returns `access_token`, `token_type`, and `user` (`id`, `name`, `email`, `role`).

### `GET /api/auth/me`
Requires `Authorization: Bearer <access_token>`. Returns the authenticated user's `id`, `name`, `email`, and `role`.

### `POST /api/auth/register`
Registers a student account (server enforces `role = "student"`):
```json
{
  "name": "Ananya Sharma",
  "email": "ananya@college.edu",
  "password": "StrongPassword123"
}
```

### `POST /api/admin/teachers`
Requires an `admin` bearer token (`Authorization: Bearer <admin_token>`). Creates a teacher account (server enforces `role = "teacher"`):
```json
{
  "name": "Prof. Rajesh Kumar",
  "email": "rajesh@college.edu",
  "password": "InitialPassword123"
}
```

### Admin pages

All of these need an `admin` token and work on the existing tables; there is no migration for them.

| Endpoint | Used by |
|---|---|
| `GET /api/admin/dashboard?utc_offset=330` | Dashboard, Evaluation. Counts per day use the given time zone (minutes ahead of UTC) |
| `GET /api/admin/users?q=&role=&status=&offset=` | Accounts, 50 at a time |
| `GET /api/admin/users/{id}` | Account details |
| `PATCH /api/admin/users/{id}/role` | Student to teacher or back, only while the account has no labs, code or CATs |
| `POST /api/admin/users/{id}/reset-password` | Temporary password |
| `GET /api/admin/labs`, `GET /api/admin/labs/{id}` | Labs, with teachers and enrolled students |
| `GET /api/admin/weeks?kind=lab\|cat&lab_id=` | Assignments, CATs, lab page |
| `GET /api/admin/submissions?scoring=&language=&q=&offset=` | Evaluation, 50 at a time |
| `GET /api/admin/materials`, `GET /api/admin/materials/{id}/access` | Study Materials |

- A lab is **active** when a student joined or submitted code in the last 30 days.
- Test cases, student code and personal details (phone, address, date of birth, blood group) are not sent to
  the admin pages.

### Teacher and student overview pages

These lists cover all labs of the person who is signed in: the labs a teacher owns or shares, or the labs a
student joined. They use the existing tables; there is no migration for them.

| Endpoint | Used by |
|---|---|
| `GET /api/teacher/dashboard` | Teacher dashboard |
| `GET /api/teacher/weeks` | Teacher dashboard, Assignments, CATs |
| `GET /api/teacher/students` | Students: completed work and marks, one row per student and lab |
| `GET /api/teacher/labs/{lab_id}/students/{student_id}` | One student: every assignment and CAT |
| `GET /api/teacher/submissions?scoring=&language=&q=&lab_id=&student_id=&offset=` | Submissions, 50 at a time |
| `GET /api/teacher/materials?lab_id=` | Study Materials |
| `GET /api/student/assignments`, `GET /api/student/cats` | Student dashboard, Assignments, CATs, My Progress |
| `GET /api/student/submissions?lab_id=&offset=` | Student dashboard, My Progress, 50 at a time |
| `GET /api/student/materials?lab_id=` | Study Materials |

- An assignment is **completed** when the student submitted every question that counts. A question counts while
  students can see it, and also later when somebody submitted it, so closing a week keeps the teacher's numbers.
- Students only get published weeks and questions. The mark of a CAT is sent after the teacher releases it, and
  the code of a CAT is left out of the submission history because its score would tell which hidden tests pass.

---

## API Documentation

### `POST /api/v1/execute`
Submits code for containerized execution. Requires a bearer token.

**Request Body:**
```json
{
  "language": "python",
  "code": "n = int(input())\nprint(n * n)",
  "stdin": "5"
}
```

**Response (Success):**
```json
{
  "success": true,
  "language": "python",
  "stdout": "25\n",
  "stderr": "",
  "exit_code": 0,
  "execution_time_ms": 35,
  "status": "COMPLETED",
  "execution_id": "exec_8f92a1c4"
}
```

**Status Enum Values:**
`COMPLETED`, `COMPILATION_ERROR`, `RUNTIME_ERROR`, `TIME_LIMIT_EXCEEDED`, `MEMORY_LIMIT_EXCEEDED`, `OUTPUT_LIMIT_EXCEEDED`, `SYSTEM_ERROR`.

---

## Running the Automated Test Suite

Run all 29 unit, integration, limit, and security tests:
```bash
cd backend
.\.venv\Scripts\pytest
```

---

## Documentation Links

* [Architecture Overview](docs/architecture.md)
* [Execution Flow Trace](docs/execution-flow.md)
* [Security & Threat Model Audit](docs/security.md)
* [Troubleshooting & Diagnostics](docs/troubleshooting.md)
