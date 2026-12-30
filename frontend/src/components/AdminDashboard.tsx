import {
  BookOpen,
  CheckCircle2,
  ClipboardList,
  FlaskConical,
  GraduationCap,
  Hourglass,
  Send,
  Timer,
  UserCog,
  Users,
} from 'lucide-react';
import React from 'react';
import { getAdminDashboardApi } from '../api/client';
import { SCORING_LABELS, ScoringStatus } from '../types/admin';
import { formatFileSize } from '../types/studyMaterial';
import { formatDate } from '../utils/format';
import { BarList, count, DailyColumns, RefreshButton, StatCard } from './AdminShared';
import { CatTable } from './AdminWeeks';
import { languageName } from './SubmissionList';
import { ErrorAlert, useLoaded } from './TeacherWeekMarks';

/** The dashboard numbers, also used by the Evaluation page. */
export const useAdminDashboard = () =>
  useLoaded(getAdminDashboardApi, 'Unable to load dashboard summary.', 'admin-dashboard');

export const scoringItems = (numbers: Record<ScoringStatus, number>) =>
  (Object.keys(SCORING_LABELS) as ScoringStatus[]).map((status) => ({
    label: SCORING_LABELS[status],
    value: numbers[status],
  }));

export const languageItems = (byLanguage: Record<string, number>) =>
  Object.entries(byLanguage).map(([language, value]) => ({
    label: languageName(language),
    value,
  }));

export const AdminDashboard: React.FC<{ onNavigate: (path: string) => void }> = ({
  onNavigate,
}) => {
  const { data, error, reload } = useAdminDashboard();
  const evaluation = data?.evaluation;

  return (
    <div className="section-stack">
      <section className="portal-section">
        <div className="section-header section-header-row">
          <div>
            <h1>Dashboard</h1>
            <p>Accounts, labs, exams and submissions in the whole system.</p>
          </div>
          <RefreshButton onClick={reload} />
        </div>

        <ErrorAlert message={error} />

        {!data || !evaluation ? (
          !error && <p className="loading-text">Loading dashboard...</p>
        ) : (
          <div className="stats-grid stats-grid-wide dashboard-stats">
            <StatCard
              label="Total Students"
              icon={GraduationCap}
              value={count(data.total_students)}
              onClick={() => onNavigate('/admin/accounts')}
            />
            <StatCard
              label="Total Teachers"
              icon={Users}
              value={count(data.total_teachers)}
              onClick={() => onNavigate('/admin/accounts')}
            />
            <StatCard
              label="Accounts not set up"
              icon={UserCog}
              value={count(data.unfinished_accounts)}
              note="First sign-in not finished"
              onClick={() => onNavigate('/admin/accounts')}
            />
            <StatCard
              label="Labs"
              icon={FlaskConical}
              value={count(data.total_labs)}
              note={`${count(data.active_labs)} active in the last ${data.active_days} days`}
              onClick={() => onNavigate('/admin/labs')}
            />
            <StatCard
              label="Weekly assignments"
              icon={ClipboardList}
              value={count(data.total_assignments)}
              note={`${count(data.published_assignments)} published`}
              onClick={() => onNavigate('/admin/assignments')}
            />
            <StatCard
              label="CATs"
              icon={Timer}
              value={count(data.total_cats)}
              note={`${count(data.open_cats)} open now, ${count(data.upcoming_cats)} upcoming`}
              onClick={() => onNavigate('/admin/cats')}
            />
            <StatCard
              label="Study materials"
              icon={BookOpen}
              value={count(data.total_materials)}
              note={formatFileSize(data.materials_size)}
              onClick={() => onNavigate('/admin/materials')}
            />
            <StatCard
              label="Submissions"
              icon={Send}
              value={count(evaluation.total)}
              note={`${count(evaluation.daily[evaluation.daily.length - 1].count)} today`}
              onClick={() => onNavigate('/admin/evaluation')}
            />
            <StatCard
              label="Scored"
              icon={CheckCircle2}
              value={count(evaluation.done)}
              note={
                evaluation.average_percent === null
                  ? 'No scores yet'
                  : `Average score ${evaluation.average_percent}%`
              }
              onClick={() => onNavigate('/admin/evaluation/done')}
            />
            <StatCard
              label="Waiting to be scored"
              icon={Hourglass}
              value={count(evaluation.pending)}
              note={`${count(evaluation.failed)} failed`}
              onClick={() =>
                onNavigate(`/admin/evaluation/${evaluation.failed > 0 ? 'failed' : 'pending'}`)
              }
            />
          </div>
        )}
      </section>

      {data && evaluation && (
        <>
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
            <section className="portal-section section-stack">
              <div className="subsection">
                <h2 className="subsection-title">Scoring of all submissions</h2>
                <BarList items={scoringItems(evaluation)} unit="submissions" />
              </div>
              <div className="subsection">
                <h2 className="subsection-title">Languages</h2>
                {evaluation.total === 0 ? (
                  <p className="muted-text">There are no submissions yet.</p>
                ) : (
                  <BarList items={languageItems(evaluation.by_language)} unit="submissions" />
                )}
              </div>
            </section>
          </div>

          <section className="portal-section subsection">
            <h2 className="subsection-title">CATs open now and coming next</h2>
            {data.next_cats.length === 0 ? (
              <p className="muted-text">No published CAT is open or planned.</p>
            ) : (
              <CatTable cats={data.next_cats} onNavigate={onNavigate} />
            )}
          </section>

          <section className="portal-section subsection">
            <h2 className="subsection-title">Recently Added Teachers</h2>
            {data.recent_teachers.length === 0 ? (
              <p className="muted-text">No teacher accounts have been created yet.</p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Email</th>
                      <th>Created</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.recent_teachers.map((teacher) => (
                      <tr key={teacher.id}>
                        <td>{teacher.name}</td>
                        <td>{teacher.email}</td>
                        <td>{formatDate(teacher.created_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
};
