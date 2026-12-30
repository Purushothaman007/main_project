import React, { useCallback, useState } from 'react';
import { getStudentSubmissionsApi } from '../api/client';
import { addMarks, formatShare, formatWeekName } from '../utils/format';
import {
  FilterSelect,
  labOptions,
  MarkBars,
  plural,
  RefreshButton,
  StatCard,
} from './AdminShared';
import { assignmentState, useMyAssignments } from './StudentAssignments';
import { isCurrentCat, useMyCats } from './StudentCat';
import { SubmissionPages } from './SubmissionList';
import { ErrorAlert } from './TeacherWeekMarks';

/** Completed work, marks and all submissions of the student, for all labs or one. */
export const StudentProgress: React.FC<{ onNavigate: (path: string) => void }> = ({
  onNavigate,
}) => {
  const assignments = useMyAssignments();
  const myCats = useMyCats();
  const [labId, setLabId] = useState('');
  const [version, setVersion] = useState(0);
  const fetchPage = useCallback(
    (offset: number) => getStudentSubmissionsApi(offset, labId ? Number(labId) : undefined),
    // A new version loads the list again.
    [labId, version]
  );

  const error = assignments.error ?? myCats.error;
  const isLoading = !assignments.data || !myCats.data;
  const inLab = (item: { lab_id: number }) => !labId || item.lab_id === Number(labId);
  const labs = labOptions([...(assignments.data ?? []), ...(myCats.data ?? [])]);
  const weeks = (assignments.data ?? []).filter((w) => inLab(w) && assignmentState(w) !== null);
  const cats = (myCats.data ?? []).filter(inLab);
  const completed = weeks.filter((week) => assignmentState(week) === 'completed').length;
  const taken = cats.filter((cat) => cat.attempt !== 'none');
  const missed = cats.filter((cat) => cat.attempt === 'none' && !isCurrentCat(cat)).length;

  const marked = weeks
    .filter((week) => week.mark !== null)
    .map((week) => ({
      key: week.id,
      label: week.title,
      note: `${week.lab_name}, ${formatWeekName({ kind: 'lab', week_number: week.week_number })}`,
      mark: week.mark ?? 0,
      max: week.max_total,
    }));
  const released = cats.flatMap((cat) =>
    cat.result
      ? [
          {
            key: cat.id,
            label: cat.title,
            note: `${cat.lab_name}, ${formatWeekName({ kind: 'cat', week_number: cat.week_number })}`,
            mark: cat.result.final_mark,
            max: cat.max_total,
          },
        ]
      : []
  );
  const waiting = taken.length - released.length;
  const assignmentMarks = addMarks(marked);
  const catMarks = addMarks(released);

  return (
    <div className="section-stack">
      <section className="portal-section">
        <div className="section-header section-header-row">
          <div>
            <h1>My Progress</h1>
            <p>Completed work, marks and everything you submitted.</p>
          </div>
          <RefreshButton
            onClick={() => {
              assignments.reload();
              myCats.reload();
              setVersion((v) => v + 1);
            }}
          />
        </div>
        <ErrorAlert message={error} />
        {isLoading ? (
          !error && <p className="loading-text">Loading your progress...</p>
        ) : (
          <>
            {labs.length > 1 && (
              <div className="filter-bar">
                <FilterSelect
                  id="progress-lab"
                  label="Lab"
                  allLabel="All labs"
                  value={labId}
                  options={labs}
                  onChange={setLabId}
                />
              </div>
            )}
            <div className="stats-grid stats-grid-wide dashboard-stats dashboard-stats-4">
              <StatCard
                label="Assignments completed"
                value={`${completed} / ${weeks.length}`}
                note={
                  weeks.length > completed ? `${weeks.length - completed} pending` : undefined
                }
                onClick={() => onNavigate('/student/assignments')}
              />
              <StatCard
                label="Assignment marks"
                value={formatShare(assignmentMarks.mark, assignmentMarks.max)}
                note="of the assignments with a mark"
              />
              <StatCard
                label="CATs written"
                value={String(taken.length)}
                note={missed > 0 ? `${missed} missed` : undefined}
                onClick={() => onNavigate('/student/cats')}
              />
              <StatCard
                label="CAT marks"
                value={formatShare(catMarks.mark, catMarks.max)}
                note="of the CATs with released marks"
              />
            </div>
          </>
        )}
      </section>

      {!isLoading && (
        <div className="dashboard-charts dashboard-charts-even">
          <section className="portal-section subsection">
            <h2 className="subsection-title">Marks per assignment</h2>
            {marked.length === 0 ? (
              <p className="muted-text">Your marks appear here after you submit code.</p>
            ) : (
              <MarkBars items={marked} />
            )}
          </section>
          <section className="portal-section subsection">
            <h2 className="subsection-title">Marks per CAT</h2>
            {released.length > 0 && <MarkBars items={released} />}
            {(waiting > 0 || released.length === 0) && (
              <p className="muted-text">
                {waiting > 0
                  ? `The marks of ${plural(waiting, 'CAT')} are not released yet.`
                  : 'No CAT marks yet.'}
              </p>
            )}
          </section>
        </div>
      )}

      <section className="portal-section subsection">
        <h2 className="subsection-title">Submission history</h2>
        <p className="muted-text">
          Weekly assignments only, the newest first. Code of a CAT is not listed here.
        </p>
        <SubmissionPages
          area="student"
          fetchPage={fetchPage}
          emptyText="You have not submitted code yet."
          onNavigate={onNavigate}
        />
      </section>
    </div>
  );
};
