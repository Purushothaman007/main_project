import Editor, { OnMount } from '@monaco-editor/react';
import {
  AlertCircle,
  CheckCircle2,
  Code2,
  Download,
  Loader2,
  Play,
  Save,
  Terminal,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  executeCodeApi,
  extractApiError,
  getStudentLabWeeksApi,
  getStudentQuestionDetailApi,
  getStudentWeekDetailApi,
  requestHintApi,
  saveStudentDraftApi,
  saveStudentDraftKeepalive,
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
import { AIHintChatbot, HintRequestPayload } from './AIHintChatbot';
import { PanelResizeHandle } from './PanelResizeHandle';
import { isBeingGraded } from './SubmissionScore';
import { QuestionDescriptionPanel } from './QuestionDescriptionPanel';
import { StudyMaterialsPanel } from './StudyMaterialsPanel';

const AUTOSAVE_DEBOUNCE_MS = 5000;
const SUPPORTED_LANGUAGES: SupportedLanguage[] = ['python', 'java', 'cpp'];

type DraftSaveStatus = 'idle' | 'unsaved' | 'saving' | 'saved' | 'error';

interface QueuedDraftSave {
  labId: number;
  weekId: number;
  questionId: number;
  language: SupportedLanguage;
  sourceCode: string;
}

const isSupportedLanguage = (lang: string): lang is SupportedLanguage =>
  lang === 'python' || lang === 'java' || lang === 'cpp';

const buildDraftKey = (
  labId: number,
  weekId: number,
  questionId: number,
  language: SupportedLanguage
): string => `${labId}:${weekId}:${questionId}:${language}`;

const formatSavedTime = (isoString: string): string => {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
};

const formatWeekNum = (num: number): string => String(num).padStart(2, '0');

const STARTER_CODE: Record<SupportedLanguage, string> = {
  python: '# Write your Python solution here\n',
  java: 'import java.util.*;\n\npublic class Main {\n    public static void main(String[] args) {\n        Scanner sc = new Scanner(System.in);\n        // Write your Java solution here\n    }\n}\n',
  cpp: '#include <iostream>\nusing namespace std;\n\nint main() {\n    // Write your C++ solution here\n    return 0;\n}\n',
};

/** Java files must be named after their public class, so read it from the code. */
const buildDownloadName = (
  title: string,
  language: SupportedLanguage,
  code: string
): string => {
  if (language === 'java') {
    const publicClass = code.match(
      /^\s*public\s+(?:(?:final|abstract)\s+)?class\s+([A-Za-z_$][\w$]*)/m
    );
    return `${publicClass?.[1] ?? 'Main'}.java`;
  }
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `${slug || 'solution'}.${language === 'python' ? 'py' : 'cpp'}`;
};

const downloadTextFile = (fileName: string, content: string) => {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/plain' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  // Give the browser time to start the download before the URL goes away.
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
};

const LAYOUT_STORAGE_KEY = 'student-workspace-layout';

interface WorkspaceLayout {
  isDescriptionMinimized: boolean;
  isHintMinimized: boolean;
  /** Hint panel width as a percentage of the workspace. */
  hintWidth: number;
}

const DEFAULT_LAYOUT: WorkspaceLayout = {
  isDescriptionMinimized: false,
  isHintMinimized: false,
  hintWidth: 29,
};

const loadWorkspaceLayout = (): WorkspaceLayout => {
  try {
    const saved = JSON.parse(localStorage.getItem(LAYOUT_STORAGE_KEY) ?? '{}');
    return {
      isDescriptionMinimized: saved.isDescriptionMinimized === true,
      isHintMinimized: saved.isHintMinimized === true,
      hintWidth:
        saved.hintWidth > 0 && saved.hintWidth < 100
          ? Number(saved.hintWidth)
          : DEFAULT_LAYOUT.hintWidth,
    };
  } catch {
    return DEFAULT_LAYOUT;
  }
};

/**
 * Applies client-side copy, cut, paste, and context menu restrictions
 * to a Weekly Assignment Monaco editor instance.
 * Note: Client-side restrictions are not foolproof security controls.
 *
 * Do not use editor.addCommand here: Monaco applies it to every editor on the
 * page, so it would also block copy and paste in the teacher's editors.
 */
const applyWeeklyAssignmentEditorRestrictions: OnMount = (editor, monaco) => {
  // 1. Stop the shortcuts before Monaco or the browser acts on them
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

  // 2. Block native clipboard & context menu events inside the editor DOM node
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
            <StudyMaterialsPanel
              id={`study-materials-student-week-${weekId}`}
              mode="student"
              labId={labId}
              weekId={weekId}
            />
          )}

          {(activeSection === 'all' || activeSection === 'questions') && (
            <div className="subsection">
              <h2 className="subsection-title">QUESTIONS</h2>
              {week.questions.length === 0 ? (
                <div className="status-box">
                  <p className="status-box-text">
                    No questions are open in this week right now.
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

  // Panel sizes, remembered in this browser across questions and visits
  const [layout, setLayout] = useState(loadWorkspaceLayout);
  const updateLayout = (changes: Partial<WorkspaceLayout>) =>
    setLayout((prev) => ({ ...prev, ...changes }));

  useEffect(() => {
    try {
      localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(layout));
    } catch {
      // Storage may be blocked or full; the layout still works for this visit.
    }
  }, [layout]);

  // Draft autosave status & race-free refs
  const [draftStatus, setDraftStatus] = useState<DraftSaveStatus>('idle');
  const [draftError, setDraftError] = useState<string | null>(null);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);

  const isInitializedRef = useRef(false);
  const loadRequestIdRef = useRef(0);
  const currentContextRef = useRef({ labId, weekId, questionId });
  const languageRef = useRef<SupportedLanguage>('python');
  const codeByLangRef = useRef<Record<SupportedLanguage, string>>({
    ...STARTER_CODE,
  });
  const lastPersistedCodeRef = useRef<Record<SupportedLanguage, string>>({
    ...STARTER_CODE,
  });
  const dirtyByLangRef = useRef<Record<SupportedLanguage, boolean>>({
    python: false,
    java: false,
    cpp: false,
  });
  const debounceTimerRef = useRef<number | null>(null);
  const inFlightPromisesRef = useRef<Map<string, Promise<void>>>(new Map());
  const queuedDraftsRef = useRef<Map<string, QueuedDraftSave>>(new Map());
  const generationRef = useRef<Map<string, number>>(new Map());
  const keepaliveSentRef = useRef<Map<string, string>>(new Map());

  const clearDebounceTimer = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  }, []);

  const getGeneration = (key: string): number => generationRef.current.get(key) ?? 0;

  const bumpGeneration = (key: string): number => {
    const next = getGeneration(key) + 1;
    generationRef.current.set(key, next);
    return next;
  };

  /**
   * Serializes draft save requests per (lab, week, question, language) so an
   * older request can never arrive at the server and overwrite newer code.
   */
  const enqueueDraftSave = useCallback((snapshot: QueuedDraftSave) => {
    const key = buildDraftKey(
      snapshot.labId,
      snapshot.weekId,
      snapshot.questionId,
      snapshot.language
    );

    const isSameContext =
      currentContextRef.current.labId === snapshot.labId &&
      currentContextRef.current.weekId === snapshot.weekId &&
      currentContextRef.current.questionId === snapshot.questionId;

    // Skip duplicate save if nothing changed from the last persisted snapshot.
    if (
      isSameContext &&
      snapshot.sourceCode === lastPersistedCodeRef.current[snapshot.language] &&
      !dirtyByLangRef.current[snapshot.language]
    ) {
      return;
    }

    // If a save is already running for this key, overwrite any older queued snapshot.
    if (inFlightPromisesRef.current.has(key)) {
      queuedDraftsRef.current.set(key, snapshot);
      return;
    }

    const startGeneration = getGeneration(key);

    if (isSameContext) {
      setDraftStatus('saving');
      setDraftError(null);
    }

    const runLoop = async () => {
      let next: QueuedDraftSave | undefined = snapshot;
      let lastAttemptedCode: string | null = null;

      while (next) {
        if (getGeneration(key) !== startGeneration) {
          break;
        }
        if (lastAttemptedCode !== null && next.sourceCode === lastAttemptedCode) {
          next = queuedDraftsRef.current.get(key);
          queuedDraftsRef.current.delete(key);
          continue;
        }

        const currentAttempt = next;
        lastAttemptedCode = currentAttempt.sourceCode;

        try {
          const saved = await saveStudentDraftApi(
            currentAttempt.labId,
            currentAttempt.weekId,
            currentAttempt.questionId,
            {
              language: currentAttempt.language,
              source_code: currentAttempt.sourceCode,
            }
          );

          const stillCurrentQuestion =
            currentContextRef.current.labId === currentAttempt.labId &&
            currentContextRef.current.weekId === currentAttempt.weekId &&
            currentContextRef.current.questionId === currentAttempt.questionId;

          if (stillCurrentQuestion && getGeneration(key) === startGeneration) {
            lastPersistedCodeRef.current[currentAttempt.language] =
              saved.source_code;
            keepaliveSentRef.current.delete(key);

            const hasNewerLocalEdit =
              codeByLangRef.current[currentAttempt.language] !==
              saved.source_code;
            dirtyByLangRef.current[currentAttempt.language] = hasNewerLocalEdit;

            setQuestion((prev) => {
              if (!prev || prev.id !== currentAttempt.questionId) return prev;
              const filtered = (prev.drafts ?? []).filter(
                (d) => d.language !== saved.language
              );
              return {
                ...prev,
                drafts: [saved, ...filtered],
              };
            });

            const hasQueued = queuedDraftsRef.current.has(key);
            if (!hasQueued && !hasNewerLocalEdit) {
              setLastSavedAt(saved.updated_at);
              setDraftError(null);
              setDraftStatus('saved');
            } else if (!hasQueued && hasNewerLocalEdit) {
              setDraftStatus('unsaved');
            }
          }
        } catch (err) {
          const stillCurrentQuestion =
            currentContextRef.current.labId === currentAttempt.labId &&
            currentContextRef.current.weekId === currentAttempt.weekId &&
            currentContextRef.current.questionId === currentAttempt.questionId;

          if (stillCurrentQuestion && getGeneration(key) === startGeneration) {
            dirtyByLangRef.current[currentAttempt.language] = true;
            setDraftError(extractApiError(err, 'Could not save draft.'));
            setDraftStatus('error');
          }
          // Preserve queued state on failure without tight retry loops.
          break;
        }

        const pending = queuedDraftsRef.current.get(key);
        queuedDraftsRef.current.delete(key);
        next = pending;
      }
    };

    const promise = runLoop().finally(() => {
      inFlightPromisesRef.current.delete(key);
    });
    inFlightPromisesRef.current.set(key, promise);
  }, []);

  /**
   * Flushes all dirty languages for the current question using keepalive fetch.
   * Returns true if every dirty draft fits inside keepalive limits (or none dirty).
   */
  const flushDirtyDraftsKeepalive = useCallback((): boolean => {
    clearDebounceTimer();
    if (!isInitializedRef.current) return true;

    const ctx = currentContextRef.current;
    let allQueued = true;

    for (const lang of SUPPORTED_LANGUAGES) {
      if (!dirtyByLangRef.current[lang]) continue;
      const code = codeByLangRef.current[lang];
      if (code === lastPersistedCodeRef.current[lang]) {
        dirtyByLangRef.current[lang] = false;
        continue;
      }

      const key = buildDraftKey(ctx.labId, ctx.weekId, ctx.questionId, lang);
      if (keepaliveSentRef.current.get(key) === code) {
        continue;
      }

      const sent = saveStudentDraftKeepalive(ctx.labId, ctx.weekId, ctx.questionId, {
        language: lang,
        source_code: code,
      });
      if (sent) {
        keepaliveSentRef.current.set(key, code);
      } else {
        allQueued = false;
      }
    }

    return allQueued;
  }, [clearDebounceTimer]);

  const scheduleAutosave = useCallback(
    (lang: SupportedLanguage, code: string) => {
      clearDebounceTimer();
      const ctx = currentContextRef.current;
      debounceTimerRef.current = window.setTimeout(() => {
        debounceTimerRef.current = null;
        if (!isInitializedRef.current) return;
        if (!dirtyByLangRef.current[lang]) return;
        enqueueDraftSave({
          labId: ctx.labId,
          weekId: ctx.weekId,
          questionId: ctx.questionId,
          language: lang,
          sourceCode: code,
        });
      }, AUTOSAVE_DEBOUNCE_MS);
    },
    [clearDebounceTimer, enqueueDraftSave]
  );

  const loadQuestion = useCallback(async () => {
    const requestId = ++loadRequestIdRef.current;
    isInitializedRef.current = false;
    clearDebounceTimer();
    currentContextRef.current = { labId, weekId, questionId };

    setIsLoading(true);
    setError(null);
    setExecResult(null);
    setRunError(null);
    setSaveMessage(null);
    setSaveError(null);
    setDraftStatus('idle');
    setDraftError(null);
    setLastSavedAt(null);

    try {
      const data = await getStudentQuestionDetailApi(labId, weekId, questionId);
      // Ignore stale responses if the student navigated to another question.
      if (requestId !== loadRequestIdRef.current) return;

      setQuestion(data);

      // Pre-fill stdin with the first sample test case if present
      if (data.sample_test_cases.length > 0) {
        setStdin(data.sample_test_cases[0].input_data);
      } else if (data.sample_input) {
        setStdin(data.sample_input);
      } else {
        setStdin('');
      }

      // Restore priority: latest draft > latest final submission > starter code.
      const nextCodeByLang: Record<SupportedLanguage, string> = {
        ...STARTER_CODE,
      };
      const nextPersisted: Record<SupportedLanguage, string> = {
        ...STARTER_CODE,
      };
      const submissionTimeByLang: Partial<Record<SupportedLanguage, number>> = {};

      let latestSubmissionLang: SupportedLanguage | null = null;
      let latestSubmissionTime = -Infinity;

      for (const sub of data.submissions) {
        if (!isSupportedLanguage(sub.language)) continue;
        if (submissionTimeByLang[sub.language] !== undefined) continue;
        const ts = new Date(sub.submitted_at).getTime();
        const safeTs = Number.isNaN(ts) ? 0 : ts;
        submissionTimeByLang[sub.language] = safeTs;
        nextCodeByLang[sub.language] = sub.source_code;
        nextPersisted[sub.language] = sub.source_code;
        if (safeTs > latestSubmissionTime) {
          latestSubmissionTime = safeTs;
          latestSubmissionLang = sub.language;
        }
      }

      let latestDraftLang: SupportedLanguage | null = null;
      let latestDraftTime = -Infinity;
      let latestDraftUpdatedAt: string | null = null;
      const seenDraftLangs = new Set<SupportedLanguage>();

      for (const draft of data.drafts ?? []) {
        if (!isSupportedLanguage(draft.language)) continue;
        if (seenDraftLangs.has(draft.language)) continue;
        seenDraftLangs.add(draft.language);

        const ts = new Date(draft.updated_at).getTime();
        const safeTs = Number.isNaN(ts) ? 0 : ts;
        const subTs = submissionTimeByLang[draft.language];

        if (subTs === undefined || safeTs >= subTs) {
          nextCodeByLang[draft.language] = draft.source_code;
          nextPersisted[draft.language] = draft.source_code;
          if (safeTs > latestDraftTime) {
            latestDraftTime = safeTs;
            latestDraftLang = draft.language;
            latestDraftUpdatedAt = draft.updated_at;
          }
        }
      }

      let initialLang: SupportedLanguage = 'python';
      if (
        latestDraftLang !== null &&
        (latestSubmissionLang === null || latestDraftTime >= latestSubmissionTime)
      ) {
        initialLang = latestDraftLang;
      } else if (latestSubmissionLang !== null) {
        initialLang = latestSubmissionLang;
      }

      languageRef.current = initialLang;
      codeByLangRef.current = nextCodeByLang;
      lastPersistedCodeRef.current = nextPersisted;
      dirtyByLangRef.current = { python: false, java: false, cpp: false };
      keepaliveSentRef.current.clear();

      setLanguage(initialLang);
      setCodeByLang(nextCodeByLang);

      if (latestDraftUpdatedAt !== null) {
        setLastSavedAt(latestDraftUpdatedAt);
        setDraftStatus('saved');
      } else {
        setLastSavedAt(null);
        setDraftStatus('idle');
      }

      isInitializedRef.current = true;
    } catch (err) {
      if (requestId !== loadRequestIdRef.current) return;
      setError(extractApiError(err, 'Unable to load question.'));
    } finally {
      if (requestId === loadRequestIdRef.current) {
        setIsLoading(false);
      }
    }
  }, [labId, weekId, questionId, clearDebounceTimer]);

  useEffect(() => {
    loadQuestion();
    return () => {
      // Flush any unsaved changes when leaving this question or unmounting.
      flushDirtyDraftsKeepalive();
    };
  }, [loadQuestion, flushDirtyDraftsKeepalive]);

  // Best-effort draft flush on page refresh / tab close.
  useEffect(() => {
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      const hasDirty = SUPPORTED_LANGUAGES.some(
        (lang) => dirtyByLangRef.current[lang]
      );
      if (!hasDirty) return;

      const flushed = flushDirtyDraftsKeepalive();
      if (!flushed) {
        event.preventDefault();
        event.returnValue = '';
      }
    };

    const handlePageHide = () => {
      flushDirtyDraftsKeepalive();
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [flushDirtyDraftsKeepalive]);

  const currentCode = codeByLang[language];

  const handleCodeChange = useCallback(
    (val: string | undefined) => {
      if (!isInitializedRef.current) return;
      const nextCode = val ?? '';
      const activeLang = languageRef.current;

      // Ignore no-op onChange events fired by Monaco on mount or language switch.
      if (nextCode === codeByLangRef.current[activeLang]) return;

      codeByLangRef.current = {
        ...codeByLangRef.current,
        [activeLang]: nextCode,
      };
      setCodeByLang(codeByLangRef.current);

      const ctx = currentContextRef.current;
      const key = buildDraftKey(ctx.labId, ctx.weekId, ctx.questionId, activeLang);
      keepaliveSentRef.current.delete(key);

      if (nextCode === lastPersistedCodeRef.current[activeLang]) {
        dirtyByLangRef.current[activeLang] = false;
        clearDebounceTimer();
        if (!inFlightPromisesRef.current.has(key)) {
          setDraftError(null);
          setDraftStatus(lastSavedAt ? 'saved' : 'idle');
        }
        return;
      }

      dirtyByLangRef.current[activeLang] = true;
      setDraftError(null);
      if (!inFlightPromisesRef.current.has(key)) {
        setDraftStatus('unsaved');
      }
      scheduleAutosave(activeLang, nextCode);
    },
    [clearDebounceTimer, lastSavedAt, scheduleAutosave]
  );

  const handleLanguageChange = (nextLang: SupportedLanguage) => {
    const prevLang = languageRef.current;
    if (nextLang === prevLang) return;

    clearDebounceTimer();
    if (isInitializedRef.current && dirtyByLangRef.current[prevLang]) {
      const ctx = currentContextRef.current;
      enqueueDraftSave({
        labId: ctx.labId,
        weekId: ctx.weekId,
        questionId: ctx.questionId,
        language: prevLang,
        sourceCode: codeByLangRef.current[prevLang],
      });
    }

    languageRef.current = nextLang;
    setLanguage(nextLang);
    setDraftError(null);
    if (dirtyByLangRef.current[nextLang]) {
      setDraftStatus('unsaved');
    } else if (lastSavedAt) {
      setDraftStatus('saved');
    } else {
      setDraftStatus('idle');
    }
  };

  const handleNavigateWithFlush = (path: string) => {
    flushDirtyDraftsKeepalive();
    onNavigate(path);
  };

  // Refresh submissions while any of them is being scored.
  const isGrading = question?.submissions.some(isBeingGraded) ?? false;
  useEffect(() => {
    if (!isGrading) return;
    let cancelled = false;
    let timer = 0;
    const poll = async () => {
      try {
        const data = await getStudentQuestionDetailApi(labId, weekId, questionId);
        if (cancelled) return;
        const updated = new Map(data.submissions.map((s) => [s.id, s]));
        // Only the scores are merged, so the editor and drafts are left alone.
        setQuestion((prev) =>
          prev && prev.id === data.id
            ? {
                ...prev,
                submissions: prev.submissions.map((s) => updated.get(s.id) ?? s),
              }
            : prev
        );
      } catch {
        // Keep trying; the submission itself is already saved.
      }
      if (!cancelled) timer = window.setTimeout(poll, 3000);
    };
    timer = window.setTimeout(poll, 3000);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isGrading, labId, weekId, questionId]);

  const handleRetryDraftSave = () => {
    const activeLang = languageRef.current;
    if (!dirtyByLangRef.current[activeLang]) return;
    clearDebounceTimer();
    const ctx = currentContextRef.current;
    enqueueDraftSave({
      labId: ctx.labId,
      weekId: ctx.weekId,
      questionId: ctx.questionId,
      language: activeLang,
      sourceCode: codeByLangRef.current[activeLang],
    });
  };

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

    const submitLang = language;
    const submitCode = currentCode;
    const key = buildDraftKey(labId, weekId, questionId, submitLang);

    // Stop any pending autosave and invalidate older queued drafts for this language.
    clearDebounceTimer();
    queuedDraftsRef.current.delete(key);
    bumpGeneration(key);

    setIsSaving(true);
    try {
      // Wait for any in-flight draft PUT to settle so it cannot arrive after POST
      // and resurrect a draft row that final submission deletes.
      const pendingDraft = inFlightPromisesRef.current.get(key);
      if (pendingDraft) {
        await pendingDraft.catch(() => {});
      }

      const submissionStatus = execResult
        ? execResult.success
          ? 'completed'
          : 'error'
        : 'saved';
      const saved = await saveStudentSubmissionApi(labId, weekId, questionId, {
        language: submitLang,
        source_code: submitCode,
        status: submissionStatus,
        execution_result: execResult
          ? (execResult as unknown as Record<string, unknown>)
          : null,
      });

      lastPersistedCodeRef.current[submitLang] = submitCode;
      keepaliveSentRef.current.delete(key);
      const hasNewerEdit = codeByLangRef.current[submitLang] !== submitCode;
      dirtyByLangRef.current[submitLang] = hasNewerEdit;

      setQuestion((prev) =>
        prev
          ? {
              ...prev,
              submissions: [saved, ...prev.submissions],
              drafts: (prev.drafts ?? []).filter(
                (d) => d.language !== submitLang
              ),
            }
          : prev
      );
      setLastSavedAt(saved.submitted_at);
      setDraftError(null);
      setDraftStatus(hasNewerEdit ? 'unsaved' : 'saved');
      setSaveMessage(
        saved.grading_status
          ? 'Submission saved. Your score will appear in the Submissions tab.'
          : 'Submission saved successfully.'
      );
    } catch (err) {
      setSaveError(extractApiError(err, 'Could not save submission.'));
    } finally {
      setIsSaving(false);
    }
  };

  const handleLoadSubmission = (sub: StudentSubmissionItem) => {
    const lang = sub.language;
    if (!isSupportedLanguage(lang)) return;

    clearDebounceTimer();
    languageRef.current = lang;
    codeByLangRef.current = {
      ...codeByLangRef.current,
      [lang]: sub.source_code,
    };
    setLanguage(lang);
    setCodeByLang(codeByLangRef.current);

    if (sub.source_code !== lastPersistedCodeRef.current[lang]) {
      dirtyByLangRef.current[lang] = true;
      setDraftError(null);
      setDraftStatus('unsaved');
      scheduleAutosave(lang, sub.source_code);
    } else {
      dirtyByLangRef.current[lang] = false;
      setDraftError(null);
      setDraftStatus(lastSavedAt ? 'saved' : 'idle');
    }
  };

  const handleRequestHint = useCallback(
    async (payload: HintRequestPayload): Promise<string> => {
      const priorMessages = payload.history
        .filter((m) => m.id !== 'welcome')
        .slice(0, -1);
      const userTurnCount = payload.history.filter((m) => m.role === 'user').length;
      const hintLevel = Math.min(3, Math.max(1, userTurnCount)) as 1 | 2 | 3;

      const problemParts = [
        `Title: ${payload.questionTitle}`,
        question?.problem_statement?.trim() || '',
        question?.input_format?.trim()
          ? `Input Format:\n${question.input_format.trim()}`
          : '',
        question?.output_format?.trim()
          ? `Output Format:\n${question.output_format.trim()}`
          : '',
        question?.constraints_text?.trim()
          ? `Constraints:\n${question.constraints_text.trim()}`
          : '',
        question?.sample_test_cases?.length
          ? `Sample Input:\n${question.sample_test_cases[0].input_data}\nSample Output:\n${question.sample_test_cases[0].expected_output}`
          : '',
      ].filter(Boolean);

      const response = await requestHintApi({
        language: payload.language,
        source_code: codeByLangRef.current[payload.language] ?? '',
        hint_level: hintLevel,
        student_message: payload.message,
        error_output: execResult?.stderr ?? '',
        conversation_history: priorMessages.slice(-6).map((m) => ({
          role: m.role,
          content: m.content,
        })),
        problem_statement: problemParts.join('\n\n').slice(0, 4000),
      });

      return response.message;
    },
    [execResult?.stderr, question]
  );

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
    <div
      className={`ws-grid ${
        layout.isDescriptionMinimized ? 'is-left-minimized' : ''
      } ${layout.isHintMinimized ? 'is-right-minimized' : ''}`}
      style={{ '--ws-hint-width': `${layout.hintWidth}%` } as React.CSSProperties}
    >
      {/* Left Panel — Question Description */}
      <QuestionDescriptionPanel
        key={question.id}
        question={question}
        onBackToWeek={() =>
          handleNavigateWithFlush(`/student/labs/${labId}/weeks/${weekId}`)
        }
        onNavigateQuestion={(nextId) =>
          handleNavigateWithFlush(
            `/student/labs/${labId}/weeks/${weekId}/questions/${nextId}`
          )
        }
        onLoadSubmission={handleLoadSubmission}
        onUseSampleInput={(sampleInput) => setStdin(sampleInput)}
        isMinimized={layout.isDescriptionMinimized}
        onMinimizedChange={(isDescriptionMinimized) =>
          updateLayout({ isDescriptionMinimized })
        }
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
                handleLanguageChange(e.target.value as SupportedLanguage)
              }
              className="lang-select ws-lang-select"
            >
              <option value="python">Python 3.11</option>
              <option value="java">Java 17</option>
              <option value="cpp">C++ (GCC)</option>
            </select>

            {draftStatus === 'saving' && (
              <span className="ws-draft-status is-saving" role="status" aria-live="polite">
                <Loader2 size={12} className="ws-spin" aria-hidden="true" />
                <span>Saving...</span>
              </span>
            )}
            {draftStatus === 'saved' && (
              <span
                className="ws-draft-status is-saved"
                role="status"
                aria-live="polite"
                title={
                  lastSavedAt
                    ? `Last saved at ${formatSavedTime(lastSavedAt)}`
                    : 'Draft saved'
                }
              >
                <CheckCircle2 size={12} aria-hidden="true" />
                <span>Saved</span>
              </span>
            )}
            {draftStatus === 'error' && (
              <button
                type="button"
                className="ws-draft-status is-error"
                onClick={handleRetryDraftSave}
                title={
                  draftError
                    ? `${draftError} Click to retry.`
                    : 'Draft save failed. Click to retry.'
                }
              >
                <AlertCircle size={12} aria-hidden="true" />
                <span>Save failed</span>
              </button>
            )}
            {draftStatus === 'unsaved' && (
              <span
                className="ws-draft-status is-unsaved"
                title="Changes will autosave after 5 seconds of inactivity"
              >
                Unsaved
              </span>
            )}
          </div>

          <div className="ws-editor-toolbar-actions">
            <button
              type="button"
              className="btn btn-secondary btn-sm ws-action-btn"
              onClick={() =>
                downloadTextFile(
                  buildDownloadName(question.title, language, currentCode),
                  currentCode
                )
              }
              title="Download code"
              aria-label="Download code"
            >
              <Download size={13} aria-hidden="true" />
              <span className="ws-download-label">Download</span>
            </button>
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
            onChange={handleCodeChange}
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

      {!layout.isHintMinimized && (
        <PanelResizeHandle
          label="Resize AI Assistant"
          width={layout.hintWidth}
          onResize={(hintWidth) => updateLayout({ hintWidth })}
          onReset={() => updateLayout({ hintWidth: DEFAULT_LAYOUT.hintWidth })}
        />
      )}

      {/* Right Panel — AI Hint Chatbot */}
      <AIHintChatbot
        questionId={question.id}
        questionTitle={question.title}
        language={language}
        onRequestHint={handleRequestHint}
        isMinimized={layout.isHintMinimized}
        onMinimizedChange={(isHintMinimized) => updateLayout({ isHintMinimized })}
      />
    </div>
  );
};
