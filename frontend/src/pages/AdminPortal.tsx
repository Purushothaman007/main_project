import React, { useCallback, useEffect, useState } from 'react';
import {
  createTeacherApi,
  extractApiError,
  getAdminDashboardApi,
} from '../api/client';
import { PortalLayout, PortalNavItem } from '../components/PortalLayout';
import { AdminDashboardResponse, User } from '../types/auth';

interface AdminPortalProps {
  user: User;
  currentPath: string;
  onNavigate: (path: string) => void;
  onLogout: () => void;
}

const formatCreatedDate = (isoString: string): string => {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return isoString;
  }
  return date.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
};

export const AdminPortal: React.FC<AdminPortalProps> = ({
  user,
  currentPath,
  onNavigate,
  onLogout,
}) => {
  const isAddTeacherPage = currentPath === '/admin/teachers';

  const [dashboard, setDashboard] = useState<AdminDashboardResponse | null>(null);
  const [isLoadingDashboard, setIsLoadingDashboard] = useState(true);
  const [dashboardError, setDashboardError] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [createdTeacher, setCreatedTeacher] = useState<User | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const loadDashboard = useCallback(async () => {
    setIsLoadingDashboard(true);
    setDashboardError(null);
    try {
      const data = await getAdminDashboardApi();
      setDashboard(data);
    } catch (err) {
      setDashboardError(
        extractApiError(err, 'Unable to load dashboard summary.')
      );
    } finally {
      setIsLoadingDashboard(false);
    }
  }, []);

  useEffect(() => {
    if (!isAddTeacherPage) {
      loadDashboard();
    }
  }, [isAddTeacherPage, loadDashboard]);

  const handleCreateTeacher = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setCreatedTeacher(null);
    setIsSubmitting(true);

    try {
      const teacher = await createTeacherApi({
        name: name.trim(),
        email: email.trim(),
        password,
      });
      setCreatedTeacher(teacher);
      setName('');
      setEmail('');
      setPassword('');
    } catch (err) {
      setError(extractApiError(err, 'Could not create teacher account.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const navItems: PortalNavItem[] = [
    {
      label: 'Dashboard',
      active: !isAddTeacherPage,
      onClick: () => onNavigate('/admin'),
    },
    {
      label: 'Add Teacher',
      active: isAddTeacherPage,
      onClick: () => {
        setError(null);
        setCreatedTeacher(null);
        onNavigate('/admin/teachers');
      },
    },
  ];

  return (
    <PortalLayout
      title="Admin Portal"
      user={user}
      onLogout={onLogout}
      navItems={navItems}
    >
      {!isAddTeacherPage ? (
        <section className="portal-section">
          <div className="section-header">
            <h1>Dashboard</h1>
            <p>Current faculty and student accounts registered in the system.</p>
          </div>

          {dashboardError && (
            <div className="alert alert-error" role="alert">
              {dashboardError}
            </div>
          )}

          {isLoadingDashboard ? (
            <p className="loading-text">Loading dashboard...</p>
          ) : dashboard ? (
            <>
              <div className="stats-grid">
                <div className="stat-box">
                  <span className="stat-label">Total Teachers</span>
                  <span className="stat-value">{dashboard.total_teachers}</span>
                </div>
                <div className="stat-box">
                  <span className="stat-label">Total Students</span>
                  <span className="stat-value">{dashboard.total_students}</span>
                </div>
              </div>

              <div className="subsection">
                <h2 className="subsection-title">Recently Added Teachers</h2>
                {dashboard.recent_teachers.length === 0 ? (
                  <p className="muted-text">
                    No teacher accounts have been created yet.
                  </p>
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
                        {dashboard.recent_teachers.map((teacher) => (
                          <tr key={teacher.id}>
                            <td>{teacher.name}</td>
                            <td>{teacher.email}</td>
                            <td>{formatCreatedDate(teacher.created_at)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          ) : null}
        </section>
      ) : (
        <section className="portal-section">
          <div className="section-header">
            <h1>Add Teacher</h1>
            <p>
              Provision a faculty account with an initial password. Teachers can
              sign in immediately on the shared login page.
            </p>
          </div>

          {createdTeacher && (
            <div className="alert alert-success" role="status">
              Teacher account created for <strong>{createdTeacher.name}</strong> (
              {createdTeacher.email}).
            </div>
          )}

          {error && (
            <div className="alert alert-error" role="alert">
              {error}
            </div>
          )}

          <form onSubmit={handleCreateTeacher} className="form-stack form-narrow">
            <div className="field">
              <label htmlFor="teacher-name">Teacher Name</label>
              <input
                id="teacher-name"
                type="text"
                required
                minLength={2}
                maxLength={100}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Prof. Ranjith Kumar"
                disabled={isSubmitting}
              />
            </div>

            <div className="field">
              <label htmlFor="teacher-email">Email</label>
              <input
                id="teacher-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="faculty@college.edu"
                disabled={isSubmitting}
              />
            </div>

            <div className="field">
              <label htmlFor="teacher-password">Initial Password</label>
              <input
                id="teacher-password"
                type="password"
                required
                minLength={6}
                maxLength={128}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 6 characters"
                disabled={isSubmitting}
              />
            </div>

            <div>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={isSubmitting}
              >
                {isSubmitting ? 'Creating account...' : 'Create Teacher'}
              </button>
            </div>
          </form>
        </section>
      )}
    </PortalLayout>
  );
};
