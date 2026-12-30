import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  examHeartbeatApi,
  extractApiError,
  finishCatApi,
  getApiErrorStatus,
  reportExamScreenApi,
} from '../api/client';
import { ExamStart, ExamState, LeaveKind, StudentCat } from '../types/cat';
import { formatTimeLeft, formatWeekNum } from '../utils/format';
import { Modal } from './Modal';
import { StudentQuestionEditorPage } from './StudentWeeklyViews';
import { ErrorAlert } from './TeacherWeekMarks';

const HEARTBEAT_MS = 20000;
const RETRY_MS = 3000;
/** A short loss of focus, such as a notification, is not counted. */
const FOCUS_GRACE_MS = 2000;
const LOW_TIME_SECONDS = 300;

const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

/** Asks Chrome and Edge to pass keys such as Alt+Tab to the page. Other browsers ignore it. */
const lockKeyboard = () => {
  const { keyboard } = navigator as Navigator & {
    keyboard?: { lock?: () => Promise<void>; unlock?: () => void };
  };
  keyboard?.lock?.().catch(() => {});
  return () => keyboard?.unlock?.();
};

/** What the next exit from the exam screen costs. */
const nextSwitchText = (state: ExamState): string => {
  const next = state.switch_count + 1;
  const index = next - state.free_switches - 1;
  if (index < 0) return 'You have not lost marks for this yet.';
  if (index < state.reductions.length) {
    return `Leaving again can reduce your marks by ${state.reductions[index]}% of the total.`;
  }
  return 'If you leave again, your CAT is submitted.';
};

