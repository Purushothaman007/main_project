import React, { useCallback, useState } from 'react';
import { getAdminLabApi, getAdminLabsApi, getAdminWeeksApi } from '../api/client';
import { AdminLab } from '../types/admin';
import { formatDate, matchesSearch } from '../utils/format';
import {
  count,
  EmptyBox,
  FilterSelect,
  LabLink,
  plural,
  RefreshButton,
  StatCard,
} from './AdminShared';
import { AssignmentTable, CatTable } from './AdminWeeks';
import { BackLink, LabHeading } from './PageHeader';
import { ErrorAlert, SearchField, useLoaded } from './TeacherWeekMarks';

const ActivityPill: React.FC<{ lab: AdminLab }> = ({ lab }) => (
  <span
    className={`status-pill status-pill-${lab.is_active ? 'published' : 'draft'}`}
    title="Active: a student joined or submitted code in the last 30 days"
  >
    {lab.is_active ? 'Active' : 'Not active'}
  </span>
);

/** All labs with their size and activity. */
export const AdminLabs: React.FC<{ onNavigate: (path: string) => void }> = ({ onNavigate }) => {
  const { data, error, reload } = useLoaded(
    getAdminLabsApi,
    'Unable to load the labs.',
    'admin-labs'
  );
  const [search, setSearch] = useState('');
  const [activity, setActivity] = useState('');

  const labs = data?.filter(
    (lab) =>
      (!activity || lab.is_active === (activity === 'active')) &&
      matchesSearch(search, [lab.name, lab.teacher_name, lab.join_code])
  );

  return (
    <section className="portal-section">
      <div className="section-header section-header-row">
        <div>
          <h1>Labs</h1>
          <p>
            All labs, the newest first. A lab is active when a student joined or submitted code in
            the last 30 days.
          </p>
        </div>
        <RefreshButton onClick={reload} />
      </div>

      <ErrorAlert message={error} />

      {!data || !labs ? (
        !error && <p className="loading-text">Loading labs...</p>
      ) : data.length === 0 ? (
        <EmptyBox>No teacher has created a lab yet.</EmptyBox>
      ) : (
        <>
          <div className="filter-bar">
            <SearchField
              label="Search labs"
              placeholder="Lab, teacher or join code"
              value={search}
              onChange={setSearch}
            />
            <FilterSelect
              id="lab-activity"
              label="Activity"
              value={activity}
              options={[
                { value: 'active', label: 'Active' },
                { value: 'inactive', label: 'Not active' },
              ]}
              onChange={setActivity}
            />
          </div>
          <p className="table-note" role="status">
            {labs.length} of {plural(data.length, 'lab')}
          </p>
          {labs.length === 0 ? (
            <EmptyBox>Nothing matches these filters.</EmptyBox>
          ) : (
            <div className="table-wrap">
              <table className="data-table data-table-wide">
                <thead>
                  <tr>
                    <th>Lab</th>
                    <th>Teacher</th>
                    <th>Status</th>
                    <th>Students</th>
                    <th>Assignments</th>
                    <th>CATs</th>
                    <th>Materials</th>
                    <th>Submissions</th>
                    <th>Last activity</th>
                    <th>Created</th>
                  </tr>
                </thead>
                <tbody>
                  {labs.map((lab) => (
                    <tr key={lab.id}>
                      <td>
                        <LabLink id={lab.id} name={lab.name} onNavigate={onNavigate} />
                      </td>
                      <td>
                        {lab.teacher_name}
                        {lab.co_teacher_count > 0 && (
                          <span className="cell-note">
                            shared with {plural(lab.co_teacher_count, 'teacher')}
                          </span>
                        )}
                      </td>
                      <td>
                        <ActivityPill lab={lab} />
                      </td>
                      <td>{lab.student_count}</td>
                      <td>{lab.assignment_count}</td>
                      <td>{lab.cat_count}</td>
                      <td>{lab.material_count}</td>
                      <td>{count(lab.submission_count)}</td>
                      <td className="cell-nowrap">
                        {lab.last_activity_at ? formatDate(lab.last_activity_at) : '—'}
                      </td>
                      <td className="cell-nowrap">{formatDate(lab.created_at)}</td>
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

/** One lab: its teachers, students, weekly assignments and CATs. */
export const AdminLabPage: React.FC<{ labId: number; onNavigate: (path: string) => void }> = ({
  labId,
  onNavigate,
}) => {
  const loadLab = useCallback(() => getAdminLabApi(labId), [labId]);
  const loadWeeks = useCallback(() => getAdminWeeksApi({ lab_id: labId }), [labId]);
  const lab = useLoaded(loadLab, 'Unable to load this lab.', `admin-lab-${labId}`);
  const weeks = useLoaded(
    loadWeeks,
    'Unable to load the assignments and CATs.',
    `admin-lab-weeks-${labId}`
  );
  const [search, setSearch] = useState('');

  const data = lab.data;
  const assignments = weeks.data?.filter((week) => week.kind === 'lab') ?? [];
  const cats = weeks.data?.filter((week) => week.kind === 'cat') ?? [];
  const students =
    data?.students.filter((s) => matchesSearch(search, [s.roll_no, s.name, s.email])) ?? [];

  return (
    <div className="section-stack">
      <section className="portal-section">
        <BackLink onClick={() => onNavigate('/admin/labs')}>All labs</BackLink>
        <ErrorAlert message={lab.error} />
        {!data ? (
          !lab.error && <p className="loading-text">Loading lab...</p>
        ) : (
          <>
            <div className="lab-detail-header">
              <LabHeading
                name={data.name}
                description={data.description}
                badge={<ActivityPill lab={data} />}
              />
              <div className="join-code-box">
                <span className="join-code-label">Join code</span>
                <span className="join-code-badge">{data.join_code}</span>
              </div>
            </div>
            <div className="stats-grid stats-grid-wide">
              <StatCard label="Students" value={count(data.student_count)} />
              <StatCard label="Weekly assignments" value={count(data.assignment_count)} />
              <StatCard label="CATs" value={count(data.cat_count)} />
              <StatCard label="Study materials" value={count(data.material_count)} />
              <StatCard label="Submissions" value={count(data.submission_count)} />
              <StatCard label="Created" value={formatDate(data.created_at)} />
            </div>
          </>
        )}
      </section>

      {data && (
        <>
          <section className="portal-section subsection">
            <h2 className="subsection-title">Teachers</h2>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Email</th>
                    <th>Access</th>
                    <th>Since</th>
                  </tr>
                </thead>
                <tbody>
                  {data.teachers.map((teacher) => (
                    <tr key={teacher.id}>
                      <td>{teacher.name}</td>
                      <td>{teacher.email}</td>
                      <td>{teacher.is_owner ? 'Owner' : 'Shared'}</td>
                      <td>{formatDate(teacher.added_at ?? data.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="portal-section subsection">
            <h2 className="subsection-title">Weekly assignments</h2>
            <ErrorAlert message={weeks.error} />
            {!weeks.data ? (
              !weeks.error && <p className="loading-text">Loading assignments...</p>
            ) : assignments.length === 0 ? (
              <p className="muted-text">This lab has no weekly assignments yet.</p>
            ) : (
              <AssignmentTable weeks={assignments} showLab={false} onNavigate={onNavigate} />
            )}
          </section>

          {weeks.data && (
            <section className="portal-section subsection">
              <h2 className="subsection-title">CATs</h2>
              {cats.length === 0 ? (
                <p className="muted-text">This lab has no CATs yet.</p>
              ) : (
                <CatTable cats={cats} showLab={false} onNavigate={onNavigate} />
              )}
            </section>
          )}

          <section className="portal-section subsection">
            <h2 className="subsection-title">Enrolled students</h2>
            {data.students.length === 0 ? (
              <p className="muted-text">No students have joined this lab yet.</p>
            ) : (
              <>
                <div className="filter-bar filter-bar-tight">
                  <SearchField value={search} onChange={setSearch} />
                </div>
                <p className="table-note" role="status">
                  {students.length} of {plural(data.students.length, 'student')}
                </p>
                {students.length === 0 ? (
                  <EmptyBox>No students match your search.</EmptyBox>
                ) : (
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Roll No</th>
                          <th>Name</th>
                          <th>Email</th>
                          <th>Department</th>
                          <th>Joined</th>
                        </tr>
                      </thead>
                      <tbody>
                        {students.map((student) => (
                          <tr key={student.id}>
                            <td>{student.roll_no ?? '—'}</td>
                            <td>{student.name}</td>
                            <td>{student.email}</td>
                            <td>{student.department ?? '—'}</td>
                            <td className="cell-nowrap">{formatDate(student.joined_at)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
};
