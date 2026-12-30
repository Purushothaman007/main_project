import {
  Award,
  BookOpen,
  CheckCircle2,
  ClipboardList,
  FileText,
  FlaskConical,
  Hourglass,
  Timer,
} from 'lucide-react';
import React from 'react';
import { getStudentSubmissionsApi } from '../api/client';
import { AdminMaterial } from '../types/admin';
import { StudentCat } from '../types/cat';
import { StudentLabItem } from '../types/lab';
import { addMarks, formatDateTime, formatShare, formatWeekNum } from '../utils/format';
import { count, FeedItem, FeedList, RefreshButton, StatCard } from './AdminShared';
import { useMaterials } from './MaterialList';
import { AssignmentList, assignmentState, useMyAssignments } from './StudentAssignments';
import { CatList, splitCats, useMyCats } from './StudentCat';
import { SubmissionTable } from './SubmissionList';
import { formatMarks } from './SubmissionScore';
import { ErrorAlert, useLoaded } from './TeacherWeekMarks';

const MAX_ROWS = 5;
const DAY_MS = 24 * 60 * 60 * 1000;

type Navigate = (path: string) => void;

const isWithinDays = (isoString: string, days: number): boolean =>
  Math.abs(Date.now() - new Date(isoString).getTime()) < days * DAY_MS;

/** Exams, released marks and new files, the most urgent first. */
const notifications = (
  cats: StudentCat[],
  materials: AdminMaterial[],
  onNavigate: Navigate
): FeedItem[] => {
  const { current, past } = splitCats(cats);
  const catItem = (cat: StudentCat, text: string, note: string, isUrgent = false): FeedItem => ({
    key: `cat-${cat.id}`,
    icon: cat.result ? Award : Timer,
    text,
    note,
    isUrgent,
    onClick: () => onNavigate(`/student/labs/${cat.lab_id}/cats/${cat.id}`),
  });
  const place = (cat: StudentCat) => `${cat.lab_name}, CAT ${formatWeekNum(cat.week_number)}`;

  return [
    ...current
      .filter((cat) => cat.attempt === 'active')
      .map((cat) =>
        catItem(cat, `You are writing ${cat.title}. Continue before your time is over.`, place(cat), true)
      ),
    ...current
      .filter((cat) => cat.attempt === 'none' && cat.state === 'open')
      .map((cat) =>
        catItem(
          cat,
          `${cat.title} is open now`,
          `${place(cat)}, until ${formatDateTime(cat.settings.ends_at)}`,
          true
        )
      ),
    ...current
      .filter((cat) => cat.state === 'upcoming' && isWithinDays(cat.settings.starts_at, 7))
      .map((cat) =>
        catItem(
          cat,
          `${cat.title} starts ${formatDateTime(cat.settings.starts_at)}`,
          place(cat)
        )
      ),
    ...past
      .filter((cat) => cat.result && isWithinDays(cat.settings.ends_at, 14))
      .map((cat) =>
        catItem(
          cat,
          `Your mark for ${cat.title}: ${formatMarks(cat.result!.final_mark)} / ${cat.max_total}`,
          place(cat)
        )
      ),
    ...materials
      .filter((file) => isWithinDays(file.created_at, 7))
      .map((file) => ({
        key: `file-${file.id}`,
        icon: FileText,
        text: `New study file: ${file.title}`,
        note: `${file.lab_name}, ${formatDateTime(file.created_at)}`,
        onClick: () => onNavigate(`/student/labs/${file.lab_id}/weeks/${file.week_id}/materials`),
      })),
  ].slice(0, 8);
};

const loadLatest = () => getStudentSubmissionsApi(0);

/** A title with a link to the page that has the whole list. */
const Heading: React.FC<{ title: string; more: string; onMore: () => void }> = ({
  title,
  more,
  onMore,
}) => (
  <div className="subsection-header-row">
    <h2 className="subsection-title">{title}</h2>
    <button type="button" className="link-button" onClick={onMore}>
      {more}
    </button>
  </div>
);

