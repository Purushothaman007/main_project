import React, { useCallback, useState } from 'react';
import { getStudentAssignmentsApi, getStudentLabWeeksApi } from '../api/client';
import { StudentWeekSummary } from '../types/weeklyLab';
import { formatWeekName, matchesSearch } from '../utils/format';
import {
  EmptyBox,
  FilterSelect,
  labOptions,
  plural,
  Progress,
  RefreshButton,
} from './AdminShared';
import { languageName } from './SubmissionList';
import { formatMarks } from './SubmissionScore';
import { ErrorAlert, SearchField, useLoaded } from './TeacherWeekMarks';

export type AssignmentFilter = 'pending' | 'completed';

/** null when no question is open, so there is nothing to do. */
export const assignmentState = (week: StudentWeekSummary): AssignmentFilter | null => {
  if (week.question_count === 0) return null;
  return week.answered_count < week.question_count ? 'pending' : 'completed';
};

const statusOf = (week: StudentWeekSummary): { label: string; pill: string } => {
  const state = assignmentState(week);
  if (state === null) return { label: 'No open questions', pill: 'draft' };
  if (state === 'completed') return { label: 'Completed', pill: 'published' };
  return week.answered_count > 0
    ? { label: 'In progress', pill: 'info' }
    : { label: 'Not started', pill: 'draft' };
};

/** Assignments of all labs, also used by the dashboard and the progress page. */
export const useMyAssignments = () =>
  useLoaded(getStudentAssignmentsApi, 'Unable to load your assignments.', 'student-assignments');

export const AssignmentList: React.FC<{
  weeks: StudentWeekSummary[];
  /** The page of one lab does not repeat its name in every row. */
  showLab?: boolean;
  onNavigate: (path: string) => void;
}> = ({ weeks, showLab = true, onNavigate }) => (
  <div className="lab-list">
    {weeks.map((week) => {
      const status = statusOf(week);
      const facts = [
        plural(week.question_count, 'question'),
        plural(week.max_total, 'mark'),
        week.allowed_languages.map(languageName).join(', '),
        `AI hints ${week.hints_enabled ? 'on' : 'off'}`,
        week.material_count > 0 && plural(week.material_count, 'study file'),
      ].filter(Boolean);
      return (
        <button
          key={week.id}
          type="button"
          className="lab-list-item assignment-row"
          onClick={() => onNavigate(`/student/labs/${week.lab_id}/weeks/${week.id}`)}
        >
          <span className="lab-list-main">
            <span className="lab-list-title">
              {formatWeekName({ kind: 'lab', week_number: week.week_number })} &middot; {week.title}
            </span>
            {showLab && <span className="lab-list-teacher">{week.lab_name}</span>}
            <span className="lab-list-desc">{facts.join(' · ')}</span>
          </span>
          <span className="lab-list-meta">
            {week.question_count > 0 && (
              <Progress
                value={week.answered_count}
                total={week.question_count}
                label="questions submitted"
              />
            )}
            {week.mark !== null && (
              <span className="lab-list-date">
                Mark: {formatMarks(week.mark)} / {week.max_total}
              </span>
            )}
            <span className={`status-pill status-pill-${status.pill}`}>{status.label}</span>
          </span>
        </button>
      );
    })}
  </div>
);

/** Published weeks inside the page of a lab. */
export const StudentLabWeeksTab: React.FC<{
  labId: number;
  onNavigate: (path: string) => void;
}> = ({ labId, onNavigate }) => {
  const load = useCallback(() => getStudentLabWeeksApi(labId), [labId]);
  const { data, error } = useLoaded(load, 'Unable to load lab weeks.', `student-weeks-${labId}`);

  if (!data) {
    return error ? (
      <ErrorAlert message={error} />
    ) : (
      <p className="loading-text">Loading weeks...</p>
    );
  }
  if (data.length === 0) {
    return (
      <div className="status-box">
        <p className="status-box-title">No weeks published yet</p>
        <p className="status-box-text">Your teacher has not published any weekly labs yet.</p>
      </div>
    );
  }
  return (
    <>
      <ErrorAlert message={error} />
      <AssignmentList weeks={data} showLab={false} onNavigate={onNavigate} />
    </>
  );
};

/** Every assignment of the student's labs. */
export const StudentAssignments: React.FC<{
  filter: AssignmentFilter | null;
  onNavigate: (path: string) => void;
}> = ({ filter, onNavigate }) => {
  const { data, error, reload } = useMyAssignments();
  const [search, setSearch] = useState('');
  const [labId, setLabId] = useState('');
  const weeks = data?.filter(
    (week) =>
      (!labId || week.lab_id === Number(labId)) &&
      (!filter || assignmentState(week) === filter) &&
      matchesSearch(search, [
        week.title,
        formatWeekName({ kind: 'lab', week_number: week.week_number }),
        week.lab_name,
      ])
  );

  return (
    <section className="portal-section">
      <div className="section-header section-header-row">
        <div>
          <h1>Assignments</h1>
          <p>
            Weekly assignments of all your labs. They stay open until your teacher closes them.
          </p>
        </div>
        <RefreshButton onClick={reload} />
      </div>

      <ErrorAlert message={error} />

      {!data || !weeks ? (
        !error && <p className="loading-text">Loading assignments...</p>
      ) : data.length === 0 ? (
        <EmptyBox>Your teachers have not published an assignment yet.</EmptyBox>
      ) : (
        <>
          <div className="filter-bar">
            <SearchField
              label="Search"
              placeholder="Title or lab"
              value={search}
              onChange={setSearch}
            />
            <FilterSelect
              id="assignment-lab"
              label="Lab"
              allLabel="All labs"
              value={labId}
              options={labOptions(data)}
              onChange={setLabId}
            />
            <FilterSelect
              id="assignment-status"
              label="Status"
              value={filter ?? ''}
              options={[
                { value: 'pending', label: 'Pending' },
                { value: 'completed', label: 'Completed' },
              ]}
              onChange={(value) => onNavigate(`/student/assignments${value ? `/${value}` : ''}`)}
            />
          </div>
          <p className="table-note" role="status">
            {weeks.length} of {plural(data.length, 'assignment')}
          </p>
          {weeks.length === 0 ? (
            <EmptyBox>
              {filter === 'pending' && !search && !labId
                ? 'You have completed every assignment.'
                : 'Nothing matches these filters.'}
            </EmptyBox>
          ) : (
            <AssignmentList weeks={weeks} onNavigate={onNavigate} />
          )}
        </>
      )}
    </section>
  );
};
