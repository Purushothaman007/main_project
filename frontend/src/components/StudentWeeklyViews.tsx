import Editor, { OnMount } from '@monaco-editor/react';
import { Code2, Play, Save, Terminal, X } from 'lucide-react';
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
  StudentSubmissionItem,
  StudentWeekDetail,
  StudentWeekSummary,
  SupportedLanguage,
} from '../types/weeklyLab';
import { AIHintChatbot } from './AIHintChatbot';
import { QuestionDescriptionPanel } from './QuestionDescriptionPanel';

const formatWeekNum = (num: number): string => String(num).padStart(2, '0');

const STARTER_CODE: Record<SupportedLanguage, string> = {
  python: '# Write your Python solution here\n',
  java: 'import java.util.*;\n\npublic class Main {\n    public static void main(String[] args) {\n        Scanner sc = new Scanner(System.in);\n        // Write your Java solution here\n    }\n}\n',
  cpp: '#include <iostream>\nusing namespace std;\n\nint main() {\n    // Write your C++ solution here\n    return 0;\n}\n',
};

/**
 * Applies client-side copy, cut, paste, and context menu restrictions
 * to a Weekly Assignment Monaco editor instance.
 * Note: Client-side restrictions are not foolproof security controls.
 */
const applyWeeklyAssignmentEditorRestrictions: OnMount = (editor, monaco) => {
  // 1. Override Monaco clipboard commands (Ctrl/Cmd + C, V, X)
  const noop = () => {};
  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyC, noop);
  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyV, noop);
  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyX, noop);

  // 2. Intercept matching keydown events before the browser fires native clipboard actions
  const keyDownDisposable = editor.onKeyDown((e) => {
    const hasPrimaryModifier = e.ctrlKey || e.metaKey;
    if (!hasPrimaryModifier || e.altKey) {
      return;
    }

    const isCopy = !e.shiftKey && e.keyCode === monaco.KeyCode.KeyC;
    const isCut = !e.shiftKey && e.keyCode === monaco.KeyCode.KeyX;
    const isPaste = e.keyCode === monaco.KeyCode.KeyV;

    if (isCopy || isCut || isPaste) {
      e.preventDefault();
      e.stopPropagation();
    }
  });

  // 3. Block native clipboard & context menu events inside the editor DOM node
  const domNode = editor.getDomNode();
  const blockEvent = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
  };

  if (domNode) {
    domNode.addEventListener('copy', blockEvent, true);
    domNode.addEventListener('cut', blockEvent, true);
    domNode.addEventListener('paste', blockEvent, true);
    domNode.addEventListener('contextmenu', blockEvent, true);
  }

  editor.onDidDispose(() => {
    keyDownDisposable.dispose();
    if (domNode) {
      domNode.removeEventListener('copy', blockEvent, true);
      domNode.removeEventListener('cut', blockEvent, true);
      domNode.removeEventListener('paste', blockEvent, true);
      domNode.removeEventListener('contextmenu', blockEvent, true);
    }
  });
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

  const handleLoadSubmission = (sub: StudentSubmissionItem) => {
    const lang = sub.language as SupportedLanguage;
    if (lang === 'python' || lang === 'java' || lang === 'cpp') {
      setLanguage(lang);
      setCodeByLang((prev) => ({
        ...prev,
        [lang]: sub.source_code,
      }));
    }
  };

  if (isLoading) {
    return (
      <div className="ws-state-shell">
        <p className="loading-text">Loading question workspace...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="ws-state-shell">
        <div className="ws-state-card">
          <div className="detail-top-bar">
            <button
              type="button"
              className="link-button"
              onClick={() =>
                onNavigate(`/student/labs/${labId}/weeks/${weekId}`)
              }
            >
              &larr; Back to Week
            </button>
          </div>
          <div className="alert alert-error" role="alert" style={{ marginBottom: 0 }}>
            {error}
          </div>
        </div>
      </div>
    );
  }

  if (!question) {
    return (
      <div className="ws-state-shell">
        <div className="ws-state-card">
          <p className="muted-text">Question not found.</p>
          <button
            type="button"
            className="link-button"
            style={{ marginTop: '8px' }}
            onClick={() => onNavigate(`/student/labs/${labId}/weeks/${weekId}`)}
          >
            &larr; Back to Week
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="ws-grid">
      {/* Left Panel — Question Description */}
      <QuestionDescriptionPanel
        key={question.id}
        question={question}
        onBackToWeek={() =>
          onNavigate(`/student/labs/${labId}/weeks/${weekId}`)
        }
        onNavigateQuestion={(nextId) =>
          onNavigate(
            `/student/labs/${labId}/weeks/${weekId}/questions/${nextId}`
          )
        }
        onLoadSubmission={handleLoadSubmission}
        onUseSampleInput={(sampleInput) => setStdin(sampleInput)}
      />

      {/* Center Panel — Code Editor */}
      <section className="ws-panel ws-panel-center" aria-label="Code editor">
        <div className="ws-panel-header ws-editor-toolbar">
          <div className="ws-editor-toolbar-left">
            <span className="ws-panel-title-inline">
              <Code2 size={14} aria-hidden="true" />
              <span>Code Editor</span>
            </span>
            <select
              aria-label="Programming language"
              value={language}
              onChange={(e) =>
                setLanguage(e.target.value as SupportedLanguage)
              }
              className="lang-select ws-lang-select"
            >
              <option value="python">Python 3.11</option>
              <option value="java">Java 17</option>
              <option value="cpp">C++ (GCC)</option>
            </select>
          </div>

          <div className="ws-editor-toolbar-actions">
            <button
              type="button"
              className="btn btn-secondary btn-sm ws-action-btn"
              disabled={isRunning || isSaving}
              onClick={handleRunCode}
            >
              <Play size={13} aria-hidden="true" />
              <span>{isRunning ? 'Running...' : 'Run Code'}</span>
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm ws-action-btn"
              disabled={isRunning || isSaving}
              onClick={handleSaveSubmission}
            >
              <Save size={13} aria-hidden="true" />
              <span>{isSaving ? 'Saving...' : 'Save Submission'}</span>
            </button>
          </div>
        </div>

        {(saveMessage || saveError) && (
          <div
            className={`ws-feedback-banner ${
              saveError ? 'is-error' : 'is-success'
            }`}
            role={saveError ? 'alert' : 'status'}
          >
            <span>{saveError ?? saveMessage}</span>
            <button
              type="button"
              className="ws-banner-close"
              aria-label="Dismiss notification"
              onClick={() => {
                setSaveMessage(null);
                setSaveError(null);
              }}
            >
              <X size={13} />
            </button>
          </div>
        )}

        <div className="ws-monaco-container">
          <Editor
            height="100%"
            language={language}
            value={currentCode}
            onMount={applyWeeklyAssignmentEditorRestrictions}
            onChange={(val) =>
              setCodeByLang((prev) => ({
                ...prev,
                [language]: val ?? '',
              }))
            }
            options={{
              minimap: { enabled: false },
              fontSize: 13,
              lineNumbersMinChars: 3,
              scrollBeyondLastLine: false,
              automaticLayout: true,
              contextmenu: false,
              padding: { top: 10, bottom: 10 },
            }}
          />
        </div>

        {/* Program Input (stdin) */}
        <div className="ws-io-stdin">
          <div className="ws-io-header">
            <label htmlFor="custom-stdin" className="ws-io-label">
              Program Input (stdin)
            </label>
          </div>
          <textarea
            id="custom-stdin"
            className="ws-stdin-textarea"
            rows={2}
            value={stdin}
            onChange={(e) => setStdin(e.target.value)}
            placeholder="Enter stdin for Run Code..."
          />
        </div>

        {/* Output panel */}
        <div className="ws-io-output">
          <div className="ws-io-header">
            <span className="ws-io-label-inline">
              <Terminal size={13} aria-hidden="true" />
              <span>Output</span>
            </span>
            {execResult && (
              <span
                className={`status-pill ws-status-pill-compact ${
                  execResult.success
                    ? 'status-pill-published'
                    : 'status-pill-error'
                }`}
              >
                {execResult.status} ({execResult.execution_time_ms} ms)
              </span>
            )}
          </div>

          <div className="ws-panel-scroll ws-output-body">
            {isRunning ? (
              <p className="loading-text">Running code...</p>
            ) : runError ? (
              <div className="alert alert-error ws-output-alert" role="alert">
                {runError}
              </div>
            ) : execResult ? (
              <div className="ws-output-stack">
                {execResult.stdout && (
                  <div>
                    <span className="ws-sample-label">stdout</span>
                    <pre className="ws-code-block">{execResult.stdout}</pre>
                  </div>
                )}
                {execResult.stderr && (
                  <div>
                    <span className="ws-sample-label">stderr</span>
                    <pre className="ws-code-block code-block-error">
                      {execResult.stderr}
                    </pre>
                  </div>
                )}
                {!execResult.stdout && !execResult.stderr && (
                  <p className="muted-text ws-empty-inline">
                    Program exited with code {execResult.exit_code} and no output.
                  </p>
                )}
              </div>
            ) : (
              <p className="muted-text ws-empty-inline">
                Run output and execution results appear here.
              </p>
            )}
          </div>
        </div>
      </section>

      {/* Right Panel — AI Hint Chatbot */}
      <AIHintChatbot
        questionId={question.id}
        questionTitle={question.title}
        language={language}
      />
    </div>
  );
};
