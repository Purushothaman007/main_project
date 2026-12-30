import React, { useCallback, useEffect, useState } from 'react';
import {
  addBonusMarksApi,
  changeTestSettingsApi,
  extractApiError,
  getGenerationStateApi,
  getSubmissionDetailApi,
  getTeacherWeekSubmissionsApi,
  getWeekScoresApi,
  getWeekStatisticsApi,
  regradeSubmissionsApi,
  setStudentScoreApi,
  weekQuestionPath,
} from '../api/client';
import { QuestionScore, ScoreQuestion, StudentScores } from '../types/scores';
import { GenerationState, QuestionTest, TeacherWeekDetail } from '../types/weeklyLab';
import { recall, remember } from '../utils/cache';
import { downloadCsv, formatDateTime, formatWeekNum, matchesSearch } from '../utils/format';
import { Modal } from './Modal';
import { BackLink } from './PageHeader';
import { formatMarks, isBeingGraded, ScoreDetails, ScoreText } from './SubmissionScore';

export const POLL_MS = 3000;

/**
 * Loads data when `load` changes. `reload` keeps the old data on screen meanwhile.
 * With a `cacheKey`, data from an earlier visit is shown while it loads again.
 */
export function useLoaded<T>(load: () => Promise<T>, failure: string, cacheKey?: string) {
  const [data, setData] = useState<T | null>(() => (cacheKey ? recall<T>(cacheKey) : null));
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    load()
      .then((result) => {
        if (cancelled) return;
        setData(cacheKey ? remember(cacheKey, result) : result);
        setError(null);
      })
      .catch((err) => {
        if (!cancelled) setError(extractApiError(err, failure));
      });
    return () => {
      cancelled = true;
    };
  }, [load, failure, version, cacheKey]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  return { data, error, reload, setData };
}

export const ErrorAlert: React.FC<{ message: string | null }> = ({ message }) =>
  message ? (
    <div className="alert alert-error" role="alert">
      {message}
    </div>
  ) : null;

export const SearchField: React.FC<{
  value: string;
  onChange: (value: string) => void;
  label?: string;
  placeholder?: string;
}> = ({ value, onChange, label = 'Search students', placeholder = 'Roll no, name or email' }) => (
  <div className="filter-field filter-field-search">
    <label htmlFor="student-search">{label}</label>
    <input
      id="student-search"
      type="search"
      maxLength={100}
      value={value}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
    />
  </div>
);

const isChanged = (score: QuestionScore): boolean =>
  score.override_score !== null || score.bonus !== 0;

