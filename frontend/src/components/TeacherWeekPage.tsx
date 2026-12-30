import React, { useCallback, useEffect, useState } from 'react';
import {
  attachQuestionsApi,
  deleteTeacherQuestionApi,
  extractApiError,
  getTeacherWeekDetailApi,
  toggleTeacherQuestionPublishApi,
  updateTeacherWeekApi,
} from '../api/client';
import { QuestionBankItem, TeacherWeekDetail } from '../types/weeklyLab';
import { recall, remember } from '../utils/cache';
import { formatWeekName, formatWeekNum } from '../utils/format';
import { CatStudentsTab } from './CatStudentsTab';
import { confirmAction } from './ConfirmDialog';
import { BackLink } from './PageHeader';
import { QuestionBankPicker } from './QuestionBankPicker';
import { StudyMaterialsPanel } from './StudyMaterialsPanel';
import {
  SubmissionPage,
  WeekScoresTab,
  WeekStatisticsTab,
  WeekSubmissionsTab,
} from './TeacherWeekMarks';
import { WeekActions } from './WeekActions';
import { toWeekFields, toWeekRequest, validateWeekFields, WeekFields } from './WeekFields';

export const WEEK_TABS = {
  details: 'Details',
  questions: 'Questions',
  students: 'Students & Final Marks',
  materials: 'Study Material',
  submissions: 'Submissions',
  scores: 'Scores',
  statistics: 'Statistics',
} as const;

export type WeekTab = keyof typeof WEEK_TABS;

const LAB_TABS: WeekTab[] = [
  'details',
  'questions',
  'materials',
  'submissions',
  'scores',
  'statistics',
];
const CAT_TABS: WeekTab[] = [
  'details',
  'questions',
  'students',
  'submissions',
  'scores',
  'statistics',
];

export const isWeekTab = (value: string): value is WeekTab =>
  Object.prototype.hasOwnProperty.call(WEEK_TABS, value);

interface WeekTabProps {
  labId: number;
  week: TeacherWeekDetail;
  setWeek: React.Dispatch<React.SetStateAction<TeacherWeekDetail | null>>;
  onNavigate: (path: string) => void;
}

const WeekDetailsTab: React.FC<WeekTabProps> = ({ labId, week, setWeek }) => {
  const [fields, setFields] = useState(() => toWeekFields(week));
  const [isSaving, setIsSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setNotice(null);
    const problem = validateWeekFields(fields);
    setError(problem);
    if (problem) return;
    setIsSaving(true);
    try {
      const saved = await updateTeacherWeekApi(labId, week.id, {
        ...toWeekRequest(fields, week.is_published),
      });
      setWeek((prev) =>
        prev
          ? {
              ...prev,
              week_number: saved.week_number,
              title: saved.title,
              instructions: saved.instructions,
              allow_copy_paste: saved.allow_copy_paste,
              hints_enabled: saved.hints_enabled,
              allowed_languages: saved.allowed_languages,
              cat: saved.cat,
            }
          : prev
      );
      setNotice('Details saved.');
    } catch (err) {
      setError(extractApiError(err, 'Could not save the details.'));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="form-stack">
      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="alert alert-success" role="status">
          {notice}
        </div>
      )}
      <WeekFields
        value={fields}
        disabled={isSaving}
        onChange={(next) => {
          setNotice(null);
          setFields(next);
        }}
      />
      <div>
        <button type="submit" className="btn btn-primary" disabled={isSaving}>
          {isSaving ? 'Saving...' : 'Save'}
        </button>
      </div>
    </form>
  );
};

const WeekQuestionsTab: React.FC<WeekTabProps> = ({ labId, week, setWeek, onNavigate }) => {
  const weekId = week.id;
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyQuestionId, setBusyQuestionId] = useState<number | null>(null);
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const [addedIds, setAddedIds] = useState<number[]>([]);
  const [addingId, setAddingId] = useState<number | null>(null);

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

  const handleDeleteQuestion = async (questionId: number, title: string) => {
    const isConfirmed = await confirmAction({
      title: `Remove question "${title}"?`,
      message:
        'This also deletes its submissions in this week. The question and its test cases stay available to reuse.',
      confirmLabel: 'Remove Question',
      isDanger: true,
    });
    if (!isConfirmed) return;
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
    <>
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
              Add coding questions and test cases.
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
                          Students cannot see this until the{' '}
                          {week.kind === 'cat' ? 'CAT' : 'week'} is published.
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
    </>
  );
};

