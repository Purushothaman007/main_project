import React, { useCallback, useEffect, useState } from 'react';
import {
  extractApiError,
  getAllStudentCatsApi,
  getStudentCatApi,
  getStudentCatsApi,
  startCatApi,
} from '../api/client';
import { ExamStart, FinishReason, StudentCat } from '../types/cat';
import { LANGUAGE_NAMES, SupportedLanguage } from '../types/weeklyLab';
import { formatDateTime, formatWeekNum } from '../utils/format';
import { EmptyBox, plural, RefreshButton } from './AdminShared';
import { MyReview } from './CodeReview';
import { ExamScreen } from './ExamScreen';
import { BackLink } from './PageHeader';
import { formatMarks } from './SubmissionScore';
import { ErrorAlert, useLoaded } from './TeacherWeekMarks';

const FINISH_TEXT: Record<FinishReason, string> = {
  student: 'You submitted this CAT.',
  time: 'The time was over, so your saved code was submitted.',
  switches: 'You left the exam screen too many times, so your saved code was submitted.',
  teacher: 'Your teacher ended the CAT, and your saved code was submitted.',
};

const statusOf = (cat: StudentCat): { label: string; isGood: boolean } => {
  if (cat.result) {
    return {
      label: `Mark: ${formatMarks(cat.result.final_mark)} / ${cat.max_total}`,
      isGood: true,
    };
  }
  if (cat.attempt === 'finished') return { label: 'Submitted', isGood: true };
  if (cat.attempt === 'active') return { label: 'Continue', isGood: true };
  if (cat.state === 'open') return { label: 'Open now', isGood: true };
  return { label: cat.state === 'upcoming' ? 'Not open yet' : 'Missed', isGood: false };
};

/** CATs of all labs, also used by the dashboard and the progress page. */
export const useMyCats = () =>
  useLoaded(getAllStudentCatsApi, 'Unable to load your CATs.', 'student-cats');

/** Still to come, or the student can write it now. */
export const isCurrentCat = (cat: StudentCat): boolean =>
  cat.attempt === 'active' || (cat.attempt === 'none' && cat.state !== 'closed');

/** The current CATs by start time, then the others with the newest first. */
export const splitCats = (cats: StudentCat[]): { current: StudentCat[]; past: StudentCat[] } => {
  const byStart = [...cats].sort((a, b) =>
    a.settings.starts_at.localeCompare(b.settings.starts_at)
  );
  return {
    current: byStart.filter(isCurrentCat),
    past: byStart.filter((cat) => !isCurrentCat(cat)).reverse(),
  };
};

export const CatList: React.FC<{
  cats: StudentCat[];
  /** The page of one lab does not repeat its name in every row. */
  showLab?: boolean;
  onNavigate: (path: string) => void;
}> = ({ cats, showLab = true, onNavigate }) => (
  <div className="lab-list">
    {cats.map((cat) => {
      const status = statusOf(cat);
      const { starts_at, ends_at, duration_minutes } = cat.settings;
      const facts = [
        `${formatDateTime(starts_at)} to ${formatDateTime(ends_at)}`,
        duration_minutes === null ? 'Time until the end' : `${duration_minutes} minutes`,
        plural(cat.question_count, 'question'),
        plural(cat.max_total, 'mark'),
      ];
      return (
        <button
          key={cat.id}
          type="button"
          className="lab-list-item assignment-row"
          onClick={() => onNavigate(`/student/labs/${cat.lab_id}/cats/${cat.id}`)}
        >
          <span className="lab-list-main">
            <span className="lab-list-title">
              CAT {formatWeekNum(cat.week_number)} &middot; {cat.title}
            </span>
            {showLab && <span className="lab-list-teacher">{cat.lab_name}</span>}
            <span className="lab-list-desc">{facts.join(' · ')}</span>
          </span>
          <span className="lab-list-meta">
            <span
              className={`status-pill ${status.isGood ? 'status-pill-published' : 'status-pill-draft'}`}
            >
              {status.label}
            </span>
          </span>
        </button>
      );
    })}
  </div>
);

