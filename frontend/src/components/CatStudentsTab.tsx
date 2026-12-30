import React, { useCallback, useEffect, useState } from 'react';
import {
  decideCatMarksApi,
  extractApiError,
  getCatOverviewApi,
  giveExtraTimeApi,
  ignoreSwitchApi,
  releaseCatMarksApi,
  stopCatApi,
} from '../api/client';
import { CatOverview, CatSettings, CatStudent, CatSwitch, MarkChoice } from '../types/cat';
import { TeacherWeekDetail } from '../types/weeklyLab';
import { downloadCsv, formatDateTime, formatTimeLeft, matchesSearch } from '../utils/format';
import { confirmAction } from './ConfirmDialog';
import { Modal } from './Modal';
import { formatMarks } from './SubmissionScore';
import { ErrorAlert, POLL_MS, SearchField, useLoaded } from './TeacherWeekMarks';

const LIVE_POLL_MS = 10000;

const SWITCH_NAMES: Record<CatSwitch['kind'], string> = {
  tab: 'Switched tab or minimized',
  window: 'Opened another window',
  fullscreen: 'Left full screen',
  closed: 'Closed or reloaded the page',
  disconnected: 'Connection lost',
};

const FINISH_NAMES = {
  student: 'Submitted',
  time: 'Time over',
  switches: 'Submitted: too many switches',
  teacher: 'Stopped by teacher',
} as const;

const statusText = (student: CatStudent): string => {
  if (student.status === 'absent') return 'Not started';
  if (student.status === 'finished') {
    return student.finish_reason ? FINISH_NAMES[student.finish_reason] : 'Submitted';
  }
  return `Writing, ${formatTimeLeft(student.seconds_left ?? 0)} left`;
};

const marksOrDash = (marks: number | null): string => (marks === null ? '—' : formatMarks(marks));

const awayTime = (item: CatSwitch): string => {
  if (!item.returned_at) return 'Has not returned';
  const seconds = (Date.parse(item.returned_at) - Date.parse(item.left_at)) / 1000;
  return seconds < 60 ? `${Math.round(seconds)} s` : formatTimeLeft(seconds);
};

type Run = (action: () => Promise<CatOverview>) => Promise<boolean>;

interface DialogProps {
  labId: number;
  weekId: number;
  run: Run;
  isBusy: boolean;
  error: string | null;
  onClose: () => void;
}

