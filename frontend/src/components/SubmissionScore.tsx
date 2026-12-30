import React from 'react';
import { SubmissionScore } from '../types/weeklyLab';

export const formatMarks = (marks: number): string =>
  marks.toLocaleString(undefined, { maximumFractionDigits: 2 });

export const isBeingGraded = (submission: SubmissionScore): boolean =>
  submission.grading_status === 'queued' || submission.grading_status === 'running';

/** One-line score of a submission. */
export const ScoreText: React.FC<{ submission: SubmissionScore }> = ({ submission }) => {
  if (isBeingGraded(submission)) return <span className="muted-text">Scoring...</span>;
  if (submission.grading_status === 'failed') {
    return <span className="muted-text">Could not be scored</span>;
  }
  if (submission.score === null || submission.max_score === null) {
    return <span className="muted-text">Not scored</span>;
  }
  return (
    <strong>
      {formatMarks(submission.score)} / {submission.max_score}
    </strong>
  );
};

/** Marks per test case. Hidden tests show only whether they passed. */
export const ScoreDetails: React.FC<{ submission: SubmissionScore }> = ({ submission }) => {
  const report = submission.grading_report;
  if (submission.grading_status !== 'done' || !report) return null;
  return (
    <details className="score-details">
      <summary>
        {report.passed} of {report.total} test cases passed
      </summary>
      <ul>
        {report.results.map((result) => {
          const passed = result.outcome === 'passed' || result.outcome === 'awarded';
          return (
            <li key={result.number}>
              <span>
                {result.is_sample ? 'Sample' : 'Hidden'} {result.number}
              </span>
              <span className={passed ? 'score-passed' : 'score-failed'}>{result.outcome === 'awarded' ? 'marks given to all' : result.outcome}</span>
              <span>
                {formatMarks(passed ? result.points : 0)} / {formatMarks(result.points)}
              </span>
            </li>
          );
        })}
      </ul>
    </details>
  );
};
