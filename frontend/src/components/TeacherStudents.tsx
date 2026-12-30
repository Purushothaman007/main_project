import React, { useCallback, useState } from 'react';
import {
  getTeacherStudentApi,
  getTeacherStudentsApi,
  getTeacherSubmissionsApi,
} from '../api/client';
import { StudentProgress, StudentWeekProgress } from '../types/progress';
import {
  downloadCsv,
  formatDate,
  formatDateTime,
  formatShare,
  formatWeekName,
  matchesSearch,
} from '../utils/format';
import {
  EmptyBox,
  FilterSelect,
  LabLink,
  labOptions,
  plural,
  Progress,
  RefreshButton,
  StatCard,
} from './AdminShared';
import { BackLink } from './PageHeader';
import { SubmissionPages } from './SubmissionList';
import { formatMarks } from './SubmissionScore';
import { ErrorAlert, SearchField, useLoaded } from './TeacherWeekMarks';

const pendingOf = (s: StudentProgress): number => s.assignment_count - s.completed_count;

const share = (mark: number, max: number): number => (max > 0 ? mark / max : 0);

const SORTS: Record<string, { label: string; compare: (a: StudentProgress, b: StudentProgress) => number }> = {
  pending: { label: 'Most pending work', compare: (a, b) => pendingOf(b) - pendingOf(a) },
  low: {
    label: 'Lowest assignment marks',
    compare: (a, b) =>
      share(a.assignment_mark, a.assignment_max) - share(b.assignment_mark, b.assignment_max),
  },
  high: {
    label: 'Highest assignment marks',
    compare: (a, b) =>
      share(b.assignment_mark, b.assignment_max) - share(a.assignment_mark, a.assignment_max),
  },
  inactive: {
    label: 'Longest without a submission',
    compare: (a, b) => (a.last_submitted_at ?? '').localeCompare(b.last_submitted_at ?? ''),
  },
};

export type StudentFilter = 'pending' | 'completed';

