import React, { useCallback, useEffect, useState } from 'react';
import {
  attachQuestionsApi,
  createTeacherQuestionApi,
  createTeacherWeekApi,
  deleteTeacherQuestionApi,
  deleteTeacherWeekApi,
  extractApiError,
  getTeacherLabDetailApi,
  getTeacherLabWeeksApi,
  getTeacherQuestionDetailApi,
  getTeacherWeekDetailApi,
  getTeacherWeekSubmissionsApi,
  toggleTeacherQuestionPublishApi,
  updateTeacherQuestionApi,
  updateTeacherWeekApi,
} from '../api/client';
import { QuestionBankPicker } from './QuestionBankPicker';
import { QuestionSteps } from './TeacherTestGeneration';
import { ScoreDetails, ScoreText } from './SubmissionScore';
import { StudyMaterialsPanel } from './StudyMaterialsPanel';
import {
  QuestionBankItem,
  TeacherQuestionDetail,
  TeacherSubmissionItem,
  TeacherWeekDetail,
  TeacherWeekSummary,
  TestCaseInput,
} from '../types/weeklyLab';

const formatWeekNum = (num: number): string => String(num).padStart(2, '0');

const formatDateTime = (isoString: string): string => {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

// 1. Weeks list inside Teacher Lab Details (Assignments tab)
export const TeacherLabWeeksTab: React.FC<{
  labId: number;
  onNavigate: (path: string) => void;
}> = ({ labId, onNavigate }) => {
  const [weeks, setWeeks] = useState<TeacherWeekSummary[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadWeeks = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const data = await getTeacherLabWeeksApi(labId);
      setWeeks(data);
    } catch (err) {
      setError(extractApiError(err, 'Unable to load lab weeks.'));
    } finally {
      setIsLoading(false);
    }
  }, [labId]);

  useEffect(() => {
    loadWeeks();
  }, [loadWeeks]);

  return (
    <div>
      <div className="subsection-header-row">
        <h2 className="subsection-title">Weekly Coding Labs</h2>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => onNavigate(`/teacher/labs/${labId}/weeks/new`)}
        >
          + Create Week
        </button>
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}

      {isLoading ? (
        <p className="loading-text">Loading weeks...</p>
      ) : weeks.length === 0 ? (
        <div className="status-box empty-state-box">
          <p className="status-box-title">No weeks created yet</p>
          <p className="status-box-text">
            Create Week 01 to add lab instructions, coding questions, and test cases.
          </p>
          <div>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onNavigate(`/teacher/labs/${labId}/weeks/new`)}
            >
              Create First Week
            </button>
          </div>
        </div>
      ) : (
        <div className="lab-list">
          {weeks.map((week) => (
            <button
              key={week.id}
              type="button"
              className="lab-list-item"
              onClick={() => onNavigate(`/teacher/labs/${labId}/weeks/${week.id}`)}
            >
              <div className="lab-list-main">
                <span className="lab-list-title">
                  Week {formatWeekNum(week.week_number)} &middot; {week.title}
                </span>
                <span className="lab-list-desc">
                  {week.question_count}{' '}
                  {week.question_count === 1 ? 'question' : 'questions'}
                </span>
              </div>
              <div className="lab-list-meta">
                <span
                  className={`status-pill ${
                    week.is_published ? 'status-pill-published' : 'status-pill-draft'
                  }`}
                >
                  {week.is_published ? 'Published' : 'Draft'}
                </span>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

// 2. Teacher Week Details page
export const TeacherWeekDetailPage: React.FC<{
  labId: number;
  weekId: number;
  onNavigate: (path: string) => void;
}> = ({ labId, weekId, onNavigate }) => {
  const [week, setWeek] = useState<TeacherWeekDetail | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyQuestionId, setBusyQuestionId] = useState<number | null>(null);
  const [isDeletingWeek, setIsDeletingWeek] = useState(false);
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const [addedIds, setAddedIds] = useState<number[]>([]);
  const [addingId, setAddingId] = useState<number | null>(null);

  const loadWeek = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const data = await getTeacherWeekDetailApi(labId, weekId);
      setWeek(data);
    } catch (err) {
      setError(extractApiError(err, 'Unable to load week details.'));
    } finally {
      setIsLoading(false);
    }
  }, [labId, weekId]);

  useEffect(() => {
    loadWeek();
  }, [loadWeek]);

  const handleAddExisting = async (item: QuestionBankItem) => {
    setActionError(null);
    setAddingId(item.id);
    try {
      const added = await attachQuestionsApi(labId, weekId, [item.id]);
      setAddedIds((prev) => [...prev, item.id]);
      setWeek((prev) =>
        prev ? { ...prev, questions: [...prev.questions, ...added] } : prev
      );
    } catch (err) {
      setActionError(extractApiError(err, 'Could not add this question.'));
    } finally {
      setAddingId(null);
    }
  };

  const handleToggleStarted = async (questionId: number, nextStarted: boolean) => {
    setActionError(null);
    setBusyQuestionId(questionId);
    try {
      const updated = await toggleTeacherQuestionPublishApi(
        labId,
        weekId,
        questionId,
        nextStarted
      );
      setWeek((prev) =>
        prev
          ? {
              ...prev,
              questions: prev.questions.map((q) =>
                q.id === questionId ? updated : q
              ),
            }
          : prev
      );
    } catch (err) {
      setActionError(extractApiError(err, 'Could not update question status.'));
    } finally {
      setBusyQuestionId(null);
    }
  };

  const handleDeleteWeek = async () => {
    if (!week || !week.is_owner) return;
    if (
      !window.confirm(
        `Delete Week ${formatWeekNum(week.week_number)} (${week.title})? This will permanently remove its study materials and student submissions. The questions and their test cases stay available to reuse.`
      )
    ) {
      return;
    }
    setActionError(null);
    setIsDeletingWeek(true);
    try {
      await deleteTeacherWeekApi(labId, weekId);
      onNavigate(`/teacher/labs/${labId}`);
    } catch (err) {
      setActionError(extractApiError(err, 'Could not delete week.'));
      setIsDeletingWeek(false);
    }
  };

  const handleDeleteQuestion = async (questionId: number, title: string) => {
    if (
      !window.confirm(
        `Remove question "${title}"? This will also delete its submissions in this week. The question and its test cases stay available to reuse.`
      )
    ) {
      return;
    }
    setActionError(null);
    setBusyQuestionId(questionId);
    try {
      await deleteTeacherQuestionApi(labId, weekId, questionId);
      setWeek((prev) =>
        prev
          ? {
              ...prev,
              questions: prev.questions.filter((q) => q.id !== questionId),
            }
          : prev
      );
      setAddedIds([]);
    } catch (err) {
      setActionError(extractApiError(err, 'Could not remove question.'));
    } finally {
      setBusyQuestionId(null);
    }
  };

  return (
    <section className="portal-section">
      <div className="detail-top-bar">
        <button
          type="button"
          className="link-button"
          onClick={() => onNavigate(`/teacher/labs/${labId}`)}
        >
          &larr; Back to Lab
        </button>
      </div>

      {isLoading ? (
        <p className="loading-text">Loading week details...</p>
      ) : error ? (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      ) : week ? (
        <div className="section-stack">
          <div className="lab-detail-header">
            <div>
              <p className="eyebrow-text">{week.lab_name}</p>
              <h1>
                Week {formatWeekNum(week.week_number)} &middot; {week.title}
              </h1>
            </div>
            <span
              className={`status-pill ${
                week.is_published ? 'status-pill-published' : 'status-pill-draft'
              }`}
            >
              {week.is_published ? 'Published' : 'Draft'}
            </span>
          </div>

          <div className="form-actions" style={{ flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={isDeletingWeek}
              onClick={() => onNavigate(`/teacher/labs/${labId}/weeks/${weekId}/edit`)}
            >
              Edit Instructions
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={isDeletingWeek}
              onClick={() =>
                document
                  .getElementById(`study-materials-week-${weekId}`)
                  ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
              }
            >
              Study Materials
            </button>
            {week.is_owner && (
              <button
                type="button"
                className="btn btn-danger-outline"
                disabled={isDeletingWeek}
                onClick={handleDeleteWeek}
              >
                {isDeletingWeek ? 'Deleting Week...' : 'Delete Week'}
              </button>
            )}
          </div>

          {!week.is_owner && (
            <div className="shared-lab-note">
              You are a co-teacher on this shared lab. You can create and edit
              weeks and assignments, while only the parent teacher can delete
              them.
            </div>
          )}

          {week.instructions && (
            <div className="status-box">
              <p className="status-box-title">Instructions</p>
              <p className="status-box-text pre-wrap-text">{week.instructions}</p>
            </div>
          )}

          {actionError && (
            <div className="alert alert-error" role="alert">
              {actionError}
            </div>
          )}

          <div className="subsection">
            <div className="subsection-header-row">
              <h2 className="subsection-title">QUESTIONS</h2>
              <div className="question-row-actions">
                <button
                  type="button"
                  className="btn btn-secondary"
                  aria-expanded={isPickerOpen}
                  onClick={() => setIsPickerOpen((open) => !open)}
                >
                  {isPickerOpen ? 'Close Search' : 'Add Existing'}
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() =>
                    onNavigate(`/teacher/labs/${labId}/weeks/${weekId}/questions/new`)
                  }
                >
                  + Create New
                </button>
              </div>
            </div>

            {isPickerOpen && (
              <QuestionBankPicker
                addedIds={addedIds}
                busyId={addingId}
                onAdd={handleAddExisting}
              />
            )}

            {week.questions.length === 0 ? (
              <div className="status-box empty-state-box">
                <p className="status-box-title">No questions added yet</p>
                <p className="status-box-text">
                  Add coding questions and test cases for this week.
                </p>
              </div>
            ) : (
              <div className="lab-list">
                {week.questions.map((q) => {
                  const isBusy = busyQuestionId === q.id;
                  return (
                    <div key={q.id} className="question-row">
                      <div className="question-row-main">
                        <span className="question-seq">
                          {formatWeekNum(q.sequence_number)}
                        </span>
                        <div className="lab-list-main">
                          <span className="lab-list-title">{q.title}</span>
                          <span className="lab-list-desc">
                            {q.points} pts &middot;{' '}
                            {q.test_case_count}{' '}
                            {q.test_case_count === 1 ? 'test case' : 'test cases'}
                            {q.pending_test_count > 0 &&
                              ` · ${q.pending_test_count} to review`}
                          </span>
                          {q.is_published && !week.is_published && (
                            <span className="muted-text">
                              Students cannot see this until the week is published.
                            </span>
                          )}
                          {q.is_published && q.hidden_test_count === 0 && (
                            <span className="muted-text">
                              Started without approved hidden test cases.
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="question-row-actions">
                        <span
                          className={`status-pill ${
                            q.is_published ? 'status-pill-published' : 'status-pill-draft'
                          }`}
                        >
                          {q.is_published ? 'Started' : 'Paused'}
                        </span>
                        <button
                          type="button"
                          className={`btn btn-sm ${
                            q.is_published ? 'btn-secondary' : 'btn-primary'
                          }`}
                          title={
                            q.is_published
                              ? 'Hide this question and stop submissions'
                              : 'Show this question and accept submissions'
                          }
                          disabled={isBusy}
                          onClick={() => handleToggleStarted(q.id, !q.is_published)}
                        >
                          {q.is_published ? 'Pause' : 'Start'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={isBusy}
                          onClick={() =>
                            onNavigate(
                              `/teacher/labs/${labId}/weeks/${weekId}/questions/${q.id}/tests`
                            )
                          }
                        >
                          Test Cases
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={isBusy}
                          onClick={() =>
                            onNavigate(
                              `/teacher/labs/${labId}/weeks/${weekId}/questions/${q.id}/edit`
                            )
                          }
                        >
                          Edit
                        </button>
                        {week.is_owner && (
                          <button
                            type="button"
                            className="btn btn-danger-outline btn-sm"
                            disabled={isBusy}
                            onClick={() => handleDeleteQuestion(q.id, q.title)}
                          >
                            Remove
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <StudyMaterialsPanel
            id={`study-materials-week-${weekId}`}
            mode="teacher"
            labId={labId}
            weekId={weekId}
            canDelete={week.is_owner}
          />

          <div>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() =>
                onNavigate(`/teacher/labs/${labId}/weeks/${weekId}/submissions`)
              }
            >
              View Student Submissions
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
};

// 3. Create / Edit Week form
export const TeacherWeekFormPage: React.FC<{
  labId: number;
  weekId: number | null;
  onNavigate: (path: string) => void;
}> = ({ labId, weekId, onNavigate }) => {
  const isEdit = weekId !== null;
  const [labName, setLabName] = useState<string>('');
  const [weekNumber, setWeekNumber] = useState<number>(1);
  const [title, setTitle] = useState<string>('');
  const [instructions, setInstructions] = useState<string>('');
  const [selectedQuestions, setSelectedQuestions] = useState<QuestionBankItem[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setIsLoading(true);
      setError(null);
      try {
        if (isEdit && weekId !== null) {
          const data = await getTeacherWeekDetailApi(labId, weekId);
          if (!cancelled) {
            setLabName(data.lab_name);
            setWeekNumber(data.week_number);
            setTitle(data.title);
            setInstructions(data.instructions ?? '');
          }
        } else {
          const [lab, existingWeeks] = await Promise.all([
            getTeacherLabDetailApi(labId),
            getTeacherLabWeeksApi(labId),
          ]);
          if (!cancelled) {
            setLabName(lab.name);
            const maxWeek = existingWeeks.reduce(
              (max, w) => (w.week_number > max ? w.week_number : max),
              0
            );
            setWeekNumber(maxWeek + 1);
          }
        }
      } catch (err) {
        if (!cancelled) {
          setError(extractApiError(err, 'Unable to load week form.'));
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [labId, weekId, isEdit]);

  const handleSubmit = async (publish: boolean) => {
    setError(null);
    if (!Number.isInteger(weekNumber) || weekNumber < 1) {
      setError('Week number must be a positive integer.');
      return;
    }
    if (!title.trim()) {
      setError('Week title is required.');
      return;
    }

    setIsSaving(true);
    try {
      const payload = {
        week_number: weekNumber,
        title: title.trim(),
        instructions: instructions.trim() || null,
        is_published: publish,
      };
      if (isEdit && weekId !== null) {
        await updateTeacherWeekApi(labId, weekId, payload);
        onNavigate(`/teacher/labs/${labId}/weeks/${weekId}`);
      } else {
        const created = await createTeacherWeekApi(labId, {
          ...payload,
          question_ids: selectedQuestions.map((q) => q.id),
        });
        onNavigate(`/teacher/labs/${labId}/weeks/${created.id}`);
      }
    } catch (err) {
      setError(extractApiError(err, 'Could not save week.'));
    } finally {
      setIsSaving(false);
    }
  };

  const backPath =
    isEdit && weekId !== null
      ? `/teacher/labs/${labId}/weeks/${weekId}`
      : `/teacher/labs/${labId}`;

  return (
    <section className="portal-section">
      <div className="detail-top-bar">
        <button
          type="button"
          className="link-button"
          onClick={() => onNavigate(backPath)}
        >
          &larr; {isEdit ? 'Week Details' : 'Back to Lab'}
        </button>
      </div>

      <div className="section-header">
        {labName && <p className="eyebrow-text">{labName}</p>}
        <h1>{isEdit ? 'Edit Week' : 'Create Week'}</h1>
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}

      {isLoading ? (
        <p className="loading-text">Loading...</p>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSubmit(false);
          }}
          className="form-stack form-medium"
        >
          <div className="form-row-2">
            <div className="field">
              <label htmlFor="week-number">Week number</label>
              <input
                id="week-number"
                type="number"
                min={1}
                max={100}
                required
                value={weekNumber}
                onChange={(e) => setWeekNumber(Number(e.target.value))}
                disabled={isSaving}
              />
            </div>

            <div className="field">
              <label htmlFor="week-title">Week title</label>
              <input
                id="week-title"
                type="text"
                required
                maxLength={150}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Arrays"
                disabled={isSaving}
              />
            </div>
          </div>

          <div className="field">
            <label htmlFor="week-instructions">Instructions</label>
            <textarea
              id="week-instructions"
              rows={5}
              maxLength={10000}
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              placeholder="Lab session notes, objectives, or guidelines for students..."
              disabled={isSaving}
            />
          </div>

          {!isEdit && (
            <div className="subsection">
              <h2 className="subsection-title">QUESTIONS (OPTIONAL)</h2>
              {selectedQuestions.length > 0 && (
                <div className="lab-list">
                  {selectedQuestions.map((q, index) => (
                    <div key={q.id} className="question-row">
                      <div className="question-row-main">
                        <span className="question-seq">{formatWeekNum(index + 1)}</span>
                        <span className="lab-list-title">{q.title}</span>
                      </div>
                      <button
                        type="button"
                        className="btn btn-danger-outline btn-sm"
                        disabled={isSaving}
                        onClick={() =>
                          setSelectedQuestions((prev) => prev.filter((x) => x.id !== q.id))
                        }
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <QuestionBankPicker
                addedIds={selectedQuestions.map((q) => q.id)}
                disabled={isSaving}
                onAdd={(item) => setSelectedQuestions((prev) => [...prev, item])}
              />
              <p className="muted-text">
                Questions are added paused. To create a new question, save the week
                first.
              </p>
            </div>
          )}

          <div className="status-box">
            <p className="status-box-title">Study Materials</p>
            <p className="status-box-text">
              {isEdit
                ? 'Manage PDFs and image study materials from the Week Details page.'
                : 'Save or publish this week first, then upload PDFs or images from the Week Details page.'}
            </p>
          </div>

          <div className="form-actions-between">
            <button
              type="submit"
              className="btn btn-secondary"
              disabled={isSaving}
            >
              {isSaving ? 'Saving...' : 'Save Draft'}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={isSaving}
              onClick={() => handleSubmit(true)}
            >
              {isSaving ? 'Publishing...' : 'Publish Week'}
            </button>
          </div>
        </form>
      )}
    </section>
  );
};

// 4. Create / Edit Question form
export const TeacherQuestionFormPage: React.FC<{
  labId: number;
  weekId: number;
  questionId: number | null;
  onNavigate: (path: string) => void;
}> = ({ labId, weekId, questionId, onNavigate }) => {
  const isEdit = questionId !== null;
  const [weekLabel, setWeekLabel] = useState<string>('');
  const [title, setTitle] = useState('');
  const [problemStatement, setProblemStatement] = useState('');
  const [inputFormat, setInputFormat] = useState('');
  const [outputFormat, setOutputFormat] = useState('');
  const [constraintsText, setConstraintsText] = useState('');
  const [points, setPoints] = useState(20);
  const [sequenceNumber, setSequenceNumber] = useState(1);
  const [testCases, setTestCases] = useState<TestCaseInput[]>([
    { input_data: '', expected_output: '', is_sample: true, weight: 1 },
  ]);

  const [isLoading, setIsLoading] = useState(true);
  const [isPublished, setIsPublished] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setIsLoading(true);
      setError(null);
      try {
        const weekData = await getTeacherWeekDetailApi(labId, weekId);
        if (!cancelled) {
          setWeekLabel(
            `Week ${formatWeekNum(weekData.week_number)} · ${weekData.title}`
          );
        }
        if (isEdit && questionId !== null) {
          const q: TeacherQuestionDetail = await getTeacherQuestionDetailApi(
            labId,
            weekId,
            questionId
          );
          if (!cancelled) {
            setTitle(q.title);
            setProblemStatement(q.problem_statement);
            setInputFormat(q.input_format ?? '');
            setOutputFormat(q.output_format ?? '');
            setConstraintsText(q.constraints_text ?? '');
            setPoints(q.points);
            setSequenceNumber(q.sequence_number);
            setIsPublished(q.is_published);
            // Generated test cases are managed on the Test Cases page.
            const ownCases = q.test_cases.filter((tc) => tc.source === 'teacher');
            setTestCases(
              ownCases.length > 0
                ? ownCases.map((tc) => ({
                    input_data: tc.input_data,
                    expected_output: tc.expected_output,
                    is_sample: tc.is_sample,
                    sequence_number: tc.sequence_number,
                    weight: tc.weight,
                  }))
                : [{ input_data: '', expected_output: '', is_sample: true, weight: 1 }]
            );
          }
        } else if (!cancelled) {
          const maxSeq = weekData.questions.reduce(
            (max, q) => (q.sequence_number > max ? q.sequence_number : max),
            0
          );
          setSequenceNumber(maxSeq + 1);
        }
      } catch (err) {
        if (!cancelled) {
          setError(extractApiError(err, 'Unable to load question form.'));
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [labId, weekId, questionId, isEdit]);

  const addTestCase = () => {
    setTestCases((prev) => [
      ...prev,
      { input_data: '', expected_output: '', is_sample: false, weight: 1 },
    ]);
  };

  const removeTestCase = (index: number) => {
    setTestCases((prev) => prev.filter((_, idx) => idx !== index));
  };

  const updateTestCase = (
    index: number,
    patch: Partial<TestCaseInput>
  ) => {
    setTestCases((prev) =>
      prev.map((tc, idx) => (idx === index ? { ...tc, ...patch } : tc))
    );
  };

  const handleSubmit = async (publish: boolean, continueToTests = false) => {
    setError(null);
    if (!title.trim() || !problemStatement.trim()) {
      setError('Title and problem statement are required.');
      return;
    }
    for (let i = 0; i < testCases.length; i++) {
      if (!testCases[i].expected_output.trim()) {
        setError(`Test case ${i + 1} expected output is required.`);
        return;
      }
    }

    setIsSaving(true);
    try {
      const payload = {
        title: title.trim(),
        problem_statement: problemStatement.trim(),
        input_format: inputFormat.trim() || null,
        output_format: outputFormat.trim() || null,
        constraints_text: constraintsText.trim() || null,
        points: Number(points) || 0,
        sequence_number: Number(sequenceNumber) || 1,
        is_published: publish,
        test_cases: testCases.map((tc, idx) => ({
          input_data: tc.input_data,
          expected_output: tc.expected_output,
          is_sample: tc.is_sample,
          sequence_number: idx + 1,
          weight: tc.weight,
        })),
      };

      let savedId = questionId;
      if (isEdit && questionId !== null) {
        await updateTeacherQuestionApi(labId, weekId, questionId, payload);
      } else {
        savedId = (await createTeacherQuestionApi(labId, weekId, payload)).id;
      }
      onNavigate(
        continueToTests
          ? `/teacher/labs/${labId}/weeks/${weekId}/questions/${savedId}/tests`
          : `/teacher/labs/${labId}/weeks/${weekId}`
      );
    } catch (err) {
      setError(extractApiError(err, 'Could not save question.'));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <section className="portal-section">
      <div className="detail-top-bar">
        <button
          type="button"
          className="link-button"
          onClick={() => onNavigate(`/teacher/labs/${labId}/weeks/${weekId}`)}
        >
          &larr; {weekLabel || 'Week Details'}
        </button>
      </div>

      <div className="section-header">
        <h1>{isEdit ? 'Edit Question' : 'Create Question'}</h1>
      </div>

      <QuestionSteps
        current={1}
        onTests={
          isEdit
            ? () =>
                onNavigate(
                  `/teacher/labs/${labId}/weeks/${weekId}/questions/${questionId}/tests`
                )
            : undefined
        }
      />

      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}

      {isLoading ? (
        <p className="loading-text">Loading...</p>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSubmit(isPublished);
          }}
          className="form-stack form-medium"
        >
          <div className="field">
            <label htmlFor="q-title">Title</label>
            <input
              id="q-title"
              type="text"
              required
              maxLength={200}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Find the largest element"
              disabled={isSaving}
            />
          </div>

          <div className="field">
            <label htmlFor="q-statement">Problem statement</label>
            <textarea
              id="q-statement"
              rows={5}
              required
              maxLength={20000}
              value={problemStatement}
              onChange={(e) => setProblemStatement(e.target.value)}
              placeholder="Describe the problem clearly..."
              disabled={isSaving}
            />
          </div>

          <div className="field">
            <label htmlFor="q-input-format">Input format (optional)</label>
            <textarea
              id="q-input-format"
              rows={2}
              maxLength={5000}
              value={inputFormat}
              onChange={(e) => setInputFormat(e.target.value)}
              disabled={isSaving}
            />
          </div>

          <div className="field">
            <label htmlFor="q-output-format">Output format (optional)</label>
            <textarea
              id="q-output-format"
              rows={2}
              maxLength={5000}
              value={outputFormat}
              onChange={(e) => setOutputFormat(e.target.value)}
              disabled={isSaving}
            />
          </div>

          <div className="field">
            <label htmlFor="q-constraints">
              Constraints (needed to generate test cases)
            </label>
            <textarea
              id="q-constraints"
              rows={2}
              maxLength={5000}
              value={constraintsText}
              onChange={(e) => setConstraintsText(e.target.value)}
              disabled={isSaving}
            />
            <p className="muted-text">
              If each input must have only one answer, add: Exactly one valid answer exists. If
              several answers are correct, add a checker on the Test Cases page instead.
            </p>
          </div>

          <div className="form-row-2">
            <div className="field">
              <label htmlFor="q-points">Points</label>
              <input
                id="q-points"
                type="number"
                min={0}
                max={1000}
                value={points}
                onChange={(e) => setPoints(Number(e.target.value))}
                disabled={isSaving}
              />
            </div>

            <div className="field">
              <label htmlFor="q-order">Question order</label>
              <input
                id="q-order"
                type="number"
                min={1}
                max={500}
                required
                value={sequenceNumber}
                onChange={(e) => setSequenceNumber(Number(e.target.value))}
                disabled={isSaving}
              />
            </div>
          </div>

          <div className="subsection">
            <div className="subsection-header-row">
              <h2 className="subsection-title">SAMPLES AND MANUAL TEST CASES</h2>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={addTestCase}
                disabled={isSaving}
              >
                + Add
              </button>
            </div>

            {testCases.length === 0 ? (
              <p className="muted-text">No test cases added.</p>
            ) : (
              <div className="test-case-list">
                {testCases.map((tc, index) => (
                  <div key={index} className="test-case-card">
                    <div className="test-case-card-header">
                      <span className="test-case-label">
                        Test case {index + 1} &middot;{' '}
                        {tc.is_sample ? 'Sample' : 'Hidden'}
                      </span>
                      <button
                        type="button"
                        className="btn btn-danger-outline btn-sm"
                        onClick={() => removeTestCase(index)}
                        disabled={isSaving}
                      >
                        Remove
                      </button>
                    </div>

                    <div className="form-row-2">
                      <div className="field">
                        <label htmlFor={`tc-in-${index}`}>Input</label>
                        <textarea
                          id={`tc-in-${index}`}
                          rows={3}
                          value={tc.input_data}
                          onChange={(e) =>
                            updateTestCase(index, { input_data: e.target.value })
                          }
                          disabled={isSaving}
                        />
                      </div>
                      <div className="field">
                        <label htmlFor={`tc-out-${index}`}>Expected output</label>
                        <textarea
                          id={`tc-out-${index}`}
                          rows={3}
                          required
                          value={tc.expected_output}
                          onChange={(e) =>
                            updateTestCase(index, {
                              expected_output: e.target.value,
                            })
                          }
                          disabled={isSaving}
                        />
                      </div>
                    </div>

                    <label className="checkbox-label">
                      <input
                        type="checkbox"
                        checked={!tc.is_sample}
                        onChange={(e) =>
                          updateTestCase(index, { is_sample: !e.target.checked })
                        }
                        disabled={isSaving}
                      />
                      <span>Hidden test case (kept private from students)</span>
                    </label>
                    <div className="test-weight">
                      <label htmlFor={`tc-weight-${index}`}>Weight</label>
                      <input
                        id={`tc-weight-${index}`}
                        type="number"
                        min={0}
                        max={100}
                        step={1}
                        value={tc.weight}
                        onChange={(e) =>
                          updateTestCase(index, {
                            weight: Math.min(
                              100,
                              Math.max(0, Math.trunc(Number(e.target.value)) || 0)
                            ),
                          })
                        }
                        disabled={isSaving}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="form-actions-between">
            <button
              type="submit"
              className={`btn ${isPublished ? 'btn-primary' : 'btn-secondary'}`}
              disabled={isSaving}
            >
              {isSaving ? 'Saving...' : 'Save'}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={isSaving}
              onClick={() => handleSubmit(isPublished, true)}
            >
              {isSaving ? 'Saving...' : 'Save & Add Source Code'}
            </button>
            {!isPublished && (
              <button
                type="button"
                className="btn btn-primary"
                disabled={isSaving}
                onClick={() => handleSubmit(true)}
              >
                {isSaving ? 'Saving...' : 'Save & Start'}
              </button>
            )}
          </div>
        </form>
      )}
    </section>
  );
};

// 5. Teacher Student Submissions page
export const TeacherSubmissionsPage: React.FC<{
  labId: number;
  weekId: number;
  onNavigate: (path: string) => void;
}> = ({ labId, weekId, onNavigate }) => {
  const [week, setWeek] = useState<TeacherWeekDetail | null>(null);
  const [submissions, setSubmissions] = useState<TeacherSubmissionItem[]>([]);
  const [questionFilter, setQuestionFilter] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [selectedSubmission, setSelectedSubmission] =
    useState<TeacherSubmissionItem | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const [weekData, subs] = await Promise.all([
        getTeacherWeekDetailApi(labId, weekId),
        getTeacherWeekSubmissionsApi(labId, weekId, {
          questionId: questionFilter ? Number(questionFilter) : undefined,
          status: statusFilter || undefined,
        }),
      ]);
      setWeek(weekData);
      setSubmissions(subs);
    } catch (err) {
      setError(extractApiError(err, 'Unable to load student submissions.'));
    } finally {
      setIsLoading(false);
    }
  }, [labId, weekId, questionFilter, statusFilter]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  return (
    <section className="portal-section">
      <div className="detail-top-bar">
        <button
          type="button"
          className="link-button"
          onClick={() => onNavigate(`/teacher/labs/${labId}/weeks/${weekId}`)}
        >
          &larr;{' '}
          {week
            ? `Week ${formatWeekNum(week.week_number)} · ${week.title}`
            : 'Week Details'}
        </button>
      </div>

      <div className="section-header">
        <h1>STUDENT SUBMISSIONS</h1>
      </div>

      <div className="filter-bar">
        <div className="filter-field">
          <label htmlFor="sub-q-filter">Question</label>
          <select
            id="sub-q-filter"
            value={questionFilter}
            onChange={(e) => {
              setSelectedSubmission(null);
              setQuestionFilter(e.target.value);
            }}
          >
            <option value="">All questions</option>
            {week?.questions.map((q) => (
              <option key={q.id} value={q.id}>
                {formatWeekNum(q.sequence_number)} &middot; {q.title}
              </option>
            ))}
          </select>
        </div>

        <div className="filter-field">
          <label htmlFor="sub-status-filter">Status</label>
          <select
            id="sub-status-filter"
            value={statusFilter}
            onChange={(e) => {
              setSelectedSubmission(null);
              setStatusFilter(e.target.value);
            }}
          >
            <option value="">All</option>
            <option value="completed">completed</option>
            <option value="saved">saved</option>
            <option value="error">error</option>
          </select>
        </div>
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}

      {isLoading ? (
        <p className="loading-text">Loading submissions...</p>
      ) : submissions.length === 0 ? (
        <div className="status-box">
          <p className="status-box-title">No submissions found</p>
          <p className="status-box-text">
            Student code submissions for this week will appear here once submitted.
          </p>
        </div>
      ) : (
        <div className="section-stack">
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Student</th>
                  <th>Question</th>
                  <th>Language</th>
                  <th>Submitted</th>
                  <th>Status</th>
                  <th>Score</th>
                  <th>Result</th>
                </tr>
              </thead>
              <tbody>
                {submissions.map((sub) => (
                  <tr key={sub.id}>
                    <td>{sub.student_name}</td>
                    <td>{sub.question_title}</td>
                    <td>{sub.language}</td>
                    <td>{formatDateTime(sub.submitted_at)}</td>
                    <td>{sub.status}</td>
                    <td>
                      <ScoreText submission={sub} />
                    </td>
                    <td>
                      <button
                        type="button"
                        className="link-button"
                        onClick={() =>
                          setSelectedSubmission((prev) =>
                            prev?.id === sub.id ? null : sub
                          )
                        }
                      >
                        {selectedSubmission?.id === sub.id ? 'Hide' : 'View'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {selectedSubmission && (
            <div className="submission-viewer">
              <div className="submission-viewer-header">
                <div>
                  <strong>{selectedSubmission.student_name}</strong> (
                  {selectedSubmission.student_email}) &mdash;{' '}
                  {selectedSubmission.question_title}
                </div>
                <span className="join-code-badge">
                  {selectedSubmission.language}
                </span>
              </div>

              <ScoreDetails submission={selectedSubmission} />

              <div className="field">
                <label>Saved Source Code</label>
                <pre className="code-block">{selectedSubmission.source_code}</pre>
              </div>

              {selectedSubmission.execution_result && (
                <div className="field">
                  <label>Execution Result</label>
                  <pre className="code-block">
                    {JSON.stringify(selectedSubmission.execution_result, null, 2)}
                  </pre>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
