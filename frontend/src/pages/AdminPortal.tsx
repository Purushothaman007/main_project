import {
  FlaskConical,
  Gauge,
  LayoutDashboard,
  LucideIcon,
  UserPlus,
  Users,
} from 'lucide-react';
import React, { useState } from 'react';
import { createTeacherApi, extractApiError } from '../api/client';
import { AdminAccounts } from '../components/AdminAccounts';
import { AdminDashboard } from '../components/AdminDashboard';
import { AdminEvaluation } from '../components/AdminEvaluation';
import { AdminLabPage, AdminLabs } from '../components/AdminLabs';
import { AdminWeeks } from '../components/AdminWeeks';
import { MaterialsPage } from '../components/MaterialList';
import { BackLink } from '../components/PageHeader';
import { PortalLayout, PortalSidebar } from '../components/PortalLayout';
import { ScoringStatus } from '../types/admin';
import { User } from '../types/auth';
import { ProfilePage } from './ProfilePage';

interface AdminPortalProps {
  user: User;
  currentPath: string;
  onNavigate: (path: string) => void;
  onLogout: () => void;
  onUserChange: (user: User) => void;
}

const PAGES: { path: string; label: string; icon: LucideIcon }[] = [
  { path: '/admin', label: 'Dashboard', icon: LayoutDashboard },
  { path: '/admin/accounts', label: 'Accounts', icon: Users },
  { path: '/admin/teachers', label: 'Add Teacher', icon: UserPlus },
  { path: '/admin/labs', label: 'Labs', icon: FlaskConical },
  { path: '/admin/evaluation', label: 'Evaluation', icon: Gauge },
];

/** Opened from the numbers on the dashboard, so they are not in the sidebar. */
const DASHBOARD_PAGES = ['/admin/assignments', '/admin/cats', '/admin/materials'];

/** The page for a path. Add Teacher and the profile stay in the portal itself. */
const AdminPage: React.FC<{ path: string; onNavigate: (path: string) => void }> = ({
  path,
  onNavigate,
}) => {
  const [, , page, detail] = path.split('/');
  switch (page) {
    case 'accounts':
      return <AdminAccounts onNavigate={onNavigate} />;
    case 'labs':
      return detail ? (
        <AdminLabPage key={detail} labId={Number(detail)} onNavigate={onNavigate} />
      ) : (
        <AdminLabs onNavigate={onNavigate} />
      );
    case 'assignments':
      return <AdminWeeks key="lab" kind="lab" onNavigate={onNavigate} />;
    case 'cats':
      return <AdminWeeks key="cat" kind="cat" onNavigate={onNavigate} />;
    case 'evaluation':
      return (
        <AdminEvaluation scoring={(detail as ScoringStatus) ?? null} onNavigate={onNavigate} />
      );
    case 'materials':
      return <MaterialsPage area="admin" onNavigate={onNavigate} />;
    default:
      return <AdminDashboard onNavigate={onNavigate} />;
  }
};

export const AdminPortal: React.FC<AdminPortalProps> = ({
  user,
  currentPath,
  onNavigate,
  onLogout,
  onUserChange,
}) => {
  const isProfilePage = currentPath === '/profile';
  const isAddTeacherPage = currentPath === '/admin/teachers';
  const isDashboardPage = DASHBOARD_PAGES.includes(currentPath);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [createdTeacher, setCreatedTeacher] = useState<User | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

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

  const sidebar: PortalSidebar = {
    links: PAGES.map(({ path, label, icon }) => ({
      label,
      icon,
      active:
        path === '/admin'
          ? currentPath === path || isDashboardPage
          : currentPath === path || currentPath.startsWith(`${path}/`),
      onClick: () => {
        // The messages of Add Teacher are about the last account.
        setError(null);
        setCreatedTeacher(null);
        onNavigate(path);
      },
    })),
  };

  return (
    <PortalLayout
      title="Admin Portal"
      onLogout={onLogout}
      onHome={() => onNavigate('/admin')}
      onProfile={() => onNavigate('/profile')}
      isProfileOpen={isProfilePage}
      sidebar={sidebar}
    >
      {isProfilePage ? (
        <ProfilePage user={user} onSaved={onUserChange} />
      ) : !isAddTeacherPage ? (
        <>
          {isDashboardPage && (
            <BackLink onClick={() => onNavigate('/admin')}>Back to Dashboard</BackLink>
          )}
          <AdminPage path={currentPath} onNavigate={onNavigate} />
        </>
      ) : (
        <section className="portal-section">
          <div className="section-header">
            <h1>Add Teacher</h1>
            <p>
              Give the teacher this email and password. At the first sign-in they
              choose their own password and fill in their details.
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