/** CATs inside the page of a lab. */
export const StudentCatsTab: React.FC<{
  labId: number;
  onNavigate: (path: string) => void;
}> = ({ labId, onNavigate }) => {
  const load = useCallback(() => getStudentCatsApi(labId), [labId]);
  const { data, error } = useLoaded(load, 'Unable to load the CATs.');

  if (!data) {
    return error ? (
      <ErrorAlert message={error} />
    ) : (
      <p className="loading-text">Loading CATs...</p>
    );
  }
  if (data.length === 0) {
    return (
      <div className="status-box">
        <p className="status-box-title">No CATs yet</p>
        <p className="status-box-text">Your teacher has not published a CAT for this lab.</p>
      </div>
    );
  }
  return <CatList cats={data} showLab={false} onNavigate={onNavigate} />;
};

/** Every CAT of the student's labs. */
export const StudentCats: React.FC<{ onNavigate: (path: string) => void }> = ({ onNavigate }) => {
  const { data, error, reload } = useMyCats();
  const { current, past } = splitCats(data ?? []);

  return (
    <section className="portal-section">
      <div className="section-header section-header-row">
        <div>
          <h1>CATs</h1>
          <p>Exams of all your labs. Marks appear when your teacher releases them.</p>
        </div>
        <RefreshButton onClick={reload} />
      </div>

      <ErrorAlert message={error} />

      {!data ? (
        !error && <p className="loading-text">Loading CATs...</p>
      ) : data.length === 0 ? (
        <EmptyBox>Your teachers have not published a CAT yet.</EmptyBox>
      ) : (
        <div className="section-stack">
          <div className="subsection">
            <h2 className="subsection-title">Open and upcoming</h2>
            {current.length === 0 ? (
              <p className="muted-text">No CAT is open or planned right now.</p>
            ) : (
              <CatList cats={current} onNavigate={onNavigate} />
            )}
          </div>
          {past.length > 0 && (
            <div className="subsection">
              <h2 className="subsection-title">Past</h2>
              <CatList cats={past} onNavigate={onNavigate} />
            </div>
          )}
        </div>
      )}
    </section>
  );
};

const Rules: React.FC<{ cat: StudentCat }> = ({ cat }) => {
  const { settings } = cat;
  const free = settings.free_switches;
  const limit = free + settings.reductions.length;
  return (
    <ul className="cat-rules">
      <li>
        {cat.question_count} {cat.question_count === 1 ? 'question' : 'questions'}, {cat.max_total}{' '}
        marks.{' '}
        {settings.duration_minutes === null
          ? 'You have until the end time.'
          : `You have ${settings.duration_minutes} minutes after you start, but not longer than the end time.`}
      </li>
      <li>
        Languages:{' '}
        {cat.allowed_languages.map((l) => LANGUAGE_NAMES[l as SupportedLanguage]).join(', ')}.
      </li>
      <li>
        The CAT runs in full screen. Leaving full screen, switching to another tab or window, and
        closing or reloading the page are all counted.
      </li>
      {free > 0 && (
        <li>
          The first {free === 1 ? 'time is only a warning' : `${free} times are only warnings`}.
        </li>
      )}
      {settings.reductions.length > 0 && (
        <li>
          After that your marks can be reduced:{' '}
          {settings.reductions.map((r, i) => `switch ${free + i + 1}: ${r}%`).join(', ')} of the
          total marks.
        </li>
      )}
      <li>Switch {limit + 1} submits your CAT automatically.</li>
      <li>
        Your code is saved while you write. When the time is over, the saved code is submitted.
      </li>
    </ul>
  );
};

