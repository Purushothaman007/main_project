import React from 'react';
import { User } from '../types/auth';

export interface PortalNavItem {
  label: string;
  active: boolean;
  onClick: () => void;
}

interface PortalLayoutProps {
  title: string;
  user: User;
  onLogout: () => void;
  navItems?: PortalNavItem[];
  variant?: 'default' | 'workspace';
  children: React.ReactNode;
}

export const PortalLayout: React.FC<PortalLayoutProps> = ({
  title,
  user,
  onLogout,
  navItems,
  variant = 'default',
  children,
}) => {
  const isWorkspace = variant === 'workspace';

  return (
    <div className={`portal-shell ${isWorkspace ? 'portal-shell-workspace' : ''}`}>
      <header className="portal-header">
        <div
          className={`portal-header-inner ${isWorkspace ? 'portal-header-workspace' : ''}`}
        >
          <div className="portal-brand">
            <span className="brand-title">College Coding Lab</span>
            <span className="brand-separator">/</span>
            <span className="brand-section">{title}</span>
          </div>

          <div className="portal-header-right">
            {isWorkspace && navItems && navItems.length > 0 && (
              <nav
                className="portal-nav-inline"
                aria-label={`${title} navigation`}
              >
                {navItems.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    className={`portal-nav-inline-link ${item.active ? 'is-active' : ''}`}
                    onClick={item.onClick}
                  >
                    {item.label}
                  </button>
                ))}
              </nav>
            )}

            <div className="portal-user-bar">
              <div className="user-identity">
                <span className="user-name">{user.name}</span>
                {!isWorkspace && (
                  <span className="user-meta">
                    {user.email} &middot;{' '}
                    <span className="role-label">{user.role}</span>
                  </span>
                )}
              </div>
              <button
                type="button"
                className={`btn btn-secondary ${isWorkspace ? 'btn-sm' : ''}`}
                onClick={onLogout}
              >
                Sign out
              </button>
            </div>
          </div>
        </div>

        {!isWorkspace && navItems && navItems.length > 0 && (
          <nav className="portal-nav" aria-label={`${title} navigation`}>
            <div className="portal-nav-inner">
              {navItems.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  className={`portal-nav-link ${item.active ? 'is-active' : ''}`}
                  onClick={item.onClick}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </nav>
        )}
      </header>

      <main className={isWorkspace ? 'portal-main-workspace' : 'portal-main'}>
        {children}
      </main>
    </div>
  );
};