/** Every student of the teacher's labs, with completed work and marks. */
export const TeacherStudents: React.FC<{
  filter: StudentFilter | null;
  onNavigate: (path: string) => void;
}> = ({ filter, onNavigate }) => {
  const { data, error, reload } = useLoaded(
    getTeacherStudentsApi,
    'Unable to load the students.',
    'teacher-students'
  );
  const [search, setSearch] = useState('');
  const [labId, setLabId] = useState('');
  const [sort, setSort] = useState('');

  const matching = data?.filter(
    (s) =>
      (!labId || s.lab_id === Number(labId)) &&
      (!filter || (s.assignment_count > 0 && pendingOf(s) > 0 === (filter === 'pending'))) &&
      matchesSearch(search, [s.name, s.roll_no, s.email, s.department])
  );
  const students = matching && sort ? [...matching].sort(SORTS[sort].compare) : matching;

  const handleDownload = () =>
    downloadCsv('student-progress.csv', [
      [
        'Roll No',
        'Name',
        'Email',
        'Department',
        'Lab',
        'Assignments',
        'Completed',
        'Pending',
        'Assignment marks',
        'Out of',
        'CATs opened',
        'CATs taken',
        'CAT marks',
        'Out of',
        'Last submission',
      ],
      ...(students ?? []).map((s) => [
        s.roll_no,
        s.name,
        s.email,
        s.department,
        s.lab_name,
        s.assignment_count,
        s.completed_count,
        pendingOf(s),
        s.assignment_mark,
        s.assignment_max,
        s.cat_count,
        s.cats_taken,
        s.cat_mark,
        s.cat_max,
        s.last_submitted_at ? formatDateTime(s.last_submitted_at, true) : null,
      ]),
    ]);

  return (
    <section className="portal-section">
      <div className="section-header section-header-row">
        <div>
          <h1>Students</h1>
          <p>
            Progress of every student in your labs. An assignment is completed when all its
            questions are submitted.
          </p>
        </div>
        <div className="header-actions">
          <RefreshButton onClick={reload} />
          <button
            type="button"
            className="btn btn-secondary"
            disabled={!students || students.length === 0}
            onClick={handleDownload}
          >
            Download CSV
          </button>
        </div>
      </div>

      <ErrorAlert message={error} />

      {!data || !students ? (
        !error && <p className="loading-text">Loading students...</p>
      ) : data.length === 0 ? (
        <EmptyBox>No students have joined your labs yet. Share the join code of a lab.</EmptyBox>
      ) : (
        <>
          <div className="filter-bar">
            <SearchField value={search} onChange={setSearch} />
            <FilterSelect
              id="student-lab"
              label="Lab"
              allLabel="All labs"
              value={labId}
              options={labOptions(data)}
              onChange={setLabId}
            />
            <FilterSelect
              id="student-status"
              label="Assignments"
              value={filter ?? ''}
              options={[
                { value: 'pending', label: 'Something is pending' },
                { value: 'completed', label: 'Everything completed' },
              ]}
              onChange={(value) => onNavigate(`/teacher/students${value ? `/${value}` : ''}`)}
            />
            <FilterSelect
              id="student-sort"
              label="Sort by"
              allLabel="Roll number"
              value={sort}
              options={Object.entries(SORTS).map(([value, { label }]) => ({ value, label }))}
              onChange={setSort}
            />
          </div>
          <p className="table-note" role="status">
            {students.length} of {plural(data.length, 'enrollment')}. A student in two labs has two
            rows.
          </p>
          {students.length === 0 ? (
            <EmptyBox>Nobody matches these filters.</EmptyBox>
          ) : (
            <div className="table-wrap">
              <table className="data-table data-table-wide">
                <thead>
                  <tr>
                    <th>Student</th>
                    <th>Lab</th>
                    <th>Completed</th>
                    <th>Pending</th>
                    <th>Assignment marks</th>
                    <th>CATs taken</th>
                    <th>CAT marks</th>
                    <th>Last submission</th>
                  </tr>
                </thead>
                <tbody>
                  {students.map((s) => (
                    <tr key={`${s.lab_id}-${s.student_id}`}>
                      <td>
                        <button
                          type="button"
                          className="link-button table-link"
                          onClick={() =>
                            onNavigate(`/teacher/labs/${s.lab_id}/students/${s.student_id}`)
                          }
                        >
                          {s.name}
                        </button>
                        <span className="cell-note">{s.roll_no ?? s.email}</span>
                      </td>
                      <td>
                        <LabLink
                          id={s.lab_id}
                          name={s.lab_name}
                          area="teacher"
                          onNavigate={onNavigate}
                        />
                      </td>
                      <td>
                        <Progress
                          value={s.completed_count}
                          total={s.assignment_count}
                          label="assignments completed"
                        />
                      </td>
                      <td>
                        {pendingOf(s) > 0 ? (
                          <span className="status-pill status-pill-info">{pendingOf(s)}</span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="cell-nowrap">
                        {formatShare(s.assignment_mark, s.assignment_max)}
                      </td>
                      <td className="cell-nowrap">
                        {s.cat_count === 0 ? '—' : `${s.cats_taken} of ${s.cat_count}`}
                      </td>
                      <td className="cell-nowrap">{formatShare(s.cat_mark, s.cat_max)}</td>
                      <td className="cell-nowrap">
                        {s.last_submitted_at ? formatDateTime(s.last_submitted_at) : 'None'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
};

const weekStatus = (week: StudentWeekProgress): { label: string; pill: string } => {
  if (week.kind === 'cat') {
    if (week.attempt === 'finished') return { label: 'Handed in', pill: 'published' };
    if (week.attempt === 'active') return { label: 'Writing now', pill: 'info' };
    return week.cat_state === 'open'
      ? { label: 'Not started', pill: 'draft' }
      : { label: 'Missed', pill: 'error' };
  }
  if (week.answered_count === week.question_count) return { label: 'Completed', pill: 'published' };
  return week.answered_count > 0
    ? { label: 'In progress', pill: 'info' }
    : { label: 'Not started', pill: 'draft' };
};

/** One student in one lab: every assignment and CAT, and all submissions. */
export const TeacherStudentPage: React.FC<{
  labId: number;
  studentId: number;
  onNavigate: (path: string) => void;
}> = ({ labId, studentId, onNavigate }) => {
  const load = useCallback(() => getTeacherStudentApi(labId, studentId), [labId, studentId]);
  const { data, error } = useLoaded(load, 'Unable to load this student.');
  const fetchPage = useCallback(
    (offset: number) =>
      getTeacherSubmissionsApi({ offset, lab_id: labId, student_id: studentId }),
    [labId, studentId]
  );

  return (
    <div className="section-stack">
      <section className="portal-section">
        <BackLink onClick={() => onNavigate('/teacher/students')}>All Students</BackLink>
        <ErrorAlert message={error} />
        {!data ? (
          !error && <p className="loading-text">Loading student...</p>
        ) : (
          <>
            <div className="lab-detail-header">
              <h1>{data.name}</h1>
            </div>
            <div className="detail-meta-row">
              <span className="detail-meta-item">
                <strong>Roll No:</strong> {data.roll_no ?? '—'}
              </span>
              <span className="detail-meta-item">
                <strong>Email:</strong> {data.email}
              </span>
              <span className="detail-meta-item">
                <strong>Department:</strong> {data.department ?? '—'}
              </span>
              <span className="detail-meta-item">
                <strong>Lab:</strong>{' '}
                <LabLink
                  id={data.lab_id}
                  name={data.lab_name}
                  area="teacher"
                  onNavigate={onNavigate}
                />
              </span>
              <span className="detail-meta-item">
                <strong>Joined:</strong> {formatDate(data.joined_at)}
              </span>
            </div>
            <div className="stats-grid stats-grid-wide">
              <StatCard
                label="Assignments completed"
                value={`${data.completed_count} / ${data.assignment_count}`}
                note={pendingOf(data) > 0 ? `${pendingOf(data)} pending` : undefined}
              />
              <StatCard
                label="Assignment marks"
                value={formatShare(data.assignment_mark, data.assignment_max)}
              />
              <StatCard
                label="CATs taken"
                value={`${data.cats_taken} / ${data.cat_count}`}
                note="of the CATs that have opened"
              />
              <StatCard
                label="CAT marks"
                value={formatShare(data.cat_mark, data.cat_max)}
                note="of the CATs with a final mark"
              />
            </div>
          </>
        )}
      </section>

      {data && (
        <>
          <section className="portal-section subsection">
            <h2 className="subsection-title">Assignments and CATs</h2>
            {data.weeks.length === 0 ? (
              <EmptyBox>Nothing in this lab counts yet.</EmptyBox>
            ) : (
              <div className="table-wrap">
                <table className="data-table data-table-medium">
                  <thead>
                    <tr>
                      <th>Title</th>
                      <th>Status</th>
                      <th>Questions submitted</th>
                      <th>Mark</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.weeks.map((week) => {
                      const status = weekStatus(week);
                      const tab = week.kind === 'cat' ? 'students' : 'scores';
                      return (
                        <tr key={week.id}>
                          <td>
                            <button
                              type="button"
                              className="link-button table-link"
                              title="Open the marks of all students"
                              onClick={() =>
                                onNavigate(`/teacher/labs/${labId}/weeks/${week.id}/${tab}`)
                              }
                            >
                              {week.title}
                            </button>
                            <span className="cell-note">
                              {formatWeekName(week)}
                              {!week.is_published && ', not published now'}
                            </span>
                          </td>
                          <td>
                            <span className={`status-pill status-pill-${status.pill}`}>
                              {status.label}
                            </span>
                          </td>
                          <td>
                            <Progress
                              value={week.answered_count}
                              total={week.question_count}
                              label="questions submitted"
                            />
                          </td>
                          <td className="cell-nowrap">
                            {week.mark === null
                              ? '—'
                              : `${formatMarks(week.mark)} / ${week.max_total}`}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="portal-section subsection">
            <h2 className="subsection-title">Submissions</h2>
            <SubmissionPages
              area="teacher"
              fetchPage={fetchPage}
              emptyText="This student has not submitted code in this lab yet."
              showStudent={false}
              showLab={false}
              onNavigate={onNavigate}
            />
          </section>
        </>
      )}
    </div>
  );
};