/** Rules, start button and result of a CAT. The exam itself covers the whole screen. */
export const StudentCatPage: React.FC<{
  labId: number;
  catId: number;
  onNavigate: (path: string) => void;
}> = ({ labId, catId, onNavigate }) => {
  const load = useCallback(() => getStudentCatApi(labId, catId), [labId, catId]);
  const { data: cat, error, reload } = useLoaded(load, 'Unable to load the CAT.');
  const [exam, setExam] = useState<ExamStart | null>(null);
  const [isStarting, setIsStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const canFullscreen = document.fullscreenEnabled;

  // Show the start button when the CAT opens. Very long timeouts would overflow.
  const opensIn = cat?.state === 'upcoming' ? cat.opens_in_seconds : null;
  useEffect(() => {
    if (opensIn === null) return;
    const timer = window.setTimeout(reload, Math.min(opensIn + 1, 3600) * 1000);
    return () => window.clearTimeout(timer);
  }, [opensIn, cat, reload]);

  const handleStart = async () => {
    setStartError(null);
    setIsStarting(true);
    try {
      await document.documentElement.requestFullscreen();
      setExam(await startCatApi(labId, catId));
    } catch (err) {
      if (document.fullscreenElement) void document.exitFullscreen();
      setStartError(extractApiError(err, 'The CAT could not be started in full screen.'));
      reload();
    } finally {
      setIsStarting(false);
    }
  };

  const handleFinished = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    setExam(null);
    reload();
  }, [reload]);

  if (exam && cat) {
    return <ExamScreen labId={labId} cat={cat} start={exam} onFinished={handleFinished} />;
  }

  const canStart = cat && (cat.attempt === 'active' || (cat.attempt === 'none' && cat.state === 'open'));
  return (
    <section className="portal-section">
      <BackLink onClick={() => onNavigate(`/student/labs/${labId}`)}>Back to Lab</BackLink>
      <ErrorAlert message={error} />
      {!cat ? (
        !error && <p className="loading-text">Loading CAT...</p>
      ) : (
        <div className="section-stack">
          <div className="lab-detail-header">
            <div>
              <h1>
                CAT {formatWeekNum(cat.week_number)} &middot; {cat.title}
              </h1>
              <p className="muted-text">
                {formatDateTime(cat.settings.starts_at)} to {formatDateTime(cat.settings.ends_at)}
              </p>
            </div>
          </div>

          {cat.instructions && (
            <div className="status-box">
              <p className="status-box-text pre-wrap-text">{cat.instructions}</p>
            </div>
          )}

          {cat.attempt === 'finished' ? (
            <div className="status-box">
              <p className="status-box-title">
                {cat.finish_reason ? FINISH_TEXT[cat.finish_reason] : FINISH_TEXT.student}
              </p>
              {!cat.result && (
                <p className="status-box-text">
                  Your mark appears here when your teacher releases it.
                </p>
              )}
            </div>
          ) : (
            <div className="subsection">
              <h2 className="subsection-title">RULES</h2>
              <Rules cat={cat} />
            </div>
          )}

          {cat.result && (
            <div className="stats-grid">
              <div className="stat-box">
                <span className="stat-label">Final mark</span>
                <span className="stat-value">
                  {formatMarks(cat.result.final_mark)} / {cat.max_total}
                </span>
              </div>
              <div className="stat-box">
                <span className="stat-label">Score of your code</span>
                <span className="stat-value">{formatMarks(cat.result.score)}</span>
              </div>
              <div className="stat-box">
                <span className="stat-label">Times you left the screen</span>
                <span className="stat-value">{cat.switch_count}</span>
              </div>
            </div>
          )}

          {cat.attempt === 'finished' && <MyReview labId={labId} catId={catId} />}

          <ErrorAlert message={startError} />
          {canStart ? (
            canFullscreen ? (
              <div>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={isStarting}
                  onClick={handleStart}
                >
                  {isStarting
                    ? 'Opening...'
                    : cat.attempt === 'active'
                      ? 'Continue in Full Screen'
                      : 'Start in Full Screen'}
                </button>
              </div>
            ) : (
              <ErrorAlert message="This browser cannot show full screen. Use Chrome or Edge on a computer." />
            )
          ) : (
            cat.attempt === 'none' && (
              <p className="muted-text">
                {cat.state === 'upcoming'
                  ? 'The start button appears here when the CAT opens.'
                  : 'This CAT is over.'}
              </p>
            )
          )}
        </div>
      )}
    </section>
  );
};
