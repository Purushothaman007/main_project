import React, { useCallback, useEffect, useState } from 'react';
import { getMyReviewApi, getStudentReviewApi } from '../api/client';
import {
  CatStudent,
  QuestionReview,
  ReviewContent,
  ReviewStatus,
  StudentReview,
} from '../types/cat';
import { LANGUAGE_NAMES, SupportedLanguage } from '../types/weeklyLab';
import { formatWeekNum } from '../utils/format';
import { Modal } from './Modal';
import { ErrorAlert, useLoaded } from './TeacherWeekMarks';

const REVIEW_POLL_MS = 5000;

const STATUS_LABELS: Record<ReviewStatus, string> = {
  none: 'Not Available',
  pending: 'Pending',
  processing: 'Processing',
  completed: 'Completed',
  failed: 'Failed',
};

const STATUS_STYLES: Record<ReviewStatus, string> = {
  none: 'draft',
  pending: 'draft',
  processing: 'info',
  completed: 'published',
  failed: 'error',
};

export const ReviewPill: React.FC<{ status: ReviewStatus }> = ({ status }) => (
  <span className={`status-pill status-pill-${STATUS_STYLES[status]}`}>
    {STATUS_LABELS[status]}
  </span>
);

const isWaiting = (question: QuestionReview): boolean =>
  question.status === 'pending' || question.status === 'processing';

const Points: React.FC<{ items: string[]; none: string }> = ({ items, none }) =>
  items.length === 0 ? (
    <span className="muted-text">{none}</span>
  ) : (
    <ul>
      {items.map((item, index) => (
        <li key={index}>{item}</li>
      ))}
    </ul>
  );

const Section: React.FC<{ title: string; rows: [string, React.ReactNode][] }> = ({
  title,
  rows,
}) => (
  <section className="review-section">
    <h3>{title}</h3>
    <dl>
      {rows.map(([label, value]) => (
        <React.Fragment key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </React.Fragment>
      ))}
    </dl>
  </section>
);

const complexity = (value: string, explanation: string) => (
  <>
    <span className="review-big-o">{value}</span>
    {explanation}
  </>
);

const Analysis: React.FC<{ review: ReviewContent }> = ({ review }) => {
  const issues = (items: string[]) => <Points items={items} none="Nothing found." />;
  const ideas = (items: string[]) => <Points items={items} none="No suggestion." />;
  return (
    <>
      <Section
        title="Complexity Analysis"
        rows={[
          ['Time', complexity(review.complexity.time, review.complexity.time_explanation)],
          ['Space', complexity(review.complexity.space, review.complexity.space_explanation)],
        ]}
      />
      <Section
        title="Potential Issues"
        rows={[
          ['Logical issues', issues(review.issues.logic)],
          ['Unnecessary operations', issues(review.issues.unnecessary_operations)],
          ['Inefficient loops or repeated code', issues(review.issues.inefficient_code)],
          ['Edge cases', issues(review.issues.edge_cases)],
        ]}
      />
      <Section
        title="Code Quality"
        rows={[
          ['Readability', review.quality.readability],
          ['Structure', review.quality.structure],
          ['Naming', review.quality.naming],
          ['Coding practices', review.quality.practices],
        ]}
      />
      <Section
        title="Optimization Suggestions"
        rows={[
          ['Efficiency', ideas(review.suggestions.efficiency)],
          ['Other approaches', ideas(review.suggestions.alternatives)],
          ['Code quality', ideas(review.suggestions.code_quality)],
        ]}
      />
    </>
  );
};