export const ExamScreen: React.FC<{
  labId: number;
  cat: StudentCat;
  start: ExamStart;
  onFinished: () => void;
}> = ({ labId, cat, start, onFinished }) => {
  const catId = cat.id;
  const [state, setState] = useState<ExamState>(start);
  const [questionId, setQuestionId] = useState(start.questions[0]?.id ?? null);
  const [submitted, setSubmitted] = useState(
    () => new Set(start.questions.filter((q) => q.submitted).map((q) => q.id))
  );
  const [secondsLeft, setSecondsLeft] = useState(start.seconds_left);
  const [isAway, setIsAway] = useState(false);
  const [isConfirming, setIsConfirming] = useState(false);
  const [isFinishing, setIsFinishing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState(false);

  const saveNow = useRef<(() => Promise<void>) | null>(null);
  const stateRef = useRef<ExamState>(start);
  // The server's clock decides; this only counts down between its answers.
  const endsAt = useRef(performance.now() + start.seconds_left * 1000);
  const isOver = useRef(false);
  const awayRef = useRef(false);
  const reports = useRef<{ kind: LeaveKind | null; at: number }[]>([]);
  const isReporting = useRef(false);

  const end = useCallback(() => {
    if (isOver.current) return;
    isOver.current = true;
    onFinished();
  }, [onFinished]);

  const applyState = useCallback(
    (next: ExamState) => {
      stateRef.current = next;
      endsAt.current = performance.now() + next.seconds_left * 1000;
      setState(next);
      if (next.finished) end();
    },
    [end]
  );

  /** Saves unsaved code, but never holds the exam up for long. */
  const save = useCallback(
    () => Promise.race([saveNow.current?.().catch(() => {}) ?? Promise.resolve(), wait(5000)]),
    []
  );

  /** Sends reports one after another, and again until the server gets them. */
  const sendReports = useCallback(async () => {
    if (isReporting.current) return;
    isReporting.current = true;
    while (reports.current.length > 0 && !isOver.current) {
      const report = reports.current[0];
      try {
        const next = await reportExamScreenApi(
          labId,
          catId,
          report.kind && {
            kind: report.kind,
            seconds_ago: (performance.now() - report.at) / 1000,
          }
        );
        reports.current.shift();
        setIsOffline(false);
        if (next) applyState(next);
      } catch {
        setIsOffline(true);
        await wait(RETRY_MS);
      }
    }
    isReporting.current = false;
  }, [labId, catId, applyState]);

  const leave = useCallback(
    (kind: LeaveKind, at = performance.now()) => {
      if (awayRef.current || isOver.current) return;
      awayRef.current = true;
      setIsAway(true);
      reports.current.push({ kind, at });
      const { switch_count, free_switches, reductions } = stateRef.current;
      const isLast = switch_count >= free_switches + reductions.length;
      // This exit submits the CAT, so the newest code must arrive first.
      if (isLast && kind !== 'closed') void save().then(sendReports);
      else void sendReports();
    },
    [save, sendReports]
  );

  const comeBack = async () => {
    setError(null);
    try {
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
      lockKeyboard();
    } catch {
      setError('Full screen could not be opened. Click the button again.');
      return;
    }
    awayRef.current = false;
    setIsAway(false);
    reports.current.push({ kind: null, at: performance.now() });
    void sendReports();
  };

  // Notice every way of leaving the exam screen.
  useEffect(() => {
    let focusTimer = 0;
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') leave('tab');
    };
    const onFullscreen = () => {
      if (!document.fullscreenElement) leave('fullscreen');
    };
    const onBlur = () => {
      const at = performance.now();
      window.clearTimeout(focusTimer);
      focusTimer = window.setTimeout(() => {
        if (!document.hasFocus()) leave('window', at);
      }, FOCUS_GRACE_MS);
    };
    const onPageHide = () => leave('closed');

    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('fullscreenchange', onFullscreen);
    window.addEventListener('blur', onBlur);
    window.addEventListener('pagehide', onPageHide);
    const unlock = lockKeyboard();
    onVisibility();
    onFullscreen();
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('fullscreenchange', onFullscreen);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('pagehide', onPageHide);
      unlock();
    };
  }, [leave]);

  // The Back button would leave the exam, so it does nothing here.
  useEffect(() => {
    const path = window.location.pathname;
    window.history.pushState(null, '', path);
    const stay = (event: PopStateEvent) => {
      event.stopImmediatePropagation();
      window.history.pushState(null, '', path);
    };
    window.addEventListener('popstate', stay, true);
    return () => window.removeEventListener('popstate', stay, true);
  }, []);

  // The normal page is covered, so it must not be reachable with the Tab key.
  useEffect(() => {
    const root = document.getElementById('root');
    if (!root) return;
    root.inert = true;
    return () => {
      root.inert = false;
    };
  }, []);

  const finish = useCallback(async () => {
    setError(null);
    setIsFinishing(true);
    await save();
    // When the time is over the server submits by itself, so stop trying after a while.
    for (let attempt = 0; attempt < 5 && !isOver.current; attempt += 1) {
      try {
        applyState(await finishCatApi(labId, catId));
        break;
      } catch (err) {
        if (getApiErrorStatus(err) !== undefined || attempt === 4) {
          setError(extractApiError(err, 'The CAT could not be submitted. Try again.'));
          break;
        }
        await wait(RETRY_MS);
      }
    }
    setIsFinishing(false);
  }, [labId, catId, save, applyState]);

  // Count down, and submit when the time is over.
  const isTimeOver = secondsLeft <= 0;
  useEffect(() => {
    const timer = window.setInterval(
      () => setSecondsLeft((endsAt.current - performance.now()) / 1000),
      500
    );
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    if (isTimeOver) void finish();
  }, [isTimeOver, finish]);

  // Tell the server that the page is open, and learn about extra time or a stop.
  useEffect(() => {
    let cancelled = false;
    const beat = async () => {
      await save();
      try {
        const next = await examHeartbeatApi(labId, catId);
        if (cancelled) return;
        setIsOffline(false);
        applyState(next);
      } catch (err) {
        if (cancelled) return;
        if (getApiErrorStatus(err) === undefined) setIsOffline(true);
        else setError(extractApiError(err, 'The exam could not be checked.'));
      }
    };
    const timer = window.setInterval(beat, HEARTBEAT_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [labId, catId, save, applyState]);

  // The editor asks for the next or previous question with its normal address.
  const handleNavigate = useCallback((path: string) => {
    const id = path.match(/\/questions\/(\d+)$/)?.[1];
    if (id) setQuestionId(Number(id));
  }, []);

  // The countdown must not draw the editor again every time.
  const editor = useMemo(
    () =>
      questionId === null ? (
        <p className="muted-text">This CAT has no questions yet.</p>
      ) : (
        <StudentQuestionEditorPage
          labId={labId}
          weekId={catId}
          questionId={questionId}
          onNavigate={handleNavigate}
          exam={{
            saveNow,
            onSubmitted: (id) => setSubmitted((prev) => new Set(prev).add(id)),
          }}
        />
      ),
    [labId, catId, questionId, handleNavigate]
  );

  const unsent = start.questions.filter((q) => !submitted.has(q.id)).length;

  return createPortal(
    <div className="exam-shell">
      <header className="exam-header">
        <strong className="exam-title">
          CAT {formatWeekNum(cat.week_number)} &middot; {cat.title}
        </strong>
        <nav className="exam-questions" aria-label="Questions">
          {start.questions.map((q, index) => (
            <button
              key={q.id}
              type="button"
              className={`btn btn-sm ${q.id === questionId ? 'btn-primary' : 'btn-secondary'}`}
              aria-current={q.id === questionId ? 'true' : undefined}
              title={`${q.title} (${q.points} marks)${submitted.has(q.id) ? ', submitted' : ''}`}
              onClick={() => setQuestionId(q.id)}
            >
              Q{index + 1}
              {submitted.has(q.id) && ' ✓'}
            </button>
          ))}
        </nav>
        {isOffline && (
          <span className="exam-offline" role="alert">
            Connection lost. Keep writing, it reconnects by itself.
          </span>
        )}
        <span className="exam-switches" title={nextSwitchText(state)}>
          Switches: {state.switch_count}
        </span>
        <span
          className={`exam-timer ${secondsLeft < LOW_TIME_SECONDS ? 'is-low' : ''}`}
          role="timer"
          aria-label="Time left"
        >
          {formatTimeLeft(secondsLeft)}
        </span>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={isFinishing}
          onClick={() => setIsConfirming(true)}
        >
          {isFinishing ? 'Submitting...' : 'Finish CAT'}
        </button>
      </header>
      {error && !isAway && !isConfirming && <ErrorAlert message={error} />}

      <main className="portal-main-workspace">{editor}</main>

      {isAway && (
        <div className="exam-cover" role="alertdialog" aria-label="You left the exam screen">
          <div className="ws-state-card section-stack">
            <h2>You left the exam screen</h2>
            <p>
              This was recorded and your teacher can see it. Switches so far: {state.switch_count}.
            </p>
            <p>{nextSwitchText(state)}</p>
            <ErrorAlert message={error} />
            <div>
              <button type="button" className="btn btn-primary" autoFocus onClick={comeBack}>
                Return to the CAT
              </button>
            </div>
          </div>
        </div>
      )}

      {isConfirming && !isAway && (
        <Modal title="Finish the CAT?" onClose={() => setIsConfirming(false)}>
          <div className="form-stack">
            <ErrorAlert message={error} />
            <p>
              You cannot open it again after this.
              {unsent > 0 &&
                ` You have not pressed Save Submission for ${unsent} ${
                  unsent === 1 ? 'question' : 'questions'
                }. The code you wrote there is submitted as it is.`}
            </p>
            <div className="form-actions">
              <button
                type="button"
                className="btn btn-primary"
                disabled={isFinishing}
                onClick={() => void finish()}
              >
                {isFinishing ? 'Submitting...' : 'Submit and Finish'}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setIsConfirming(false)}
              >
                Keep Writing
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>,
    document.body
  );
};
