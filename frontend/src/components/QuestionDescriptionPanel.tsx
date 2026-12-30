import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  Copy,
  FileText,
  History,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react';
import React, { useState } from 'react';
import {
  StudentQuestionDetail,
  StudentSubmissionItem,
} from '../types/weeklyLab';
import { ScoreDetails, ScoreText } from './SubmissionScore';

interface QuestionDescriptionPanelProps {
  question: StudentQuestionDetail;
  onBackToWeek: () => void;
  onNavigateQuestion: (questionId: number) => void;
  onLoadSubmission: (submission: StudentSubmissionItem) => void;
  onUseSampleInput?: (input: string) => void;
  isMinimized: boolean;
  onMinimizedChange: (isMinimized: boolean) => void;
}

const formatTwoDigit = (num: number): string => String(num).padStart(2, '0');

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

const CopyButton: React.FC<{ text: string; label?: string }> = ({
  text,
  label = 'Copy',
}) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard API may be unavailable in restricted contexts.
    }
  };

  return (
    <button
      type="button"
      className="ws-icon-action"
      onClick={handleCopy}
      title={copied ? 'Copied' : label}
      aria-label={copied ? 'Copied' : label}
    >
      {copied ? <Check size={12} /> : <Copy size={12} />}
      <span>{copied ? 'Copied' : label}</span>
    </button>
  );
};