/** The review of one question at a time, with a selector for the others. */
const ReviewPanel: React.FC<{
  questions: QuestionReview[];
  /** What to show below the message when a review failed. */
  failedAction: React.ReactNode;
}> = ({ questions, failedAction }) => {
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const question =
    questions.find((q) => q.question_id === selectedId) ??
    questions.find((q) => q.status !== 'none') ??
    questions[0];

  if (!question) return <p className="muted-text">This CAT has no questions.</p>;
  const nameOf = (q: QuestionReview) => `${formatWeekNum(q.sequence_number)} · ${q.title}`;

  return (
    <div className="review">
      <div className="review-head">
        {questions.length > 1 ? (
          <div className="field">
            <label htmlFor="review-question">Question</label>
            <select
              id="review-question"
              value={question.question_id}
              onChange={(e) => setSelectedId(Number(e.target.value))}
            >
              {questions.map((q) => (
                <option key={q.question_id} value={q.question_id}>
                  {nameOf(q)}
                  {q.status === 'none' ? ' (not submitted)' : ''}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <strong>{nameOf(question)}</strong>
        )}
        <ReviewPill status={question.status} />
      </div>

      {question.source_code !== null && (
        <details>
          <summary>
            Submitted code (
            {LANGUAGE_NAMES[question.language as SupportedLanguage] ?? question.language})
          </summary>
          <pre className="code-block">{question.source_code}</pre>
        </details>
      )}

      {question.status === 'none' && (
        <p className="muted-text">No code was submitted for this question.</p>
      )}
      {isWaiting(question) && (
        <p className="loading-text" role="status">
          The AI is reviewing the code. This page updates by itself.
        </p>
      )}
      {question.status === 'failed' && (
        <div className="status-box">
          <p className="status-box-title">The AI could not review this code.</p>
          {question.error && <p className="status-box-text">{question.error}</p>}
          {failedAction}
        </div>
      )}
      {question.review && (
        <>
          <Analysis review={question.review} />
          <p className="muted-text">
            Written by an AI, which can make mistakes. It does not change the marks.
          </p>
        </>
      )}
    </div>
  );
};

/** Loads reviews, and again while the AI is still writing some of them. */
const useReviews = (load: () => Promise<StudentReview>) => {
  const loaded = useLoaded(load, 'Unable to load the AI code review.');
  const { data, error, reload } = loaded;
  const shouldPoll = error !== null || data?.questions.some(isWaiting);
  useEffect(() => {
    if (!shouldPoll) return;
    const timer = window.setTimeout(reload, REVIEW_POLL_MS);
    return () => window.clearTimeout(timer);
  }, [data, shouldPoll, reload]);
  return loaded;
};

/** For teachers: the reviews of one student. */
export const ReviewDialog: React.FC<{
  labId: number;
  weekId: number;
  student: CatStudent;
  isBusy: boolean;
  error: string | null;
  onRetry: () => Promise<boolean>;
  onClose: () => void;
}> = ({ labId, weekId, student, isBusy, error: retryError, onRetry, onClose }) => {
  const load = useCallback(
    () => getStudentReviewApi(labId, weekId, student.student_id),
    [labId, weekId, student.student_id]
  );
  const { data, error, reload } = useReviews(load);

  return (
    <Modal title={`AI code review of ${student.name}`} onClose={onClose}>
      <ErrorAlert message={error ?? retryError} />
      {data ? (
        <ReviewPanel
          questions={data.questions}
          failedAction={
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={isBusy}
              onClick={async () => {
                if (await onRetry()) reload();
              }}
            >
              Try Again
            </button>
          }
        />
      ) : (
        !error && <p className="loading-text">Loading the review...</p>
      )}
    </Modal>
  );
};

/** For students: the reviews of their own code, once nobody is writing the CAT. */
export const MyReview: React.FC<{ labId: number; catId: number }> = ({ labId, catId }) => {
  const load = useCallback(() => getMyReviewApi(labId, catId), [labId, catId]);
  const { data, error } = useReviews(load);
  const hasCode = data?.questions.some((q) => q.status !== 'none');

  return (
    <div className="subsection">
      <h2 className="subsection-title">AI Code Review</h2>
      <ErrorAlert message={error} />
      {!data ? (
        !error && <p className="loading-text">Loading the review...</p>
      ) : !data.available ? (
        <p className="muted-text">
          The review of your code appears here when the CAT is over for everyone.
        </p>
      ) : !hasCode ? (
        <p className="muted-text">Not Available. You did not submit any code.</p>
      ) : (
        <ReviewPanel
          questions={data.questions}
          failedAction={<p className="status-box-text">Your teacher can start it again.</p>}
        />
      )}
    </div>
  );
};