/** A week with its tabs. A submission opens inside the same page. */
export const TeacherWeekPage: React.FC<{
  labId: number;
  weekId: number;
  tab: WeekTab;
  submissionId: number | null;
  onNavigate: (path: string) => void;
}> = ({ labId, weekId, tab, submissionId, onNavigate }) => {
  const cacheKey = `teacher-week-${labId}-${weekId}`;
  const [week, setWeek] = useState(() => recall<TeacherWeekDetail>(cacheKey));
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [loadCount, setLoadCount] = useState(0);
  const weekPath = `/teacher/labs/${labId}/weeks/${weekId}`;

  const loadWeek = useCallback(async () => {
    setWeek(recall<TeacherWeekDetail>(cacheKey));
    setError(null);
    try {
      setWeek(await getTeacherWeekDetailApi(labId, weekId));
      setLoadCount((count) => count + 1);
    } catch (err) {
      setError(extractApiError(err, 'Unable to load the details.'));
    }
  }, [labId, weekId, cacheKey]);

  useEffect(() => {
    void loadWeek();
  }, [loadWeek]);

  useEffect(() => {
    if (week?.id === weekId) remember(cacheKey, week);
  }, [week, weekId, cacheKey]);

  return (
    <section className="portal-section">
      <BackLink onClick={() => onNavigate(`/teacher/labs/${labId}`)}>
        {week ? week.lab_name : 'Back to Lab'}
      </BackLink>

      {error ? (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      ) : !week ? (
        <p className="loading-text">Loading...</p>
      ) : (
        <>
          <div className="lab-detail-header">
            <h1>
              {formatWeekName(week)} &middot; {week.title}
            </h1>
            <WeekActions
              labId={labId}
              week={week}
              canDelete={week.is_owner}
              onPublished={(is_published) => setWeek((prev) => prev && { ...prev, is_published })}
              onDeleted={() => onNavigate(`/teacher/labs/${labId}`)}
              onError={setActionError}
            />
          </div>

          {actionError && (
            <div className="alert alert-error" role="alert">
              {actionError}
            </div>
          )}

          <nav className="subtabs" aria-label="Sections">
            {(week.kind === 'cat' ? CAT_TABS : LAB_TABS).map((key) => (
              <button
                key={key}
                type="button"
                aria-current={tab === key ? 'page' : undefined}
                className={`subtab-btn ${tab === key ? 'is-active' : ''}`}
                onClick={() => onNavigate(key === 'details' ? weekPath : `${weekPath}/${key}`)}
              >
                {WEEK_TABS[key]}
              </button>
            ))}
          </nav>

          {tab === 'details' && (
            <WeekDetailsTab
              // Start again when newer data replaces the remembered data.
              key={loadCount}
              labId={labId}
              week={week}
              setWeek={setWeek}
              onNavigate={onNavigate}
            />
          )}
          {tab === 'questions' && (
            <WeekQuestionsTab
              labId={labId}
              week={week}
              setWeek={setWeek}
              onNavigate={onNavigate}
            />
          )}
          {tab === 'students' && week.kind === 'cat' && (
            <CatStudentsTab
              labId={labId}
              week={week}
              onSettings={(cat) => setWeek((prev) => prev && { ...prev, cat })}
            />
          )}
          {tab === 'materials' && week.kind === 'lab' && (
            <StudyMaterialsPanel
              mode="teacher"
              labId={labId}
              weekId={weekId}
              canDelete={week.is_owner}
            />
          )}
          {week.kind === 'cat' && (tab === 'scores' || tab === 'statistics') && (
            <p className="table-note">
              These are the marks before reductions for leaving the exam screen. Decide the final
              marks in the {WEEK_TABS.students} tab.
            </p>
          )}
          {tab === 'submissions' &&
            (submissionId === null ? (
              <WeekSubmissionsTab labId={labId} week={week} onNavigate={onNavigate} />
            ) : (
              <SubmissionPage
                key={submissionId}
                labId={labId}
                weekId={weekId}
                submissionId={submissionId}
                onNavigate={onNavigate}
              />
            ))}
          {tab === 'scores' && (
            <WeekScoresTab labId={labId} week={week} onNavigate={onNavigate} />
          )}
          {tab === 'statistics' && <WeekStatisticsTab labId={labId} weekId={weekId} />}
        </>
      )}
    </section>
  );
};
