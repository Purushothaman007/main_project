import React, { useCallback, useEffect, useState } from 'react';
import {
  createTeacherQuestionApi,
  createTeacherWeekApi,
  extractApiError,
  getTeacherLabDetailApi,
  getTeacherLabWeeksApi,
  getTeacherQuestionDetailApi,
  getTeacherWeekDetailApi,
  updateTeacherQuestionApi,
} from '../api/client';
import { recall, remember } from '../utils/cache';
import { formatDateTime, formatWeekName, formatWeekNum } from '../utils/format';
import { BackLink } from './PageHeader';
import { QuestionBankPicker } from './QuestionBankPicker';
import {
  EMPTY_QUESTION,
  QuestionFields,
  toQuestionFields,
  toQuestionRequest,
  validateQuestionFields,
} from './QuestionFields';
import { QuestionSteps } from './TeacherTestGeneration';
import { WeekActions } from './WeekActions';
import { toWeekFields, toWeekRequest, validateWeekFields, WeekFields } from './WeekFields';
import {
  QuestionBankItem,
  TeacherQuestionDetail,
  TeacherWeekSummary,
  WeekKind,
} from '../types/weeklyLab';

// 1. List of weeks or CATs inside Teacher Lab Details
export const TeacherLabWeeksTab: React.FC<{
  labId: number;
  kind: WeekKind;
  canDelete: boolean;
  onNavigate: (path: string) => void;
}> = ({ labId, kind, canDelete, onNavigate }) => {
  const cacheKey = `teacher-weeks-${labId}-${kind}`;
  const isCat = kind === 'cat';
  const newPath = `/teacher/labs/${labId}/${isCat ? 'cats' : 'weeks'}/new`;
  const [weeks, setWeeks] = useState(() => recall<TeacherWeekSummary[]>(cacheKey) ?? []);
  const [isLoading, setIsLoading] = useState(() => recall(cacheKey) === null);
  const [error, setError] = useState<string | null>(null);

  const loadWeeks = useCallback(async () => {
    setError(null);
    try {
      setWeeks(remember(cacheKey, await getTeacherLabWeeksApi(labId, kind)));
    } catch (err) {
      setError(extractApiError(err, 'Unable to load the list.'));
    } finally {
      setIsLoading(false);
    }
  }, [labId, kind, cacheKey]);

  useEffect(() => {
    loadWeeks();
  }, [loadWeeks]);

  return (
    <div>
      <div className="subsection-header-row">
        <h2 className="subsection-title">
          {isCat ? 'Continuous Assessment Tests' : 'Weekly Coding Labs'}
        </h2>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => onNavigate(newPath)}
        >
          {isCat ? '+ Create CAT' : '+ Create Week'}
        </button>
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}

      {isLoading ? (
        <p className="loading-text">Loading...</p>
      ) : weeks.length === 0 ? (
        <div className="status-box empty-state-box">
          <p className="status-box-title">{isCat ? 'No CATs created yet' : 'No weeks created yet'}</p>
          <p className="status-box-text">
            {isCat
              ? 'Create a CAT to set its time, rules and questions.'
              : 'Create Week 01 to add lab instructions, coding questions, and test cases.'}
          </p>
          <div>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onNavigate(newPath)}
            >
              {isCat ? 'Create First CAT' : 'Create First Week'}
            </button>
          </div>
        </div>
      ) : (
        <div className="lab-list">
          {weeks.map((week) => (
            <div key={week.id} className="question-row">
              <button
                type="button"
                className="week-row-link"
                onClick={() => onNavigate(`/teacher/labs/${labId}/weeks/${week.id}`)}
              >
                <span className="lab-list-title">
                  {formatWeekName(week)} &middot; {week.title}
                </span>
                <span className="lab-list-desc">
                  {week.question_count}{' '}
                  {week.question_count === 1 ? 'question' : 'questions'}
                  {week.cat &&
                    ` · ${formatDateTime(week.cat.starts_at)} to ${formatDateTime(week.cat.ends_at)}`}
                </span>
              </button>
              <WeekActions
                labId={labId}
                week={week}
                canDelete={canDelete}
                onPublished={(is_published) =>
                  setWeeks((prev) =>
                    prev.map((w) => (w.id === week.id ? { ...w, is_published } : w))
                  )
                }
                onDeleted={() => setWeeks((prev) => prev.filter((w) => w.id !== week.id))}
                onError={setError}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

// 2. Create a week or a CAT
export const TeacherWeekFormPage: React.FC<{
  labId: number;
  kind: WeekKind;
  onNavigate: (path: string) => void;
}> = ({ labId, kind, onNavigate }) => {
  const name = kind === 'cat' ? 'CAT' : 'Week';
  const [labName, setLabName] = useState<string>('');
  const [fields, setFields] = useState(() => toWeekFields(null, kind));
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
        const [lab, existingWeeks] = await Promise.all([
          getTeacherLabDetailApi(labId),
          getTeacherLabWeeksApi(labId, kind),
        ]);
        if (!cancelled) {
          setLabName(lab.name);
          const maxWeek = Math.max(0, ...existingWeeks.map((w) => w.week_number));
          setFields((prev) => ({ ...prev, week_number: maxWeek + 1 }));
        }
      } catch (err) {
        if (!cancelled) {
          setError(extractApiError(err, 'Unable to load the form.'));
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
  }, [labId, kind]);

  const handleSubmit = async (publish: boolean) => {
    const problem = validateWeekFields(fields);
    setError(problem);
    if (problem) return;

    setIsSaving(true);
    try {
      const created = await createTeacherWeekApi(labId, {
        ...toWeekRequest(fields, publish),
        kind,
        question_ids: selectedQuestions.map((q) => q.id),
      });
      onNavigate(`/teacher/labs/${labId}/weeks/${created.id}/questions`);
    } catch (err) {
      setError(extractApiError(err, 'Could not save it.'));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <section className="portal-section">
      <BackLink onClick={() => onNavigate(`/teacher/labs/${labId}`)}>Back to Lab</BackLink>

      <div className="section-header">
        {labName && <p className="eyebrow-text">{labName}</p>}
        <h1>Create {name}</h1>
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
          className="form-stack"
        >
          <WeekFields value={fields} disabled={isSaving} onChange={setFields} />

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
              {kind === 'cat'
                ? 'To create a new question, save the CAT first.'
                : 'Questions are added paused. To create a new question, save the week first.'}
            </p>
          </div>

          {kind === 'lab' && (
            <div className="status-box">
              <p className="status-box-title">Study Materials</p>
              <p className="status-box-text">
                Save or publish this week first, then upload PDFs or images from its Study
                Material tab.
              </p>
            </div>
          )}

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
              {isSaving ? 'Publishing...' : `Publish ${name}`}
            </button>
          </div>
        </form>
      )}
    </section>
  );
};

// 3. Create / Edit Question form
export const TeacherQuestionFormPage: React.FC<{
  labId: number;
  weekId: number;
  questionId: number | null;
  onNavigate: (path: string) => void;
}> = ({ labId, weekId, questionId, onNavigate }) => {
  const isEdit = questionId !== null;
  const [weekLabel, setWeekLabel] = useState<string>('');
  const [fields, setFields] = useState(EMPTY_QUESTION);
  const [points, setPoints] = useState(20);
  const [sequenceNumber, setSequenceNumber] = useState(1);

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
            `${formatWeekName(weekData)} · ${weekData.title}`
          );
        }
        if (isEdit && questionId !== null) {
          const q: TeacherQuestionDetail = await getTeacherQuestionDetailApi(
            labId,
            weekId,
            questionId
          );
          if (!cancelled) {
            setFields(toQuestionFields(q));
            setPoints(q.points);
            setSequenceNumber(q.sequence_number);
            setIsPublished(q.is_published);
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

  const handleSubmit = async (publish: boolean, continueToTests = false) => {
    const problem = validateQuestionFields(fields);
    if (problem) {
      setError(problem);
      return;
    }

    setError(null);
    setIsSaving(true);
    try {
      const payload = {
        ...toQuestionRequest(fields),
        points: Number(points) || 0,
        sequence_number: Number(sequenceNumber) || 1,
        is_published: publish,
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
          : `/teacher/labs/${labId}/weeks/${weekId}/questions`
      );
    } catch (err) {
      setError(extractApiError(err, 'Could not save question.'));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <section className="portal-section">
      <BackLink onClick={() => onNavigate(`/teacher/labs/${labId}/weeks/${weekId}/questions`)}>
        {weekLabel || 'Back'}
      </BackLink>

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
          className="form-stack"
        >
          <QuestionFields value={fields} disabled={isSaving} onChange={setFields}>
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
          </QuestionFields>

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