export const StudentDashboard: React.FC<{
  labs: StudentLabItem[];
  isLoadingLabs: boolean;
  labsError: string | null;
  onReloadLabs: () => void;
  onNavigate: Navigate;
}> = ({ labs, isLoadingLabs, labsError, onReloadLabs, onNavigate }) => {
  const assignments = useMyAssignments();
  const myCats = useMyCats();
  const files = useMaterials('student');
  const submissions = useLoaded(
    loadLatest,
    'Unable to load your submissions.',
    'student-submissions'
  );
  const weeks = assignments.data;
  const cats = myCats.data;
  const materials = files.data;
  const error = labsError ?? assignments.error ?? myCats.error ?? files.error;

  const reload = () => {
    onReloadLabs();
    assignments.reload();
    myCats.reload();
    files.reload();
    submissions.reload();
  };

  if (!isLoadingLabs && !labsError && labs.length === 0) {
    return (
      <section className="portal-section">
        <div className="section-header">
          <h1>Dashboard</h1>
        </div>
        <div className="status-box empty-state-box">
          <p className="status-box-title">Welcome! Join your first lab</p>
          <p className="status-box-text">
            Ask your teacher for a join code. Your assignments, CATs and study materials then
            appear here.
          </p>
          <div>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onNavigate('/student/join')}
            >
              Join a Lab
            </button>
          </div>
        </div>
      </section>
    );
  }

  const isLoading = !weeks || !cats || !materials;
  const available = weeks?.filter((week) => assignmentState(week) !== null) ?? [];
  const pending = available.filter((week) => assignmentState(week) === 'pending');
  const currentCats = splitCats(cats ?? []).current;
  const assignmentMarks = addMarks(available.map((w) => ({ mark: w.mark, max: w.max_total })));
  const catMarks = addMarks(
    (cats ?? []).map((cat) => ({ mark: cat.result?.final_mark ?? null, max: cat.max_total }))
  );
  const feed = notifications(cats ?? [], materials ?? [], onNavigate);

  return (
    <div className="section-stack">
      <section className="portal-section">
        <div className="section-header section-header-row">
          <div>
            <h1>Dashboard</h1>
            <p>Your labs, assignments and exams at a glance.</p>
          </div>
          <RefreshButton onClick={reload} />
        </div>

        <ErrorAlert message={error} />

        {isLoading ? (
          !error && <p className="loading-text">Loading dashboard...</p>
        ) : (
          <div className="stats-grid stats-grid-wide dashboard-stats dashboard-stats-4">
            <StatCard
              label="My labs"
              icon={FlaskConical}
              value={count(labs.length)}
              onClick={() => onNavigate('/student/labs')}
            />
            <StatCard
              label="Available assignments"
              icon={ClipboardList}
              value={count(available.length)}
              onClick={() => onNavigate('/student/assignments')}
            />
            <StatCard
              label="Pending assignments"
              icon={Hourglass}
              value={count(pending.length)}
              onClick={() => onNavigate('/student/assignments/pending')}
            />
            <StatCard
              label="Completed assignments"
              icon={CheckCircle2}
              value={count(available.length - pending.length)}
              onClick={() => onNavigate('/student/assignments/completed')}
            />
            <StatCard
              label="Open and upcoming CATs"
              icon={Timer}
              value={count(currentCats.length)}
              note={`${count(cats.filter((cat) => cat.attempt !== 'none').length)} written so far`}
              onClick={() => onNavigate('/student/cats')}
            />
            <StatCard
              label="Assignment marks"
              icon={Award}
              value={formatShare(assignmentMarks.mark, assignmentMarks.max)}
              note="of the assignments with a mark"
              onClick={() => onNavigate('/student/progress')}
            />
            <StatCard
              label="CAT marks"
              icon={Award}
              value={formatShare(catMarks.mark, catMarks.max)}
              note="of the CATs with released marks"
              onClick={() => onNavigate('/student/progress')}
            />
            <StatCard
              label="Study materials"
              icon={BookOpen}
              value={count(materials.length)}
              onClick={() => onNavigate('/student/materials')}
            />
          </div>
        )}
      </section>

      {!isLoading && (
        <>
          <div className="dashboard-charts">
            <section className="portal-section subsection">
              <Heading
                title="To do"
                more="All assignments"
                onMore={() => onNavigate('/student/assignments')}
              />
              {pending.length === 0 ? (
                <p className="muted-text">
                  {available.length === 0
                    ? 'Your teachers have not published an assignment yet.'
                    : 'You have completed every assignment.'}
                </p>
              ) : (
                <>
                  <AssignmentList weeks={pending.slice(0, MAX_ROWS)} onNavigate={onNavigate} />
                  {pending.length > MAX_ROWS && (
                    <p className="muted-text">and {pending.length - MAX_ROWS} more</p>
                  )}
                </>
              )}
            </section>
            <section className="portal-section subsection">
              <h2 className="subsection-title">Notifications</h2>
              {feed.length === 0 ? (
                <p className="muted-text">Nothing new right now.</p>
              ) : (
                <FeedList items={feed} />
              )}
            </section>
          </div>

          <section className="portal-section subsection">
            <Heading
              title="CATs and deadlines"
              more="All CATs"
              onMore={() => onNavigate('/student/cats')}
            />
            {currentCats.length === 0 ? (
              <p className="muted-text">No CAT is open or planned right now.</p>
            ) : (
              <CatList cats={currentCats.slice(0, MAX_ROWS)} onNavigate={onNavigate} />
            )}
          </section>
        </>
      )}

      <section className="portal-section subsection">
        <Heading
          title="Recent submissions and results"
          more="All submissions"
          onMore={() => onNavigate('/student/progress')}
        />
        <ErrorAlert message={submissions.error} />
        {!submissions.data ? (
          !submissions.error && <p className="loading-text">Loading submissions...</p>
        ) : submissions.data.length === 0 ? (
          <p className="muted-text">You have not submitted code yet.</p>
        ) : (
          <SubmissionTable
            area="student"
            items={submissions.data.slice(0, MAX_ROWS)}
            onNavigate={onNavigate}
          />
        )}
      </section>
    </div>
  );
};