const SwitchesDialog: React.FC<DialogProps & { student: CatStudent }> = ({
  labId,
  weekId,
  run,
  isBusy,
  error,
  onClose,
  student,
}) => (
  <Modal title={`Switches of ${student.name}`} onClose={onClose}>
    <ErrorAlert message={error} />
    <p className="muted-text">
      {student.switch_count} counted, marks reduced by {student.reduction_percent}%. Ignore an entry
      if it was not the student&apos;s fault.
    </p>
    <div className="table-wrap modal-scroll">
      <table className="data-table">
        <thead>
          <tr>
            <th>Time</th>
            <th>What happened</th>
            <th>Away for</th>
            <th>Counts</th>
          </tr>
        </thead>
        <tbody>
          {student.switches.map((item) => (
            <tr key={item.id}>
              <td>{formatDateTime(item.left_at)}</td>
              <td>{SWITCH_NAMES[item.kind]}</td>
              <td>{awayTime(item)}</td>
              <td>
                <input
                  type="checkbox"
                  aria-label={`Count the switch at ${formatDateTime(item.left_at)}`}
                  checked={!item.ignored}
                  disabled={isBusy}
                  onChange={(e) =>
                    void run(() => ignoreSwitchApi(labId, weekId, item.id, !e.target.checked))
                  }
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  </Modal>
);

const ExtraTimeDialog: React.FC<DialogProps & { student: CatStudent | null }> = ({
  labId,
  weekId,
  run,
  isBusy,
  error,
  onClose,
  student,
}) => {
  const [minutes, setMinutes] = useState('10');
  const [reopen, setReopen] = useState(false);
  const isFinished = student?.status === 'finished';

  return (
    <Modal
      title={student ? `More time for ${student.name}` : 'More time for everyone'}
      onClose={onClose}
    >
      <form
        className="form-stack"
        onSubmit={async (e) => {
          e.preventDefault();
          const saved = await run(() =>
            giveExtraTimeApi(labId, weekId, {
              student_id: student?.student_id ?? null,
              minutes: Number(minutes),
              reopen,
            })
          );
          if (saved) onClose();
        }}
      >
        <ErrorAlert message={error} />
        <div className="field">
          <label htmlFor="extra-minutes">Minutes</label>
          <input
            id="extra-minutes"
            type="number"
            min={1}
            max={600}
            required
            value={minutes}
            disabled={isBusy}
            onChange={(e) => setMinutes(e.target.value)}
          />
        </div>
        {isFinished && (
          <p className="muted-text">
            This opens the CAT again for this student, for the minutes above. Their code is still
            there.
            {student.finish_reason === 'switches' &&
              ' Another switch submits it again, unless you ignore some of the earlier ones.'}
          </p>
        )}
        {!student && (
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={reopen}
              disabled={isBusy}
              onChange={(e) => setReopen(e.target.checked)}
            />
            <span>Also open it again for students whose time was over or who were stopped</span>
          </label>
        )}
        <div className="form-actions">
          <button type="submit" className="btn btn-primary" disabled={isBusy}>
            {isBusy ? 'Saving...' : isFinished ? 'Open Again' : 'Give Time'}
          </button>
        </div>
      </form>
    </Modal>
  );
};

const CustomMarkDialog: React.FC<DialogProps & { student: CatStudent; maxTotal: number }> = ({
  labId,
  weekId,
  run,
  isBusy,
  error,
  onClose,
  student,
  maxTotal,
}) => {
  const [mark, setMark] = useState(String(student.final_mark ?? student.reduced_score ?? ''));
  return (
    <Modal title={`Final mark of ${student.name}`} onClose={onClose}>
      <form
        className="form-stack"
        onSubmit={async (e) => {
          e.preventDefault();
          const saved = await run(() =>
            decideCatMarksApi(labId, weekId, {
              student_ids: [student.student_id],
              choice: 'custom',
              custom_mark: Number(mark),
            })
          );
          if (saved) onClose();
        }}
      >
        <ErrorAlert message={error} />
        <p className="muted-text">
          Score: {marksOrDash(student.score)} · After reduction:{' '}
          {marksOrDash(student.reduced_score)}
        </p>
        <div className="field">
          <label htmlFor="custom-mark">Final mark (out of {maxTotal})</label>
          <input
            id="custom-mark"
            type="number"
            min={0}
            max={maxTotal}
            step="0.01"
            required
            value={mark}
            disabled={isBusy}
            onChange={(e) => setMark(e.target.value)}
          />
        </div>
        <div className="form-actions">
          <button type="submit" className="btn btn-primary" disabled={isBusy}>
            {isBusy ? 'Saving...' : 'Save Mark'}
          </button>
        </div>
      </form>
    </Modal>
  );
};

type OpenDialog =
  | { kind: 'switches' | 'custom'; studentId: number }
  | { kind: 'time'; studentId: number | null }
  | null;

/** Live view of a CAT, and the final marks after it. */
export const CatStudentsTab: React.FC<{
  labId: number;
  week: TeacherWeekDetail;
  /** The end time changes when the CAT is stopped. */
  onSettings: (settings: CatSettings) => void;
}> = ({ labId, week, onSettings }) => {
  const weekId = week.id;
  const load = useCallback(() => getCatOverviewApi(labId, weekId), [labId, weekId]);
  const { data, error, reload, setData } = useLoaded(load, 'Unable to load the students.');
  const [search, setSearch] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<OpenDialog>(null);

  const isLive = data?.state === 'open' || data?.students.some((s) => s.status === 'active');
  const isScoring = (data?.pending_count ?? 0) > 0;
  useEffect(() => {
    if (isBusy || (!isLive && !isScoring && !error)) return;
    const timer = window.setTimeout(reload, isLive ? LIVE_POLL_MS : POLL_MS);
    return () => window.clearTimeout(timer);
  }, [data, error, isLive, isScoring, isBusy, reload]);

  const run: Run = async (action) => {
    setActionError(null);
    setIsBusy(true);
    try {
      const next = await action();
      setData(next);
      onSettings(next.settings);
      return true;
    } catch (err) {
      setActionError(extractApiError(err, 'Could not save the change.'));
      return false;
    } finally {
      setIsBusy(false);
    }
  };

  if (!data) {
    return error ? (
      <ErrorAlert message={error} />
    ) : (
      <p className="loading-text">Loading students...</p>
    );
  }

  const count = (status: CatStudent['status']) =>
    data.students.filter((s) => s.status === status).length;
  const students = data.students.filter((s) => matchesSearch(search, [s.roll_no, s.name, s.email]));
  const undecided = data.students.filter((s) => s.status === 'finished' && s.choice === null);
  const isReleased = data.settings.results_released;

  const openDialog = (next: OpenDialog) => {
    setActionError(null);
    setDialog(next);
  };
  const closeDialog = () => openDialog(null);

  const decide = (studentIds: number[], choice: MarkChoice | null) =>
    run(() => decideCatMarksApi(labId, weekId, { student_ids: studentIds, choice }));

  const handleStop = async () => {
    const isConfirmed = await confirmAction({
      title: 'Stop this CAT now?',
      message: 'The saved code of everyone who is still writing is submitted.',
      confirmLabel: 'Stop CAT',
      isDanger: true,
    });
    if (isConfirmed) await run(() => stopCatApi(labId, weekId));
  };

  const handleDownload = () =>
    downloadCsv(`${week.title.replace(/[^\p{L}\p{N}]+/gu, '-')}-marks.csv`, [
      [
        'Roll No',
        'Name',
        'Email',
        'Department',
        'Status',
        'Switches',
        'Reduction %',
        `Score (${data.max_total})`,
        'Score after reduction',
        'Final mark',
      ],
      ...students.map((s) => [
        s.roll_no,
        s.name,
        s.email,
        s.department,
        s.status === 'active' ? 'Writing' : statusText(s),
        s.switch_count,
        s.reduction_percent,
        s.score,
        s.reduced_score,
        s.final_mark,
      ]),
    ]);

  const dialogStudent = data.students.find((s) => s.student_id === dialog?.studentId);
  const dialogProps = { labId, weekId, run, isBusy, error: actionError, onClose: closeDialog };

  return (
    <>
      <ErrorAlert message={error ?? (dialog ? null : actionError)} />
      <div className="filter-bar">
        <SearchField value={search} onChange={setSearch} />
        <div className="filter-actions">
          {isLive && (
            <button
              type="button"
              className="btn btn-danger-outline"
              disabled={isBusy}
              onClick={handleStop}
            >
              Stop CAT
            </button>
          )}
          {data.students.some((s) => s.status !== 'absent') && (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={isBusy}
              onClick={() => openDialog({ kind: 'time', studentId: null })}
            >
              Give Time to Everyone
            </button>
          )}
          <button
            type="button"
            className="btn btn-secondary"
            disabled={students.length === 0}
            onClick={handleDownload}
          >
            Download CSV
          </button>
          <button
            type="button"
            className={`btn ${isReleased ? 'btn-secondary' : 'btn-primary'}`}
            disabled={isBusy || (!isReleased && (isLive || isScoring || undecided.length > 0))}
            title={
              isReleased
                ? 'Students can see their final marks'
                : 'Possible when the CAT is over and every final mark is decided'
            }
            onClick={() => void run(() => releaseCatMarksApi(labId, weekId, !isReleased))}
          >
            {isReleased ? 'Hide Marks from Students' : 'Release Marks to Students'}
          </button>
        </div>
      </div>

      <p className="table-note" role="status">
        {data.state === 'upcoming' && `Starts ${formatDateTime(data.settings.starts_at)}. `}
        {data.state === 'open' && `Open until ${formatDateTime(data.settings.ends_at)}. `}
        {data.state === 'closed' && 'The CAT is over. '}
        {count('active')} writing, {count('finished')} submitted, {count('absent')} not started.
        {isScoring && ` Scoring ${data.pending_count} submissions, marks may still change.`}
        {isReleased && ' Students can see their final marks.'}
      </p>

      {undecided.length > 0 && !isLive && (
        <div className="marks-bar">
          <span>
            {undecided.length} final {undecided.length === 1 ? 'mark is' : 'marks are'} not decided.
          </span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={isBusy}
            onClick={() => void decide(undecided.map((s) => s.student_id), 'reduced')}
          >
            Use Reduced Score for These
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={isBusy}
            onClick={() => void decide(undecided.map((s) => s.student_id), 'score')}
          >
            Use Full Score for These
          </button>
        </div>
      )}

      {students.length === 0 ? (
        <div className="status-box">
          <p className="status-box-text">
            {data.students.length === 0
              ? 'No students have joined this lab yet.'
              : 'No students match your search.'}
          </p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Roll No</th>
                <th>Name</th>
                <th>Status</th>
                <th>Switches</th>
                <th>Score ({data.max_total})</th>
                <th>After reduction</th>
                <th>Final mark</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {students.map((s) => (
                <tr key={s.student_id}>
                  <td>{s.roll_no ?? '—'}</td>
                  <td title={s.email}>{s.name}</td>
                  <td>
                    {statusText(s)}
                    {s.is_disconnected && (
                      <span className="status-pill status-pill-error cat-flag">Not connected</span>
                    )}
                  </td>
                  <td>
                    {s.switches.length === 0 ? (
                      '0'
                    ) : (
                      <button
                        type="button"
                        className="link-button"
                        aria-label={`Show the switches of ${s.name}`}
                        onClick={() => openDialog({ kind: 'switches', studentId: s.student_id })}
                      >
                        {s.switch_count}
                        {s.reduction_percent > 0 && ` (−${s.reduction_percent}%)`}
                        {s.switches.length > s.switch_count &&
                          ` · ${s.switches.length - s.switch_count} ignored`}
                      </button>
                    )}
                  </td>
                  <td>{marksOrDash(s.score)}</td>
                  <td>{marksOrDash(s.reduced_score)}</td>
                  <td>
                    <div className="score-cell">
                      <strong>{marksOrDash(s.final_mark)}</strong>
                      <select
                        aria-label={`Final mark of ${s.name}`}
                        className="lang-select"
                        value={s.choice ?? ''}
                        disabled={isBusy || s.status === 'active'}
                        onChange={(e) => {
                          const choice = e.target.value as MarkChoice | '';
                          if (choice === 'custom') {
                            openDialog({ kind: 'custom', studentId: s.student_id });
                          } else {
                            void decide([s.student_id], choice || null);
                          }
                        }}
                      >
                        <option value="">Not decided</option>
                        <option value="score">Full score</option>
                        <option value="reduced">Reduced score</option>
                        <option value="custom">Other mark</option>
                      </select>
                      {s.choice === 'custom' && (
                        <button
                          type="button"
                          className="link-button"
                          aria-label={`Change the mark of ${s.name}`}
                          onClick={() => openDialog({ kind: 'custom', studentId: s.student_id })}
                        >
                          Change
                        </button>
                      )}
                    </div>
                  </td>
                  <td>
                    {s.status !== 'absent' && (
                      <button
                        type="button"
                        className="link-button"
                        aria-label={`Give ${s.name} more time`}
                        disabled={isBusy}
                        onClick={() => openDialog({ kind: 'time', studentId: s.student_id })}
                      >
                        {s.status === 'finished' ? 'Open again' : 'Give time'}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {dialog?.kind === 'switches' && dialogStudent && (
        <SwitchesDialog {...dialogProps} student={dialogStudent} />
      )}
      {dialog?.kind === 'custom' && dialogStudent && (
        <CustomMarkDialog {...dialogProps} student={dialogStudent} maxTotal={data.max_total} />
      )}
      {dialog?.kind === 'time' && (
        <ExtraTimeDialog {...dialogProps} student={dialogStudent ?? null} />
      )}
    </>
  );
};
