import React, { useState } from 'react';
import { getAdminWeeksApi, getTeacherWeeksApi } from '../api/client';
import { AdminWeek } from '../types/admin';
import { formatDate, formatDateTime, formatWeekName, matchesSearch } from '../utils/format';
import {
  Area,
  EmptyBox,
  FilterOption,
  FilterSelect,
  LabLink,
  labOptions,
  plural,
  Progress,
  RefreshButton,
} from './AdminShared';
import { LabPicker } from './LabPicker';
import { ErrorAlert, SearchField, useLoaded } from './TeacherWeekMarks';

type WeekArea = Exclude<Area, 'student'>;

interface TableProps {
  /** Teachers can open the rows. Admins only see the numbers. */
  area?: WeekArea;
  onNavigate: (path: string) => void;
  /** The page of one lab does not repeat its name in every row. */
  showLab?: boolean;
}

interface CellProps {
  week: AdminWeek;
  area: WeekArea;
  onNavigate: (path: string) => void;
}

const WeekTitle: React.FC<CellProps> = ({ week, area, onNavigate }) => (
  <td>
    {area === 'teacher' ? (
      <button
        type="button"
        className="link-button table-link"
        onClick={() => onNavigate(`/teacher/labs/${week.lab_id}/weeks/${week.id}`)}
      >
        {week.title}
      </button>
    ) : (
      <span className="cell-title">{week.title}</span>
    )}
    <span className="cell-note">{formatWeekName(week)}</span>
  </td>
);

const LabCell: React.FC<CellProps> = ({ week, area, onNavigate }) => (
  <td>
    <LabLink id={week.lab_id} name={week.lab_name} area={area} onNavigate={onNavigate} />
    {area === 'admin' && <span className="cell-note">{week.teacher_name}</span>}
  </td>
);

const PublishedPill: React.FC<{ isPublished: boolean }> = ({ isPublished }) => (
  <span className={`status-pill status-pill-${isPublished ? 'published' : 'draft'}`}>
    {isPublished ? 'Published' : 'Draft'}
  </span>
);

const ScoringCell: React.FC<{ week: AdminWeek }> = ({ week }) => {
  if (week.pending_count === 0 && week.failed_count === 0) {
    return <td>{week.submission_count > 0 ? 'Up to date' : '—'}</td>;
  }
  return (
    <td>
      <span className="pill-row">
        {week.pending_count > 0 && (
          <span className="status-pill status-pill-info">{week.pending_count} waiting</span>
        )}
        {week.failed_count > 0 && (
          <span className="status-pill status-pill-error">{week.failed_count} failed</span>
        )}
      </span>
    </td>
  );
};

