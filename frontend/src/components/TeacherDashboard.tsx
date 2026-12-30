import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  FileCode2,
  FlaskConical,
  GraduationCap,
  Hourglass,
  ListChecks,
  Send,
  Timer,
  UserPlus,
} from 'lucide-react';
import React from 'react';
import { getTeacherDashboardApi } from '../api/client';
import { AdminWeek } from '../types/admin';
import { Lab } from '../types/lab';
import { TeacherDashboard as Dashboard } from '../types/progress';
import { formatDateTime, formatWeekName } from '../utils/format';
import { scoringItems } from './AdminDashboard';
import {
  BarList,
  count,
  DailyColumns,
  FeedItem,
  FeedList,
  plural,
  RefreshButton,
  StatCard,
} from './AdminShared';
import { catStatus, CatTable, useTeacherWeeks } from './AdminWeeks';
import { formatMarks } from './SubmissionScore';
import { ErrorAlert, useLoaded } from './TeacherWeekMarks';

const MAX_ATTENTION = 8;
const DAY_MS = 24 * 60 * 60 * 1000;

type Navigate = (path: string) => void;

const where = (item: { lab_name: string; kind: 'lab' | 'cat'; week_number: number }): string =>
  `${item.lab_name}, ${formatWeekName(item)}`;

/** What the teacher should do next, the most urgent first. */
const attentionItems = (weeks: AdminWeek[], data: Dashboard, onNavigate: Navigate): FeedItem[] => {
  const items: FeedItem[] = [];
  const add = (
    week: AdminWeek,
    name: string,
    tab: string,
    item: Pick<FeedItem, 'icon' | 'text' | 'note' | 'isUrgent'>
  ) =>
    items.push({
      ...item,
      key: `${name}-${week.id}`,
      onClick: () => onNavigate(`/teacher/labs/${week.lab_id}/weeks/${week.id}${tab}`),
    });
  const cats = weeks.filter((week) => week.cat);

  for (const week of cats.filter((w) => catStatus(w) === 'open')) {
    add(week, 'open', '/students', {
      icon: Timer,
      text: `${week.title} is running: ${week.cat!.started_count} of ${plural(week.student_count, 'student')} started`,
      note: `${where(week)}, until ${formatDateTime(week.cat!.ends_at)}`,
      isUrgent: true,
    });
  }
  for (const week of cats) {
    const startsIn = new Date(week.cat!.starts_at).getTime() - Date.now();
    if (!week.is_published && startsIn > 0 && startsIn < 3 * DAY_MS) {
      add(week, 'draft', '', {
        icon: AlertTriangle,
        text: `${week.title} starts soon but is not published`,
        note: `${where(week)}, starts ${formatDateTime(week.cat!.starts_at)}`,
        isUrgent: true,
      });
    }
  }
  if (data.evaluation.failed > 0) {
    items.push({
      key: 'failed',
      icon: AlertTriangle,
      text: `${plural(data.evaluation.failed, 'submission')} could not be scored`,
      note: `In ${plural(weeks.filter((w) => w.failed_count > 0).length, 'assignment or CAT', 'assignments and CATs')}`,
      isUrgent: true,
      onClick: () => onNavigate('/teacher/submissions/failed'),
    });
  }
  for (const week of cats) {
    if (week.cat!.state === 'closed' && week.cat!.finished_count > 0 && !week.cat!.results_released) {
      add(week, 'marks', '/students', {
        icon: ListChecks,
        text: `Decide and release the marks of ${week.title}`,
        note: `${where(week)}, ${week.cat!.finished_count} handed in`,
      });
    }
  }
  for (const test of data.tests_to_review) {
    items.push({
      key: `tests-${test.question_id}`,
      icon: FileCode2,
      text: `${plural(test.test_count, 'generated test case')} to review for ${test.question_title}`,
      note: where(test),
      onClick: () =>
        onNavigate(
          `/teacher/labs/${test.lab_id}/weeks/${test.week_id}/questions/${test.question_id}/tests`
        ),
    });
  }
  for (const week of weeks.filter((w) => w.is_published && w.published_question_count === 0)) {
    add(week, 'empty', '/questions', {
      icon: AlertTriangle,
      text: `${week.title} is published, but students see no questions in it`,
      note: where(week),
    });
  }
  return items;
};