/** One sample case: only its name until the student opens it. */
const SampleTestCase: React.FC<{
  testCase: { input_data: string; expected_output: string };
  /** Shown after each label, e.g. " 2". Empty when there is a single sample. */
  suffix: string;
  onUseInput?: (input: string) => void;
}> = ({ testCase, suffix, onUseInput }) => {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <div>
      <button
        type="button"
        className="ws-sample-toggle"
        aria-expanded={isOpen}
        onClick={() => setIsOpen((open) => !open)}
      >
        <ChevronRight size={14} aria-hidden="true" />
        <span>Sample Test Case{suffix}</span>
      </button>
      {isOpen && (
        <div className="ws-sample-card">
          <div className="ws-sample-item">
            <div className="ws-sample-item-header">
              <span className="ws-sample-label">
                Sample Input{suffix}
              </span>
              <div className="ws-sample-actions">
                {onUseInput && testCase.input_data && (
                  <button
                    type="button"
                    className="ws-icon-action"
                    onClick={() => onUseInput(testCase.input_data)}
                    title="Load this input into Program Input"
                  >
                    Use input
                  </button>
                )}
                {testCase.input_data && (
                  <CopyButton
                    text={testCase.input_data}
                    label="Copy"
                  />
                )}
              </div>
            </div>
            <pre className="ws-code-block">
              {testCase.input_data || '(empty)'}
            </pre>
          </div>

          <div className="ws-sample-item">
            <div className="ws-sample-item-header">
              <span className="ws-sample-label">
                Sample Output{suffix}
              </span>
              {testCase.expected_output && (
                <CopyButton
                  text={testCase.expected_output}
                  label="Copy"
                />
              )}
            </div>
            <pre className="ws-code-block">
              {testCase.expected_output || '(empty)'}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
};

export const QuestionDescriptionPanel: React.FC<
  QuestionDescriptionPanelProps
> = ({
  question,
  onBackToWeek,
  onNavigateQuestion,
  onLoadSubmission,
  onUseSampleInput,
  isMinimized,
  onMinimizedChange,
}) => {
  const [activeTab, setActiveTab] = useState<'description' | 'submissions'>(
    'description'
  );

  // Support optional difficulty field if present in API response later.
  const difficulty = (question as StudentQuestionDetail & { difficulty?: string })
    .difficulty;

  const sampleCases =
    question.sample_test_cases.length > 0
      ? question.sample_test_cases
      : question.sample_input !== null || question.sample_output !== null
        ? [
            {
              id: -1,
              input_data: question.sample_input ?? '',
              expected_output: question.sample_output ?? '',
              sequence_number: 1,
            },
          ]
        : [];

  const hasNavigation =
    question.prev_question_id !== null || question.next_question_id !== null;

  const openTab = (tab: 'description' | 'submissions') => {
    setActiveTab(tab);
    onMinimizedChange(false);
  };

  if (isMinimized) {
    return (
      <aside
        className="ws-panel ws-panel-left ws-panel-strip"
        aria-label="Question description (minimized)"
      >
        <button
          type="button"
          className="ws-strip-btn"
          onClick={() => onMinimizedChange(false)}
          title="Expand panel"
          aria-label="Expand question panel"
        >
          <PanelLeftOpen size={16} />
        </button>
        <button
          type="button"
          className="ws-strip-btn"
          onClick={() => openTab('description')}
        >
          <FileText size={14} aria-hidden="true" />
          <span>Description</span>
        </button>
        <button
          type="button"
          className="ws-strip-btn"
          onClick={() => openTab('submissions')}
        >
          <History size={14} aria-hidden="true" />
          <span>Submissions</span>
        </button>
      </aside>
    );
  }

  return (
    <aside className="ws-panel ws-panel-left" aria-label="Question description">
      {/* Top breadcrumb & position */}
      <div className="ws-panel-header ws-desc-nav">
        {question.is_cat ? (
          <span className="ws-panel-title-inline">Question</span>
        ) : (
          <button
            type="button"
            className="ws-back-link"
            onClick={onBackToWeek}
            title={`Back to Week ${formatTwoDigit(question.week_number)}: ${question.week_title}`}
          >
            <span className="ws-back-icon" aria-hidden="true">
              <ArrowLeft size={15} />
            </span>
            <span className="ws-back-text">
              <span className="ws-back-week">Week {formatTwoDigit(question.week_number)}</span>
              <span className="ws-back-title ws-truncate">{question.week_title}</span>
            </span>
          </button>
        )}
        <div className="ws-header-actions">
          <span className="ws-question-counter">
            {question.question_index}/{question.total_questions}
          </span>
          <button
            type="button"
            className="ws-icon-action"
            onClick={() => onMinimizedChange(true)}
            title="Minimize panel"
            aria-label="Minimize question panel"
          >
            <PanelLeftClose size={15} />
          </button>
        </div>
      </div>

      {/* Section tabs */}
      <div className="ws-desc-tabs" role="tablist" aria-label="Question panels">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'description'}
          className={`ws-desc-tab ${activeTab === 'description' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('description')}
        >
          <FileText size={13} />
          <span>Description</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'submissions'}
          className={`ws-desc-tab ${activeTab === 'submissions' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('submissions')}
        >
          <History size={13} />
          <span>Submissions</span>
          {question.submissions.length > 0 && (
            <span className="ws-tab-count">{question.submissions.length}</span>
          )}
        </button>
      </div>

      {/* Independently scrollable body */}
      <div className="ws-panel-scroll ws-desc-body">
        {activeTab === 'description' ? (
          <div className="ws-desc-content">
            <div className="ws-question-heading">
              <div className="ws-question-badges">
                <span className="ws-badge ws-badge-neutral">
                  Q{formatTwoDigit(question.sequence_number)}
                </span>
                {difficulty && (
                  <span
                    className={`ws-badge ws-badge-difficulty-${difficulty.toLowerCase()}`}
                  >
                    {difficulty}
                  </span>
                )}
                <span className="ws-badge ws-badge-accent">
                  {question.points} {question.points === 1 ? 'mark' : 'marks'}
                </span>
              </div>
              <h1 className="ws-question-title">{question.title}</h1>
            </div>

            <div className="ws-desc-section">
              <p className="ws-prose pre-wrap-text">
                {question.problem_statement}
              </p>
            </div>

            {question.input_format && (
              <div className="ws-desc-section">
                <h2 className="ws-section-label">Input Format</h2>
                <p className="ws-prose-muted pre-wrap-text">
                  {question.input_format}
                </p>
              </div>
            )}

            {question.output_format && (
              <div className="ws-desc-section">
                <h2 className="ws-section-label">Output Format</h2>
                <p className="ws-prose-muted pre-wrap-text">
                  {question.output_format}
                </p>
              </div>
            )}

            {question.constraints_text && (
              <div className="ws-desc-section">
                <h2 className="ws-section-label">Constraints</h2>
                <pre className="ws-constraints-block">
                  {question.constraints_text}
                </pre>
              </div>
            )}

            {sampleCases.length > 0 && (
              <div className="ws-desc-section">
                <h2 className="ws-section-label">
                  Sample Test Cases
                </h2>
                <div className="ws-sample-list">
                  {sampleCases.map((tc, idx) => (
                    <SampleTestCase
                      key={tc.id}
                      testCase={tc}
                      suffix={sampleCases.length > 1 ? ` ${idx + 1}` : ''}
                      onUseInput={onUseSampleInput}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="ws-submissions-content">
            {question.submissions.length === 0 ? (
              <div className="ws-empty-state">
                <History size={20} className="ws-empty-icon" />
                <p className="ws-empty-title">No submissions yet</p>
                <p className="ws-empty-text">
                  Save your code from the editor toolbar to record a submission.
                </p>
              </div>
            ) : (
              <div className="ws-submission-list">
                {question.submissions.map((sub) => (
                  <div key={sub.id} className="ws-submission-item">
                    <div className="ws-submission-meta">
                      <div className="ws-submission-top">
                        <span className="ws-submission-lang">
                          {sub.language}
                        </span>
                        <span
                          className={`status-pill ${
                            sub.status === 'completed'
                              ? 'status-pill-published'
                              : sub.status === 'error'
                                ? 'status-pill-error'
                                : 'status-pill-draft'
                          }`}
                        >
                          {sub.status}
                        </span>
                      </div>
                      <span className="ws-submission-time">
                        {formatDateTime(sub.submitted_at)}
                      </span>
                      {!question.is_cat && (
                        <>
                          <ScoreText submission={sub} />
                          <ScoreDetails submission={sub} />
                        </>
                      )}
                    </div>
                    <button
                      type="button"
                      className="link-button ws-load-btn"
                      onClick={() => onLoadSubmission(sub)}
                    >
                      Load in editor
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Distinct footer navigation */}
      {hasNavigation && (
        <div className="ws-desc-footer">
          <button
            type="button"
            className="btn btn-secondary btn-sm ws-nav-btn"
            disabled={question.prev_question_id === null}
            onClick={() => {
              if (question.prev_question_id !== null) {
                onNavigateQuestion(question.prev_question_id);
              }
            }}
          >
            <ArrowLeft size={13} />
            <span>Previous</span>
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm ws-nav-btn"
            disabled={question.next_question_id === null}
            onClick={() => {
              if (question.next_question_id !== null) {
                onNavigateQuestion(question.next_question_id);
              }
            }}
          >
            <span>Next</span>
            <ArrowRight size={13} />
          </button>
        </div>
      )}
    </aside>
  );
};