export const AssignmentTable: React.FC<TableProps & { weeks: AdminWeek[] }> = ({
  weeks,
  area = 'admin',
  onNavigate,
  showLab = true,
}) => (
  <div className="table-wrap">
    <table className="data-table data-table-wide">
      <thead>
        <tr>
          <th>Assignment</th>
          {showLab && <th>Lab</th>}
          <th>Status</th>
          <th>Questions</th>
          <th>Points</th>
          <th>{area === 'teacher' ? 'Students completed' : 'Students submitted'}</th>
          <th>Submissions</th>
          <th>Scoring</th>
          <th>AI hints</th>
          <th>Created</th>
        </tr>
      </thead>
      <tbody>
        {weeks.map((week) => {
          const hidden = week.question_count - week.published_question_count;
          return (
            <tr key={week.id}>
              <WeekTitle week={week} area={area} onNavigate={onNavigate} />
              {showLab && <LabCell week={week} area={area} onNavigate={onNavigate} />}
              <td>
                <PublishedPill isPublished={week.is_published} />
              </td>
              <td>
                {week.question_count}
                {hidden > 0 && <span className="cell-note">{hidden} hidden</span>}
              </td>
              <td>{week.max_total}</td>
              <td>
                {area === 'teacher' ? (
                  <Progress
                    value={week.completed_count}
                    total={week.student_count}
                    label="students submitted every question"
                  />
                ) : (
                  <Progress
                    value={week.submitted_count}
                    total={week.student_count}
                    label="students submitted"
                  />
                )}
              </td>
              <td>{week.submission_count}</td>
              <ScoringCell week={week} />
              <td>{week.hints_enabled ? 'On' : 'Off'}</td>
              <td className="cell-nowrap">{formatDate(week.created_at)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  </div>
);

export type CatStatus = 'draft' | 'upcoming' | 'open' | 'closed';

const CAT_STATUS: Record<CatStatus, { label: string; pill: string }> = {
  open: { label: 'Open now', pill: 'published' },
  upcoming: { label: 'Upcoming', pill: 'info' },
  closed: { label: 'Closed', pill: 'draft' },
  draft: { label: 'Draft', pill: 'draft' },
};

/** Students see a CAT only when it is published, whatever its times say. */
export const catStatus = (week: AdminWeek): CatStatus =>
  week.is_published && week.cat ? week.cat.state : 'draft';

export const CatTable: React.FC<TableProps & { cats: AdminWeek[] }> = ({
  cats,
  area = 'admin',
  onNavigate,
  showLab = true,
}) => (
  <div className="table-wrap">
    <table className="data-table data-table-wide">
      <thead>
        <tr>
          <th>CAT</th>
          {showLab && <th>Lab</th>}
          <th>Status</th>
          <th>Start and end</th>
          <th>Time per student</th>
          <th>Questions</th>
          <th>Students started</th>
          <th>Handed in</th>
          <th>Scoring</th>
          <th>Marks</th>
        </tr>
      </thead>
      <tbody>
        {cats.map((week) => {
          const status = CAT_STATUS[catStatus(week)];
          const { cat } = week;
          if (!cat) return null;
          return (
            <tr key={week.id}>
              <WeekTitle week={week} area={area} onNavigate={onNavigate} />
              {showLab && <LabCell week={week} area={area} onNavigate={onNavigate} />}
              <td>
                <span className={`status-pill status-pill-${status.pill}`}>{status.label}</span>
              </td>
              <td className="cell-nowrap">
                {formatDateTime(cat.starts_at, true)}
                <span className="cell-note">to {formatDateTime(cat.ends_at, true)}</span>
              </td>
              <td className="cell-nowrap">
                {cat.duration_minutes === null ? 'Until the end' : `${cat.duration_minutes} min`}
              </td>
              <td>
                {week.published_question_count}
                <span className="cell-note">{plural(week.max_total, 'point')}</span>
              </td>
              <td>
                <Progress
                  value={cat.started_count}
                  total={week.student_count}
                  label="students started"
                />
              </td>
              <td>{cat.finished_count}</td>
              <ScoringCell week={week} />
              <td className="cell-nowrap">{cat.results_released ? 'Released' : 'Not released'}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  </div>
);

const ASSIGNMENT_STATUS: FilterOption[] = [
  { value: 'published', label: 'Published' },
  { value: 'draft', label: 'Draft' },
  { value: 'waiting', label: 'Scoring is waiting' },
  { value: 'failed', label: 'Scoring failed' },
];

const matchesAssignmentStatus = (week: AdminWeek, status: string): boolean => {
  if (status === 'waiting') return week.pending_count > 0;
  if (status === 'failed') return week.failed_count > 0;
  return !status || week.is_published === (status === 'published');
};

const loadAssignments = () => getAdminWeeksApi({ kind: 'lab' });
const loadCats = () => getAdminWeeksApi({ kind: 'cat' });

/** Assignments and CATs of all labs of a teacher, also used by the dashboard. */
export const useTeacherWeeks = () =>
  useLoaded(getTeacherWeeksApi, 'Unable to load the assignments and CATs.', 'teacher-weeks');

interface WeeksPageProps {
  kind: 'lab' | 'cat';
  onNavigate: (path: string) => void;
}

/** All weekly assignments, or all CATs, of every lab. */
export const AdminWeeks: React.FC<WeeksPageProps> = ({ kind, onNavigate }) => {
  const isCat = kind === 'cat';
  const { data, error, reload } = useLoaded(
    isCat ? loadCats : loadAssignments,
    isCat ? 'Unable to load the CATs.' : 'Unable to load the assignments.',
    `admin-weeks-${kind}`
  );
  return (
    <WeeksPage
      area="admin"
      kind={kind}
      data={data}
      error={error}
      actions={<RefreshButton onClick={reload} />}
      onNavigate={onNavigate}
    />
  );
};

/** The same lists for the labs of one teacher. */
export const TeacherWeeks: React.FC<WeeksPageProps & { labs: FilterOption[] }> = ({
  kind,
  labs,
  onNavigate,
}) => {
  const isCat = kind === 'cat';
  const { data, error, reload } = useTeacherWeeks();
  const [isPicking, setIsPicking] = useState(false);
  const create = (labId: number) =>
    onNavigate(`/teacher/labs/${labId}/${isCat ? 'cats' : 'weeks'}/new`);

  return (
    <>
      <WeeksPage
        area="teacher"
        kind={kind}
        data={data?.filter((week) => week.kind === kind) ?? null}
        error={error}
        actions={
          <>
            <RefreshButton onClick={reload} />
            <button
              type="button"
              className="btn btn-primary"
              disabled={labs.length === 0}
              title={labs.length === 0 ? 'Create a lab first' : undefined}
              onClick={() =>
                labs.length === 1 ? create(Number(labs[0].value)) : setIsPicking(true)
              }
            >
              {isCat ? '+ Create CAT' : '+ Create Week'}
            </button>
          </>
        }
        onNavigate={onNavigate}
      />
      {isPicking && (
        <LabPicker
          title={isCat ? 'Create a CAT' : 'Create a Weekly Assignment'}
          labs={labs}
          onClose={() => setIsPicking(false)}
          onPick={create}
        />
      )}
    </>
  );
};

const WeeksPage: React.FC<
  WeeksPageProps & {
    area: WeekArea;
    data: AdminWeek[] | null;
    error: string | null;
    actions: React.ReactNode;
  }
> = ({ area, kind, data, error, actions, onNavigate }) => {
  const isCat = kind === 'cat';
  const isAdmin = area === 'admin';
  const [search, setSearch] = useState('');
  const [labId, setLabId] = useState('');
  const [status, setStatus] = useState('');

  const weeks = data?.filter(
    (week) =>
      (!labId || week.lab_id === Number(labId)) &&
      (isCat ? !status || catStatus(week) === status : matchesAssignmentStatus(week, status)) &&
      matchesSearch(search, [week.title, formatWeekName(week), week.lab_name, week.teacher_name])
  );

  return (
    <section className="portal-section">
      <div className="section-header section-header-row">
        <div>
          <h1>{isCat ? 'CATs' : 'Weekly Assignments'}</h1>
          <p>
            {isCat
              ? `Schedule, participation and marks of the CATs in all ${isAdmin ? '' : 'your '}labs.`
              : `Progress of the weekly assignments in all ${isAdmin ? '' : 'your '}labs. They stay open while they are published.`}
          </p>
        </div>
        <div className="header-actions">{actions}</div>
      </div>

      <ErrorAlert message={error} />

      {!data || !weeks ? (
        !error && <p className="loading-text">Loading {isCat ? 'CATs' : 'assignments'}...</p>
      ) : data.length === 0 ? (
        <EmptyBox>
          {`${isAdmin ? 'No teacher has' : 'You have not'} created a ${isCat ? 'CAT' : 'week'} yet.`}
        </EmptyBox>
      ) : (
        <>
          <div className="filter-bar">
            <SearchField
              label="Search"
              placeholder={isAdmin ? 'Title, lab or teacher' : 'Title or lab'}
              value={search}
              onChange={setSearch}
            />
            <FilterSelect
              id="week-lab"
              label="Lab"
              allLabel="All labs"
              value={labId}
              options={labOptions(data)}
              onChange={setLabId}
            />
            <FilterSelect
              id="week-status"
              label="Status"
              value={status}
              options={
                isCat
                  ? Object.entries(CAT_STATUS).map(([value, { label }]) => ({ value, label }))
                  : ASSIGNMENT_STATUS
              }
              onChange={setStatus}
            />
          </div>
          <p className="table-note" role="status">
            {weeks.length} of {isCat ? plural(data.length, 'CAT') : plural(data.length, 'assignment')}
          </p>
          {weeks.length === 0 ? (
            <EmptyBox>Nothing matches these filters.</EmptyBox>
          ) : isCat ? (
            <CatTable cats={weeks} area={area} onNavigate={onNavigate} />
          ) : (
            <AssignmentTable weeks={weeks} area={area} onNavigate={onNavigate} />
          )}
        </>
      )}
    </section>
  );
};
