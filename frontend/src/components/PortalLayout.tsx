import { LogOut, LucideIcon, UserRound } from 'lucide-react';
import React, { useEffect, useRef } from 'react';
import { User } from '../types/auth';

export interface PortalNavItem {
  label: string;
  icon?: LucideIcon;
  active: boolean;
  onClick: () => void;
}

export interface PortalSidebar {
  /** Main action, shown above the links. */
  action?: { label: string; onClick: () => void };
  links: PortalNavItem[];
  /** Shows Profile and Sign out below the links. Sign out is then not in the header. */
  hasAccountLinks?: boolean;
}

interface PortalLayoutProps {
  title: string;
  user: User;
  onLogout: () => void;
  onHome?: () => void;
  onProfile?: () => void;
  isProfileOpen?: boolean;
  sidebar?: PortalSidebar;
  /** The workspace has no sidebar, to leave the full width to the code editor. */
  variant?: 'default' | 'workspace';
  children: React.ReactNode;
}

const SidebarLink: React.FC<{ item: PortalNavItem }> = ({ item }) => (
  <button
    type="button"
    className={`sidebar-link ${item.active ? 'is-active' : ''}`}
    aria-current={item.active ? 'page' : undefined}
    title={item.label}
    onClick={item.onClick}
  >
    {item.active && <span className="sidebar-marker" aria-hidden="true" />}
    {item.icon && <item.icon size={16} aria-hidden="true" />}
    {item.label}
  </button>
);

export const PortalLayout: React.FC<PortalLayoutProps> = ({
  title,
  user,
  onLogout,
  onHome,
  onProfile,
  isProfileOpen = false,
  sidebar,
  variant = 'default',
  children,
}) => {
  const isWorkspace = variant === 'workspace';
  const navRef = useRef<HTMLElement>(null);
  const hasAccountLinks = !isWorkspace && sidebar?.hasAccountLinks;
  const openLink = isProfileOpen
    ? 'Profile'
    : sidebar?.links.find((item) => item.active)?.label;

  useEffect(() => {
    // On phones the links are one row that scrolls sideways. Keep the open page in view.
    const showOpenLink = () => {
      const nav = navRef.current;
      const link = nav?.querySelector<HTMLElement>('.is-active');
      if (nav && link) nav.scrollLeft = link.offsetLeft - (nav.clientWidth - link.offsetWidth) / 2;
    };
    showOpenLink();
    // The links get wider when the web font arrives after the page.
    void document.fonts.ready.then(showOpenLink);
  }, [openLink]);

  return (
    <div className={`portal-shell ${isWorkspace ? 'portal-shell-workspace' : ''}`}>
      <header className="portal-header">
        <div
          className={`portal-header-inner ${isWorkspace ? 'portal-header-workspace' : ''}`}
        >
          <button
            type="button"
            className="portal-brand"
            title="Go to the home page"
            disabled={!onHome}
            onClick={onHome}
          >
            <span className="brand-title">College Coding Lab</span>
            <span className="brand-separator">/</span>
            <span className="brand-section">{title}</span>
          </button>

          <div className="portal-user-bar">
            {/* Teachers and students have Profile in the sidebar instead. */}
            {user.role === 'admin' && (
              <button
                type="button"
                className="user-identity user-identity-button"
                title="My profile"
                onClick={onProfile}
              >
                <span className="user-name">{user.name}</span>
                <span className="user-meta">
                  {user.email} &middot; <span className="role-label">{user.role}</span>
                </span>
              </button>
            )}
            {!hasAccountLinks && (
              <button
                type="button"
                className={`btn btn-secondary ${isWorkspace ? 'btn-sm' : ''}`}
                onClick={onLogout}
              >
                Sign out
              </button>
            )}
          </div>
        </div>
      </header>

      {isWorkspace ? (
        <main className="portal-main-workspace">{children}</main>
      ) : (
        <div className="portal-body">
          {sidebar && (
            <nav ref={navRef} className="portal-sidebar" aria-label={`${title} navigation`}>
              {sidebar.action && (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={sidebar.action.onClick}
                >
                  {sidebar.action.label}
                </button>
              )}
              {sidebar.links.map((item) => (
                <SidebarLink key={item.label} item={item} />
              ))}
              {hasAccountLinks && (
                <div className="sidebar-account">
                  {onProfile && (
                    <SidebarLink
                      item={{
                        label: 'Profile',
                        icon: UserRound,
                        active: isProfileOpen,
                        onClick: onProfile,
                      }}
                    />
                  )}
                  <SidebarLink
                    item={{ label: 'Sign out', icon: LogOut, active: false, onClick: onLogout }}
                  />
                </div>
              )}
            </nav>
          )}
          <main className="portal-main">{children}</main>
        </div>
      )}
    </div>
  );
};