/** The newest submissions and new students, by time. */
const activityItems = (data: Dashboard, onNavigate: Navigate): FeedItem[] =>
  [
    ...data.recent_submissions.map((s) => ({
      at: s.submitted_at,
      item: {
        key: `submission-${s.id}`,
        icon: Send,
        text: `${s.student_name} submitted ${s.question_title}`,
        note: `${where(s)}, ${formatDateTime(s.submitted_at)}${
          s.scoring === 'done' && s.score !== null ? `, ${formatMarks(s.score)} / ${s.max_score}` : ''
        }`,
        onClick: () =>
          onNavigate(`/teacher/labs/${s.lab_id}/weeks/${s.week_id}/submissions/${s.id}`),
      },
    })),
    ...data.recent_joins.map((j) => ({
      at: j.joined_at,
      item: {
        key: `join-${j.lab_id}-${j.student_id}`,
        icon: UserPlus,
        text: `${j.student_name} joined ${j.lab_name}`,
        note: formatDateTime(j.joined_at),
        onClick: () => onNavigate(`/teacher/labs/${j.lab_id}/students/${j.student_id}`),
      },
    })),
  ]
    .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
    .slice(0, 8)
    .map(({ item }) => item);

export const TeacherDashboard: React.FC<{
  labs: Lab[];
  isLoadingLabs: boolean;
  labsError: string | null;
  onReloadLabs: () => void;
  onNavigate: Navigate;
}> = ({ labs, isLoadingLabs, labsError, onReloadLabs, onNavigate }) => {
  const dashboard = useLoaded(
    getTeacherDashboardApi,
    'Unable to load the dashboard.',
    'teacher-dashboard'
  );
  const allWeeks = useTeacherWeeks();
  const data = dashboard.data;
  const weeks = allWeeks.data;
  const error = labsError ?? dashboard.error ?? allWeeks.error;

  if (!isLoadingLabs && !labsError && labs.length === 0) {
    return (
      <section className="portal-section">
        <div className="section-header">
          <h1>Dashboard</h1>
        </div>
        <div className="status-box empty-state-box">
          <p className="status-box-title">Welcome! Start with your first lab</p>
          <p className="status-box-text">
            A lab holds your weekly assignments, CATs and study materials. Students join it with a
            code.
          </p>
          <div>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onNavigate('/teacher/labs/new')}
            >
              Create Lab
            </button>
          </div>
        </div>
      </section>
    );
  }

  const assignments = weeks?.filter((week) => week.kind === 'lab') ?? [];
  const cats = weeks?.filter((week) => week.kind === 'cat') ?? [];
  const sum = (key: 'completed_count' | 'missing_count') =>
    assignments.reduce((total, week) => total + week[key], 0);
  const completed = sum('completed_count');
  const missing = sum('missing_count');
  const sharedLabs = labs.filter((lab) => !lab.is_owner).length;
  const nextCats = cats
    .filter((week) => ['open', 'upcoming'].includes(catStatus(week)))
    .sort((a, b) => a.cat!.starts_at.localeCompare(b.cat!.starts_at))
    .slice(0, 5);
  const evaluation = data?.evaluation;
  const attention = weeks && data ? attentionItems(weeks, data, onNavigate) : [];
  const activity = data ? activityItems(data, onNavigate) : [];

  return (
    <div className="section-stack">
      <section className="portal-section">
        <div className="section-header section-header-row">
          <div>
            <h1>Dashboard</h1>
            <p>Your labs, students, assignments and exams at a glance.</p>
          </div>
          <RefreshButton
            onClick={() => {
              onReloadLabs();
              dashboard.reload();
              allWeeks.reload();
            }}
          />
        </div>

        <ErrorAlert message={error} />

        {!data || !evaluation || !weeks ? (
          !error && <p className="loading-text">Loading dashboard...</p>
        ) : (
          <div className="stats-grid stats-grid-wide dashboard-stats dashboard-stats-4">
            <StatCard
              label="Labs"
              icon={FlaskConical}
              value={count(labs.length)}
              note={sharedLabs > 0 ? `${count(sharedLabs)} shared with you` : undefined}
              onClick={() => onNavigate('/teacher/labs')}
            />
            <StatCard
              label="Enrolled students"
              icon={GraduationCap}
              value={count(data.student_count)}
              onClick={() => onNavigate('/teacher/students')}
            />
            <StatCard
              label="Weekly assignments"
              icon={ClipboardList}
              value={count(assignments.length)}
              note={`${count(assignments.filter((week) => week.is_published).length)} published`}
              onClick={() => onNavigate('/teacher/assignments')}
            />
            <StatCard
              label="CATs"
              icon={Timer}
              value={count(cats.length)}
              note={`${count(cats.filter((w) => catStatus(w) === 'open').length)} open now, ${count(
                cats.filter((w) => catStatus(w) === 'upcoming').length
              )} upcoming`}
              onClick={() => onNavigate('/teacher/cats')}
            />
            <StatCard
              label="Pending assignments"
              icon={Hourglass}
              value={count(missing)}
              note="Not yet completed by a student"
              onClick={() => onNavigate('/teacher/students/pending')}
            />
            <StatCard
              label="Completed assignments"
              icon={CheckCircle2}
              value={count(completed)}
              note={`of ${count(completed + missing)}, counted per student`}
              onClick={() => onNavigate('/teacher/students')}
            />
            <StatCard
              label="Submissions"
              icon={Send}
              value={count(evaluation.total)}
              note={`${count(evaluation.daily[evaluation.daily.length - 1].count)} today`}
              onClick={() => onNavigate('/teacher/submissions')}
            />
            <StatCard
              label="Waiting to be scored"
              icon={ListChecks}
              value={count(evaluation.pending)}
              note={`${count(evaluation.failed)} failed`}
              onClick={() =>
                onNavigate(`/teacher/submissions/${evaluation.failed > 0 ? 'failed' : 'pending'}`)
              }
            />
          </div>
        )}
      </section>

      {data && evaluation && weeks && (
        <>
          <div className="dashboard-charts dashboard-charts-even">
            <section className="portal-section subsection">
              <h2 className="subsection-title">Needs your attention</h2>
              {attention.length === 0 ? (
                <p className="muted-text">Nothing to do right now.</p>
              ) : (
                <>
                  <FeedList items={attention.slice(0, MAX_ATTENTION)} />
                  {attention.length > MAX_ATTENTION && (
                    <p className="muted-text">
                      and {attention.length - MAX_ATTENTION} more. Open Weekly assignments or CATs above to see
                      them.
                    </p>
                  )}
                </>
              )}
            </section>
            <section className="portal-section subsection">
              <h2 className="subsection-title">Recent activity</h2>
              {activity.length === 0 ? (
                <p className="muted-text">
                  New students and submissions appear here. Share a join code to begin.
                </p>
              ) : (
                <FeedList items={activity} />
              )}
            </section>
          </div>

          <div className="dashboard-charts">
            <section className="portal-section subsection">
              <h2 className="subsection-title">
                Submissions per day, last {evaluation.daily.length} days
              </h2>
              {evaluation.daily.some((d) => d.count > 0) ? (
                <DailyColumns days={evaluation.daily} />
              ) : (
                <p className="muted-text">Nobody submitted code in these days.</p>
              )}
            </section>
            <section className="portal-section subsection">
              <h2 className="subsection-title">Scoring of all submissions</h2>
              <BarList items={scoringItems(evaluation)} unit="submissions" />
              <p className="muted-text">
                {evaluation.average_percent === null
                  ? 'No submission has been scored yet.'
                  : `The average score is ${evaluation.average_percent}%.`}
              </p>
            </section>
          </div>

          <section className="portal-section subsection">
            <h2 className="subsection-title">CATs open now and coming next</h2>
            {nextCats.length === 0 ? (
              <p className="muted-text">No published CAT is open or planned.</p>
            ) : (
              <CatTable cats={nextCats} area="teacher" onNavigate={onNavigate} />
            )}
          </section>
        </>
      )}
    </div>
  );
};
