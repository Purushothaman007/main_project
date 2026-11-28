import Editor from '@monaco-editor/react';
import React, { useCallback, useEffect, useState } from 'react';
import {
  executeCodeApi,
  extractApiError,
  getStudentLabWeeksApi,
  getStudentQuestionDetailApi,
  getStudentWeekDetailApi,
  saveStudentSubmissionApi,
} from '../api/client';
import {
  ExecutionResponse,
  StudentQuestionDetail,
  StudentWeekDetail,
  StudentWeekSummary,
  SupportedLanguage,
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

const STARTER_CODE: Record<SupportedLanguage, string> = {
  python: '# Write your Python solution here\n',
  java: 'import java.util.*;\n\npublic class Main {\n    public static void main(String[] args) {\n        Scanner sc = new Scanner(System.in);\n        // Write your Java solution here\n    }\n}\n',
  cpp: '#include <iostream>\nusing namespace std;\n\nint main() {\n    // Write your C++ solution here\n    return 0;\n}\n',
};

// 1. Published weeks list inside Student Lab Details
export const StudentLabWeeksTab: React.FC<{
  labId: number;
  onNavigate: (path: string) => void;
}> = ({ labId, onNavigate }) => {
  const [weeks, setWeeks] = useState<StudentWeekSummary[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadWeeks = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const data = await getStudentLabWeeksApi(labId);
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

  if (error) {
    return (
      <div className="alert alert-error" role="alert">
        {error}
      </div>
    );
  }

  if (isLoading) {
    return <p className="loading-text">Loading weeks...</p>;
  }

  if (weeks.length === 0) {
    return (
      <div className="status-box">
        <p className="status-box-title">No weeks published yet</p>
        <p className="status-box-text">
          Your teacher has not published any weekly labs yet.
        </p>
      </div>
    );
  }

  return (
    <div className="lab-list">
      {weeks.map((week) => (
        <button
          key={week.id}
          type="button"
          className="lab-list-item"
          onClick={() => onNavigate(`/student/labs/${labId}/weeks/${week.id}`)}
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
            <span className="link-button">Open Week &rarr;</span>
          </div>
        </button>
      ))}
    </div>
  );
};

// 2. Student Week Details page
export const StudentWeekDetailPage: React.FC<{
  labId: number;
  weekId: number;
  onNavigate: (path: string) => void;
}> = ({ labId, weekId, onNavigate }) => {
  const [week, setWeek] = useState<StudentWeekDetail | null>(null);
  const [activeSection, setActiveSection] = useState<
    'all' | 'instructions' | 'materials' | 'questions'
  >('all');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setIsLoading(true);
      setError(null);
      try {
        const data = await getStudentWeekDetailApi(labId, weekId);
        if (!cancelled) {
          setWeek(data);
        }
      } catch (err) {
        if (!cancelled) {
          setError(extractApiError(err, 'Unable to load week details.'));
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
  }, [labId, weekId]);

  return (
    <section className="portal-section">
      <div className="detail-top-bar">
        <button
          type="button"
          className="link-button"
          onClick={() => onNavigate(`/student/labs/${labId}`)}
        >
          &larr; {week ? week.lab_name : 'Back to Lab'}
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
              <h1>
                Week {formatWeekNum(week.week_number)} &middot; {week.title}
              </h1>
            </div>
          </div>

          <div className="subtabs" role="tablist" aria-label="Week sections">
            <button
              type="button"
              className={`subtab-btn ${activeSection === 'all' ? 'is-active' : ''}`}
              onClick={() => setActiveSection('all')}
            >
              Overview
            </button>
            <button
              type="button"
              className={`subtab-btn ${activeSection === 'instructions' ? 'is-active' : ''}`}
              onClick={() => setActiveSection('instructions')}
            >
              Instructions
            </button>
            <button
              type="button"
              className={`subtab-btn ${activeSection === 'materials' ? 'is-active' : ''}`}
              onClick={() => setActiveSection('materials')}
            >
              Study Materials
            </button>
            <button
              type="button"
              className={`subtab-btn ${activeSection === 'questions' ? 'is-active' : ''}`}
              onClick={() => setActiveSection('questions')}
            >
              Questions
            </button>
          </div>

          {(activeSection === 'all' || activeSection === 'instructions') && (
            <div className="subsection">
              <h2 className="subsection-title">INSTRUCTIONS</h2>
              <div className="status-box">
                <p className="status-box-text pre-wrap-text">
                  {week.instructions || 'No special instructions for this week.'}
                </p>
              </div>
            </div>
          )}

          {(activeSection === 'all' || activeSection === 'materials') && (
            <div className="subsection">
              <h2 className="subsection-title">STUDY MATERIALS</h2>
              <div className="status-box">
                <p className="status-box-text">
                  Study materials will be available here.{' '}
                  <strong>Coming soon</strong>
                </p>
              </div>
            </div>
          )}

          {(activeSection === 'all' || activeSection === 'questions') && (
            <div className="subsection">
              <h2 className="subsection-title">QUESTIONS</h2>
              {week.questions.length === 0 ? (
                <div className="status-box">
                  <p className="status-box-text">
                    No published questions in this week yet.
                  </p>
                </div>
              ) : (
                <div className="lab-list">
                  {week.questions.map((q) => (
                    <div key={q.id} className="question-row">
                      <div className="question-row-main">
                        <span className="question-seq">
                          {formatWeekNum(q.sequence_number)}
                        </span>
                        <div className="lab-list-main">
                          <span className="lab-list-title">{q.title}</span>
                          <span className="lab-list-desc">
                            {q.points} pts
                          </span>
                        </div>
                      </div>
                      <div className="question-row-actions">
                        <span
                          className={`status-pill ${
                            q.submitted
                              ? 'status-pill-published'
                              : 'status-pill-draft'
                          }`}
                        >
                          {q.submitted ? 'Submitted' : 'Not submitted'}
                        </span>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() =>
                            onNavigate(
                              `/student/labs/${labId}/weeks/${weekId}/questions/${q.id}`
                            )
                          }
                        >
                          Open Question
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
};

// 3. Student Question & Code Editor page
export const StudentQuestionEditorPage: React.FC<{
  labId: number;
  weekId: number;
  questionId: number;
  onNavigate: (path: string) => void;
}> = ({ labId, weekId, questionId, onNavigate }) => {
  const [question, setQuestion] = useState<StudentQuestionDetail | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [language, setLanguage] = useState<SupportedLanguage>('python');
  const [codeByLang, setCodeByLang] = useState<Record<SupportedLanguage, string>>({
    ...STARTER_CODE,
  });
  const [stdin, setStdin] = useState('');

  const [isRunning, setIsRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [execResult, setExecResult] = useState<ExecutionResponse | null>(null);

  const [isSaving, setIsSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const loadQuestion = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    setExecResult(null);
    setRunError(null);
    setSaveMessage(null);
    setSaveError(null);
    try {
      const data = await getStudentQuestionDetailApi(labId, weekId, questionId);
      setQuestion(data);

      // Pre-fill stdin with the first sample test case if present
      if (data.sample_test_cases.length > 0) {
        setStdin(data.sample_test_cases[0].input_data);
      } else if (data.sample_input) {
        setStdin(data.sample_input);
      } else {
        setStdin('');
      }

      // Reset starter code, or load latest submission for this question
      const nextCodeByLang = { ...STARTER_CODE };
      if (data.submissions.length > 0) {
        const latest = data.submissions[0];
        const lang = latest.language as SupportedLanguage;
        if (lang === 'python' || lang === 'java' || lang === 'cpp') {
          setLanguage(lang);
          nextCodeByLang[lang] = latest.source_code;
        }
      }
      setCodeByLang(nextCodeByLang);
    } catch (err) {
      setError(extractApiError(err, 'Unable to load question.'));
    } finally {
      setIsLoading(false);
    }
  }, [labId, weekId, questionId]);

  useEffect(() => {
    loadQuestion();
  }, [loadQuestion]);

  const currentCode = codeByLang[language];

  const handleRunCode = async () => {
    setRunError(null);
    setSaveMessage(null);
    setIsRunning(true);
    try {
      const result = await executeCodeApi({
        language,
        code: currentCode,
        stdin,
      });
      setExecResult(result);
    } catch (err) {
      setRunError(extractApiError(err, 'Code execution failed.'));
    } finally {
      setIsRunning(false);
    }
  };

  const handleSaveSubmission = async () => {
    setSaveError(null);
    setSaveMessage(null);
    if (!currentCode.trim()) {
      setSaveError('Cannot save empty code.');
      return;
    }

    setIsSaving(true);
    try {
      const submissionStatus = execResult
        ? execResult.success
          ? 'completed'
          : 'error'
        : 'saved';
      const saved = await saveStudentSubmissionApi(labId, weekId, questionId, {
        language,
        source_code: currentCode,
        status: submissionStatus,
        execution_result: execResult
          ? (execResult as unknown as Record<string, unknown>)
          : null,
      });
      setQuestion((prev) =>
        prev
          ? {
              ...prev,
              submissions: [saved, ...prev.submissions],
            }
          : prev
      );
      setSaveMessage('Submission saved successfully.');
    } catch (err) {
      setSaveError(extractApiError(err, 'Could not save submission.'));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <section className="portal-section">
      {isLoading ? (
        <p className="loading-text">Loading question...</p>
      ) : error ? (
        <>
          <div className="detail-top-bar">
            <button
              type="button"
              className="link-button"
              onClick={() => onNavigate(`/student/labs/${labId}/weeks/${weekId}`)}
            >
              &larr; Back to Week
            </button>
          </div>
          <div className="alert alert-error" role="alert">
            {error}
          </div>
        </>
      ) : question ? (
        <div className="section-stack">
          <div className="editor-top-bar">
            <button
              type="button"
              className="link-button"
              onClick={() => onNavigate(`/student/labs/${labId}/weeks/${weekId}`)}
            >
              &larr; Week {formatWeekNum(question.week_number)} &middot;{' '}
              {question.week_title}
            </button>
            <span className="muted-text">
              Question {question.question_index} of {question.total_questions}
            </span>
          </div>

          <div className="problem-block">
            <div className="lab-detail-header">
              <h1>{question.title.toUpperCase()}</h1>
              <span className="join-code-badge">{question.points} pts</span>
            </div>
            <p className="pre-wrap-text problem-statement">
              {question.problem_statement}
            </p>

            {question.input_format && (
              <div className="problem-meta-block">
                <strong>Input format</strong>
                <p className="pre-wrap-text">{question.input_format}</p>
              </div>
            )}

            {question.output_format && (
              <div className="problem-meta-block">
                <strong>Output format</strong>
                <p className="pre-wrap-text">{question.output_format}</p>
              </div>
            )}

            {question.constraints_text && (
              <div className="problem-meta-block">
                <strong>Constraints</strong>
                <p className="pre-wrap-text">{question.constraints_text}</p>
              </div>
            )}

            {question.sample_test_cases.length > 0 && (
              <div className="sample-cases-grid">
                {question.sample_test_cases.map((tc, idx) => (
                  <div key={tc.id} className="sample-case-pair">
                    <div>
                      <span className="sample-label">
                        Sample input{question.sample_test_cases.length > 1 ? ` ${idx + 1}` : ''}
                      </span>
                      <pre className="code-block">{tc.input_data || '(empty)'}</pre>
                    </div>
                    <div>
                      <span className="sample-label">
                        Sample output{question.sample_test_cases.length > 1 ? ` ${idx + 1}` : ''}
                      </span>
                      <pre className="code-block">{tc.expected_output}</pre>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="ide-split">
            <div className="ide-pane">
              <div className="ide-pane-header">
                <span>Code Editor</span>
                <select
                  aria-label="Programming language"
                  value={language}
                  onChange={(e) =>
                    setLanguage(e.target.value as SupportedLanguage)
                  }
                  className="lang-select"
                >
                  <option value="python">Python 3.11</option>
                  <option value="java">Java 17</option>
                  <option value="cpp">C++ (GCC)</option>
                </select>
              </div>

              <div className="monaco-wrap">
                <Editor
                  height="320px"
                  language={language}
                  value={currentCode}
                  onChange={(val) =>
                    setCodeByLang((prev) => ({
                      ...prev,
                      [language]: val ?? '',
                    }))
                  }
                  options={{
                    minimap: { enabled: false },
                    fontSize: 13,
                    scrollBeyondLastLine: false,
                    automaticLayout: true,
                  }}
                />
              </div>

              <div className="stdin-box">
                <label htmlFor="custom-stdin">Program Input (stdin)</label>
                <textarea
                  id="custom-stdin"
                  rows={2}
                  value={stdin}
                  onChange={(e) => setStdin(e.target.value)}
                  placeholder="Enter stdin for Run Code..."
                />
              </div>
            </div>

            <div className="ide-pane">
              <div className="ide-pane-header">
                <span>Output</span>
                {execResult && (
                  <span
                    className={`status-pill ${
                      execResult.success
                        ? 'status-pill-published'
                        : 'status-pill-error'
                    }`}
                  >
                    {execResult.status} ({execResult.execution_time_ms} ms)
                  </span>
                )}
              </div>

              <div className="output-pane-body">
                {isRunning ? (
                  <p className="loading-text">Running code...</p>
                ) : runError ? (
                  <div className="alert alert-error" role="alert">
                    {runError}
                  </div>
                ) : execResult ? (
                  <div className="section-stack" style={{ gap: '12px' }}>
                    {execResult.stdout && (
                      <div>
                        <span className="sample-label">stdout</span>
                        <pre className="code-block">{execResult.stdout}</pre>
                      </div>
                    )}
                    {execResult.stderr && (
                      <div>
                        <span className="sample-label">stderr</span>
                        <pre className="code-block code-block-error">
                          {execResult.stderr}
                        </pre>
                      </div>
                    )}
                    {!execResult.stdout && !execResult.stderr && (
                      <p className="muted-text">
                        Program exited with code {execResult.exit_code} and no output.
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="muted-text">
                    Run output and execution results appear here.
                  </p>
                )}
              </div>
            </div>
          </div>

          {saveMessage && (
            <div className="alert alert-success" role="status">
              {saveMessage}
            </div>
          )}
          {saveError && (
            <div className="alert alert-error" role="alert">
              {saveError}
            </div>
          )}

          <div className="form-actions-between" style={{ flexWrap: 'wrap' }}>
            <div className="form-actions">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={isRunning || isSaving}
                onClick={handleRunCode}
              >
                {isRunning ? 'Running...' : 'Run Code'}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={isRunning || isSaving}
                onClick={handleSaveSubmission}
              >
                {isSaving ? 'Saving...' : 'Save Submission'}
              </button>
            </div>

            <div className="form-actions">
              {question.prev_question_id !== null && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() =>
                    onNavigate(
                      `/student/labs/${labId}/weeks/${weekId}/questions/${question.prev_question_id}`
                    )
                  }
                >
                  &larr; Previous
                </button>
              )}
              {question.next_question_id !== null && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() =>
                    onNavigate(
                      `/student/labs/${labId}/weeks/${weekId}/questions/${question.next_question_id}`
                    )
                  }
                >
                  Next Question &rarr;
                </button>
              )}
            </div>
          </div>

          {question.submissions.length > 0 && (
            <div className="subsection">
              <h2 className="subsection-title">
                Your Submissions ({question.submissions.length})
              </h2>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Submitted</th>
                      <th>Language</th>
                      <th>Status</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {question.submissions.map((sub) => (
                      <tr key={sub.id}>
                        <td>{formatDateTime(sub.submitted_at)}</td>
                        <td>{sub.language}</td>
                        <td>{sub.status}</td>
                        <td>
                          <button
                            type="button"
                            className="link-button"
                            onClick={() => {
                              const lang = sub.language as SupportedLanguage;
                              if (
                                lang === 'python' ||
                                lang === 'java' ||
                                lang === 'cpp'
                              ) {
                                setLanguage(lang);
                                setCodeByLang((prev) => ({
                                  ...prev,
                                  [lang]: sub.source_code,
                                }));
                              }
                            }}
                          >
                            Load in editor
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
};