/** Sets a student's mark for one question, or goes back to the best submission. */
const ScoreForm: React.FC<{
  labId: number;
  weekId: number;
  studentId: number;
  points: number;
  score: QuestionScore;
  onSaved: (score: QuestionScore) => void;
}> = ({ labId, weekId, studentId, points, score, onSaved }) => {
  const [mark, setMark] = useState(score.final_score === null ? '' : String(score.final_score));
  const [reason, setReason] = useState(score.reason ?? '');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (value: number | null) => {
    setError(null);
    setIsSaving(true);
    try {
      const saved = await setStudentScoreApi(labId, weekId, score.question_id, studentId, {
        score: value,
        reason: value === null ? null : reason.trim() || null,
      });
      setMark(saved.final_score === null ? '' : String(saved.final_score));
      setReason(saved.reason ?? '');
      onSaved(saved);
    } catch (err) {
      setError(extractApiError(err, 'Could not save the mark.'));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <form
      className="form-stack"
      onSubmit={(e) => {
        e.preventDefault();
        void save(Number(mark));
      }}
    >
      <ErrorAlert message={error} />
      <p className="muted-text">
        Best submission: {score.best_score === null ? 'none' : formatMarks(score.best_score)}
        {score.bonus !== 0 &&
          ` · Added marks: ${score.bonus > 0 ? '+' : ''}${formatMarks(score.bonus)}`}
        {score.override_score !== null && ' · Mark set by a teacher'}
      </p>
      <div className="field">
        <label htmlFor="edit-mark">Mark (out of {points})</label>
        <input
          id="edit-mark"
          type="number"
          required
          min={0}
          max={points}
          step="0.01"
          value={mark}
          disabled={isSaving}
          onChange={(e) => setMark(e.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor="edit-reason">Reason (optional)</label>
        <input
          id="edit-reason"
          type="text"
          maxLength={300}
          value={reason}
          disabled={isSaving}
          onChange={(e) => setReason(e.target.value)}
        />
      </div>
      <div className="form-actions">
        <button type="submit" className="btn btn-primary" disabled={isSaving}>
          {isSaving ? 'Saving...' : 'Save Mark'}
        </button>
        {isChanged(score) && (
          <button
            type="button"
            className="btn btn-secondary"
            disabled={isSaving}
            onClick={() => void save(null)}
          >
            Use Best Submission
          </button>
        )}
      </div>
    </form>
  );
};

const QuestionSelect: React.FC<{
  id: string;
  questions: ScoreQuestion[];
  value: number;
  disabled: boolean;
  onChange: (id: number) => void;
}> = ({ id, questions, value, disabled, onChange }) => (
  <div className="field">
    <label htmlFor={id}>Question</label>
    <select
      id={id}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(Number(e.target.value))}
    >
      {questions.map((q) => (
        <option key={q.id} value={q.id}>
          {formatWeekNum(q.sequence_number)} · {q.title} ({q.points} marks)
        </option>
      ))}
    </select>
  </div>
);

interface MarksDialogProps {
  labId: number;
  weekId: number;
  questions: ScoreQuestion[];
  onClose: () => void;
  onDone: (message: string) => void;
}

const AddMarksDialog: React.FC<MarksDialogProps> = ({
  labId,
  weekId,
  questions,
  onClose,
  onDone,
}) => {
  const [questionId, setQuestionId] = useState(questions[0].id);
  const [marks, setMarks] = useState('');
  const [audience, setAudience] = useState<'submitted' | 'all'>('submitted');
  const [reason, setReason] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setIsSaving(true);
    try {
      const { student_count } = await addBonusMarksApi(labId, weekId, {
        question_id: questionId,
        marks: Number(marks),
        audience,
        reason: reason.trim() || null,
      });
      onDone(
        `Marks changed for ${student_count} ${student_count === 1 ? 'student' : 'students'}.`
      );
    } catch (err) {
      setError(extractApiError(err, 'Could not add the marks.'));
      setIsSaving(false);
    }
  };

  return (
    <Modal title="Add Marks to Everyone" onClose={onClose}>
      <form className="form-stack" onSubmit={handleSubmit}>
        <ErrorAlert message={error} />
        <QuestionSelect
          id="bonus-question"
          questions={questions}
          value={questionId}
          disabled={isSaving}
          onChange={setQuestionId}
        />
        <div className="field">
          <label htmlFor="bonus-marks">Marks to add</label>
          <input
            id="bonus-marks"
            type="number"
            required
            step="0.01"
            min={-1000}
            max={1000}
            value={marks}
            disabled={isSaving}
            onChange={(e) => setMarks(e.target.value)}
          />
          <span className="muted-text">
            A mark never goes above the question&apos;s maximum. Use a negative number to take
            marks back.
          </span>
        </div>
        <div className="field">
          <label htmlFor="bonus-audience">Give to</label>
          <select
            id="bonus-audience"
            value={audience}
            disabled={isSaving}
            onChange={(e) => setAudience(e.target.value as 'submitted' | 'all')}
          >
            <option value="submitted">Students who submitted this question</option>
            <option value="all">All students in the lab</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="bonus-reason">Reason (optional)</label>
          <input
            id="bonus-reason"
            type="text"
            maxLength={300}
            value={reason}
            disabled={isSaving}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
        <div>
          <button type="submit" className="btn btn-primary" disabled={isSaving}>
            {isSaving ? 'Saving...' : 'Add Marks'}
          </button>
        </div>
      </form>
    </Modal>
  );
};

/** Gives everyone who submitted the marks of a test case that turned out to be wrong. */
const WrongTestDialog: React.FC<MarksDialogProps> = ({
  labId,
  weekId,
  questions,
  onClose,
  onDone,
}) => {
  const [questionId, setQuestionId] = useState(questions[0].id);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const load = useCallback(
    async (): Promise<{ questionId: number; state: GenerationState }> => ({
      questionId,
      state: await getGenerationStateApi(weekQuestionPath(labId, weekId, questionId)),
    }),
    [labId, weekId, questionId]
  );
  const { data, error } = useLoaded(load, 'Unable to load the test cases.');
  // While another question loads, do not offer the tests of the previous one.
  const state = data?.questionId === questionId ? data.state : null;
  const tests = state?.test_cases.filter((t) => t.status === 'approved') ?? [];
  const totalWeight = tests.reduce((sum, t) => sum + t.weight, 0);
  const points = state?.points ?? 0;

  const handleAward = async (test: QuestionTest) => {
    setSaveError(null);
    setBusyId(test.id);
    try {
      const path = weekQuestionPath(labId, weekId, questionId);
      await changeTestSettingsApi(path, [
        { id: test.id, award_to_all: !test.award_to_all },
      ]);
      await regradeSubmissionsApi(path);
      onDone(
        test.award_to_all
          ? 'The test case counts normally again. Submissions are being scored again.'
          : 'Everyone who submitted gets the marks of this test case. Submissions are being scored again.'
      );
    } catch (err) {
      setSaveError(extractApiError(err, 'Could not change the test case.'));
      setBusyId(null);
    }
  };

  return (
    <Modal title="Wrong Test Case" onClose={onClose}>
      <div className="form-stack">
        <p className="muted-text">
          Choose the test case that is wrong. Everyone who submitted gets its marks, and all
          submissions are scored again.
        </p>
        <ErrorAlert message={saveError ?? error} />
        <QuestionSelect
          id="wrong-question"
          questions={questions}
          value={questionId}
          disabled={busyId !== null}
          onChange={setQuestionId}
        />
        {!state ? (
          !error && <p className="loading-text">Loading test cases...</p>
        ) : tests.length === 0 ? (
          <p className="muted-text">This question has no approved test cases.</p>
        ) : (
          <div className="table-wrap modal-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Test</th>
                  <th>Input</th>
                  <th>Expected output</th>
                  <th>Marks</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {tests.map((test, index) => (
                  <tr key={test.id}>
                    <td>
                      {index + 1} {test.is_sample ? '(sample)' : ''}
                    </td>
                    <td>
                      <pre className="test-preview">{test.input_data}</pre>
                    </td>
                    <td>
                      <pre className="test-preview">{test.expected_output}</pre>
                    </td>
                    <td>
                      {totalWeight > 0
                        ? formatMarks((points * test.weight) / totalWeight)
                        : 0}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={busyId !== null}
                        onClick={() => void handleAward(test)}
                      >
                        {busyId === test.id
                          ? 'Saving...'
                          : test.award_to_all
                            ? 'Undo'
                            : 'Give Marks to All'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Modal>
  );
};

interface WeekMarksProps {
  labId: number;
  week: TeacherWeekDetail;
  onNavigate: (path: string) => void;
}

export const WeekScoresTab: React.FC<WeekMarksProps> = ({ labId, week, onNavigate }) => {
  const weekId = week.id;
  const load = useCallback(() => getWeekScoresApi(labId, weekId), [labId, weekId]);
  const { data, error, reload, setData } = useLoaded(load, 'Unable to load the scores.');
  const [search, setSearch] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [dialog, setDialog] = useState<'bonus' | 'wrong-test' | null>(null);
  const [editing, setEditing] = useState<{
    student: StudentScores;
    question: ScoreQuestion;
    score: QuestionScore;
  } | null>(null);
  const pendingCount = data?.pending_count ?? 0;

  useEffect(() => {
    if (pendingCount === 0) return;
    // `data` restarts the timer after every answer, so slow requests never pile up.
    const timer = window.setTimeout(reload, POLL_MS);
    return () => window.clearTimeout(timer);
  }, [pendingCount, data, reload]);

  if (!data) {
    return error ? <ErrorAlert message={error} /> : <p className="loading-text">Loading scores...</p>;
  }
  if (data.questions.length === 0) {
    return (
      <div className="status-box">
        <p className="status-box-title">No questions yet</p>
        <p className="status-box-text">Add questions to see scores here.</p>
      </div>
    );
  }

  const scoreOf = (student: StudentScores, questionId: number): QuestionScore =>
    student.scores.find((s) => s.question_id === questionId) ?? {
      question_id: questionId,
      submission_id: null,
      submission_count: 0,
      best_score: null,
      override_score: null,
      bonus: 0,
      reason: null,
      final_score: null,
    };
  const students = data.students.filter((s) => matchesSearch(search, [s.roll_no, s.name, s.email]));

  const handleSaved = (studentId: number, saved: QuestionScore) => {
    setEditing(null);
    setNotice('Mark saved.');
    setData((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        students: prev.students.map((student) => {
          if (student.student_id !== studentId) return student;
          const scores = [
            ...student.scores.filter((s) => s.question_id !== saved.question_id),
            saved,
          ];
          const total = scores.reduce((sum, s) => sum + (s.final_score ?? 0), 0);
          return { ...student, scores, total: Math.round(total * 100) / 100 };
        }),
      };
    });
  };

  const handleDone = (message: string) => {
    setDialog(null);
    setNotice(message);
    reload();
  };

  const handleDownload = () =>
    downloadCsv(`week-${formatWeekNum(week.week_number)}-scores.csv`, [
      [
        'Roll No',
        'Name',
        'Email',
        'Department',
        ...data.questions.map((q) => `${q.title} (${q.points})`),
        `Total (${data.max_total})`,
      ],
      ...students.map((s) => [
        s.roll_no,
        s.name,
        s.email,
        s.department,
        ...data.questions.map((q) => scoreOf(s, q.id).final_score),
        s.total,
      ]),
    ]);

  return (
    <>
      <ErrorAlert message={error} />
      {notice && (
        <div className="alert alert-success" role="status">
          {notice}
        </div>
      )}
      <div className="filter-bar">
        <SearchField value={search} onChange={setSearch} />
        <div className="filter-actions">
          <button type="button" className="btn btn-secondary" onClick={() => setDialog('bonus')}>
            Add Marks to Everyone
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setDialog('wrong-test')}
          >
            Wrong Test Case
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={students.length === 0}
            onClick={handleDownload}
          >
            Download CSV
          </button>
        </div>
      </div>

      <p className="table-note" role="status">
        Each mark is the student&apos;s best submission.
        {pendingCount > 0 &&
          ` Scoring ${pendingCount} ${pendingCount === 1 ? 'submission' : 'submissions'}, marks may still change.`}
      </p>

      {students.length === 0 ? (
        <div className="status-box">
          <p className="status-box-text">
            {data.students.length === 0
              ? 'No students have joined this lab yet.'
              : 'No students match your search.'}
          </p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Roll No</th>
                <th>Name</th>
                <th>Email</th>
                {data.questions.map((q) => (
                  <th key={q.id}>
                    {q.title} ({q.points})
                  </th>
                ))}
                <th>Total ({data.max_total})</th>
              </tr>
            </thead>
            <tbody>
              {students.map((student) => (
                <tr key={student.student_id}>
                  <td>{student.roll_no ?? '—'}</td>
                  <td>{student.name}</td>
                  <td>{student.email}</td>
                  {data.questions.map((question) => {
                    const score = scoreOf(student, question.id);
                    const about = `${student.name}, ${question.title}`;
                    return (
                      <td key={question.id}>
                        <div className="score-cell">
                          <strong title={score.reason ?? undefined}>
                            {score.final_score === null ? '—' : formatMarks(score.final_score)}
                          </strong>
                          {isChanged(score) && <span className="muted-text">edited</span>}
                          <button
                            type="button"
                            className="link-button"
                            aria-label={`Edit mark: ${about}`}
                            onClick={() => setEditing({ student, question, score })}
                          >
                            Edit
                          </button>
                          {score.submission_id !== null && (
                            <button
                              type="button"
                              className="link-button"
                              aria-label={`View code: ${about}`}
                              onClick={() =>
                                onNavigate(
                                  `/teacher/labs/${labId}/weeks/${weekId}/submissions/${score.submission_id}`
                                )
                              }
                            >
                              View Code
                            </button>
                          )}
                        </div>
                      </td>
                    );
                  })}
                  <td>
                    <strong>{formatMarks(student.total)}</strong>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editing && (
        <Modal title="Edit Mark" onClose={() => setEditing(null)}>
          <p className="modal-subject">
            {editing.student.name} &middot; {editing.question.title}
          </p>
          <ScoreForm
            labId={labId}
            weekId={weekId}
            studentId={editing.student.student_id}
            points={editing.question.points}
            score={editing.score}
            onSaved={(saved) => handleSaved(editing.student.student_id, saved)}
          />
        </Modal>
      )}
      {dialog === 'bonus' && (
        <AddMarksDialog
          labId={labId}
          weekId={weekId}
          questions={data.questions}
          onClose={() => setDialog(null)}
          onDone={handleDone}
        />
      )}
      {dialog === 'wrong-test' && (
        <WrongTestDialog
          labId={labId}
          weekId={weekId}
          questions={data.questions}
          onClose={() => setDialog(null)}
          onDone={handleDone}
        />
      )}
    </>
  );
};

export const WeekSubmissionsTab: React.FC<WeekMarksProps> = ({ labId, week, onNavigate }) => {
  const weekId = week.id;
  const [questionId, setQuestionId] = useState('');
  const [search, setSearch] = useState('');
  const load = useCallback(() => getTeacherWeekSubmissionsApi(labId, weekId), [labId, weekId]);
  const { data, error, reload } = useLoaded(load, 'Unable to load student submissions.');
  const isGrading = data?.some(isBeingGraded) ?? false;

  useEffect(() => {
    if (!isGrading) return;
    const timer = window.setTimeout(reload, POLL_MS);
    return () => window.clearTimeout(timer);
  }, [isGrading, data, reload]);

  if (!data) {
    return error ? (
      <ErrorAlert message={error} />
    ) : (
      <p className="loading-text">Loading submissions...</p>
    );
  }

  const submissions = data.filter(
    (s) =>
      (!questionId || s.question_id === Number(questionId)) &&
      matchesSearch(search, [s.roll_no, s.student_name, s.student_email])
  );

  return (
    <>
      <ErrorAlert message={error} />
      <div className="filter-bar">
        <SearchField value={search} onChange={setSearch} />
        <div className="filter-field">
          <label htmlFor="submission-question">Question</label>
          <select
            id="submission-question"
            value={questionId}
            onChange={(e) => setQuestionId(e.target.value)}
          >
            <option value="">All questions</option>
            {week.questions.map((q) => (
              <option key={q.id} value={q.id}>
                {formatWeekNum(q.sequence_number)} · {q.title}
              </option>
            ))}
          </select>
        </div>
      </div>

      {submissions.length === 0 ? (
        <div className="status-box">
          <p className="status-box-title">No submissions found</p>
          <p className="status-box-text">
            {data.length === 0
              ? 'Student submissions will appear here.'
              : 'No submissions match your search.'}
          </p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Roll No</th>
                <th>Name</th>
                <th>Email</th>
                <th>Question</th>
                <th>Language</th>
                <th>Submitted</th>
                <th>Score</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {submissions.map((sub) => (
                <tr key={sub.id}>
                  <td>{sub.roll_no ?? '—'}</td>
                  <td>{sub.student_name}</td>
                  <td>{sub.student_email}</td>
                  <td>{sub.question_title}</td>
                  <td>{sub.language}</td>
                  <td>{formatDateTime(sub.submitted_at)}</td>
                  <td>
                    <ScoreText submission={sub} />
                  </td>
                  <td>
                    <button
                      type="button"
                      className="link-button"
                      aria-label={`Open submission of ${sub.student_name} for ${sub.question_title}`}
                      onClick={() =>
                        onNavigate(
                          `/teacher/labs/${labId}/weeks/${weekId}/submissions/${sub.id}`
                        )
                      }
                    >
                      Open
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
};

export const SubmissionPage: React.FC<{
  labId: number;
  weekId: number;
  submissionId: number;
  onNavigate: (path: string) => void;
}> = ({ labId, weekId, submissionId, onNavigate }) => {
  const load = useCallback(
    () => getSubmissionDetailApi(labId, weekId, submissionId),
    [labId, weekId, submissionId]
  );
  const { data, error, setData } = useLoaded(load, 'Unable to load this submission.');
  const [notice, setNotice] = useState<string | null>(null);
  const submissionsPath = `/teacher/labs/${labId}/weeks/${weekId}/submissions`;

  const best = data?.question_score;
  const hasOtherBest = best && best.submission_id !== null && best.submission_id !== submissionId;

  return (
    <>
      <BackLink onClick={() => onNavigate(submissionsPath)}>All submissions</BackLink>
      {!data ? (
        error ? (
          <ErrorAlert message={error} />
        ) : (
          <p className="loading-text">Loading submission...</p>
        )
      ) : (
        <div className="submission-page">
          <div className="section-stack">
            <div className="field">
              <h2 className="subsection-title">
                {data.question_title} &middot; {data.language}
              </h2>
              <pre className="code-block">{data.source_code}</pre>
            </div>
            {data.execution_result && (
              <details>
                <summary>Result when the student ran it</summary>
                <pre className="code-block">{JSON.stringify(data.execution_result, null, 2)}</pre>
              </details>
            )}
          </div>

          <aside className="section-stack">
            <dl className="detail-list">
              <dt>Roll No</dt>
              <dd>{data.roll_no ?? '—'}</dd>
              <dt>Name</dt>
              <dd>{data.student_name}</dd>
              <dt>Email</dt>
              <dd>{data.student_email}</dd>
              <dt>Department</dt>
              <dd>{data.department ?? '—'}</dd>
              <dt>Submitted</dt>
              <dd>{formatDateTime(data.submitted_at)}</dd>
              <dt>Score</dt>
              <dd>
                <ScoreText submission={data} />
              </dd>
            </dl>
            <ScoreDetails submission={data} />

            <div className="subsection">
              <h2 className="subsection-title">Final mark for this question</h2>
              {hasOtherBest && (
                <p className="muted-text">
                  The student has a better submission.{' '}
                  <button
                    type="button"
                    className="link-button"
                    onClick={() => onNavigate(`${submissionsPath}/${best.submission_id}`)}
                  >
                    Open it
                  </button>
                </p>
              )}
              {notice && (
                <div className="alert alert-success" role="status">
                  {notice}
                </div>
              )}
              <ScoreForm
                labId={labId}
                weekId={weekId}
                studentId={data.student_id}
                points={data.question_points}
                score={data.question_score}
                onSaved={(question_score) => {
                  setNotice('Mark saved.');
                  setData((prev) => prev && { ...prev, question_score });
                }}
              />
            </div>
          </aside>
        </div>
      )}
    </>
  );
};

const StatTile: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="stat-box">
    <span className="stat-label">{label}</span>
    <span className="stat-value">{value}</span>
  </div>
);

export const WeekStatisticsTab: React.FC<{ labId: number; weekId: number }> = ({
  labId,
  weekId,
}) => {
  const load = useCallback(() => getWeekStatisticsApi(labId, weekId), [labId, weekId]);
  const { data, error } = useLoaded(load, 'Unable to load the statistics.');

  if (!data) {
    return error ? (
      <ErrorAlert message={error} />
    ) : (
      <p className="loading-text">Loading statistics...</p>
    );
  }

  const mark = (value: number | null) =>
    value === null ? '—' : `${formatMarks(value)} / ${data.max_total}`;
  const largest = Math.max(1, ...data.distribution.map((b) => b.student_count));
  const counted = data.distribution.reduce((sum, b) => sum + b.student_count, 0);

  return (
    <div className="section-stack">
      <div className="stats-grid stats-grid-wide">
        <StatTile
          label="Students who submitted"
          value={`${data.submitted_count} / ${data.student_count}`}
        />
        <StatTile
          label="Submitted every question"
          value={`${data.completed_count} / ${data.student_count}`}
        />
        <StatTile label="Total submissions" value={String(data.submission_count)} />
        <StatTile label="Average total" value={mark(data.average_total)} />
        <StatTile label="Highest total" value={mark(data.highest_total)} />
        <StatTile label="Lowest total" value={mark(data.lowest_total)} />
      </div>

      <div className="subsection">
        <h2 className="subsection-title">Students by total mark</h2>
        {counted === 0 ? (
          <p className="muted-text">There are no marks yet.</p>
        ) : (
          <ul className="bar-list">
            {data.distribution.map((bucket) => (
              <li
                key={bucket.label}
                title={`${bucket.label}: ${bucket.student_count} of ${counted} students`}
              >
                <span className="bar-label">{bucket.label}</span>
                <span className="bar-track">
                  <span
                    className="bar-fill"
                    style={{ width: `${(bucket.student_count / largest) * 100}%` }}
                  />
                </span>
                <span className="bar-value">{bucket.student_count}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="subsection">
        <h2 className="subsection-title">Questions</h2>
        {data.questions.length === 0 ? (
          <p className="muted-text">There are no questions yet.</p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Question</th>
                  <th>Submitted</th>
                  <th>Full marks</th>
                  <th>Average mark</th>
                </tr>
              </thead>
              <tbody>
                {data.questions.map((q) => (
                  <tr key={q.question_id}>
                    <td>{q.title}</td>
                    <td>
                      {q.submitted_count} / {data.student_count}
                    </td>
                    <td>{q.full_marks_count}</td>
                    <td>
                      {q.average_score === null
                        ? '—'
                        : `${formatMarks(q.average_score)} / ${q.points}`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
