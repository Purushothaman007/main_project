import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { clearStoredToken, getMeApi, getStoredToken } from './api/client';
import { PortalLayout } from './components/PortalLayout';
import { LoginPage } from './pages/LoginPage';
import { AccountSetup } from './pages/ProfilePage';
import { RegisterPage } from './pages/RegisterPage';
import { User, UserRole } from './types/auth';
import { changePage, isSamePage, scrollPageTo } from './utils/pageTransition';

/** Each role downloads only the pages of its own portal. */
const PORTALS = {
  admin: lazy(() => import('./pages/AdminPortal').then((m) => ({ default: m.AdminPortal }))),
  teacher: lazy(() => import('./pages/TeacherPortal').then((m) => ({ default: m.TeacherPortal }))),
  student: lazy(() => import('./pages/StudentPortal').then((m) => ({ default: m.StudentPortal }))),
};

/** The first page after a sign-in. */
const ROLE_HOME: Record<UserRole, string> = {
  admin: '/admin',
  teacher: '/teacher/labs',
  student: '/student/labs',
};

const ADMIN_ROUTE_RE =
  /^\/admin(\/(teachers|accounts|labs(\/\d+)?|assignments|cats|evaluation(\/(done|pending|failed|unscored))?|materials))?$/;
const TEACHER_PAGE_RE =
  /^\/teacher(\/(labs|assignments|cats|materials|students(\/(pending|completed))?|submissions(\/(done|pending|failed|unscored))?))?$/;
const TEACHER_BANK_RE = /^\/teacher\/question-bank(\/(new|\d+(\/tests)?))?$/;
const TEACHER_LAB_DETAIL_RE = /^\/teacher\/labs\/\d+(\/students\/\d+)?$/;
const TEACHER_WEEK_NEW_RE = /^\/teacher\/labs\/\d+\/(weeks|cats)\/new$/;
const TEACHER_WEEK_RE =
  /^\/teacher\/labs\/\d+\/weeks\/\d+(\/(edit|questions|materials|submissions(\/\d+)?|scores|statistics|students))?$/;
const TEACHER_QUESTION_NEW_RE = /^\/teacher\/labs\/\d+\/weeks\/\d+\/questions\/new$/;
const TEACHER_QUESTION_EDIT_RE = /^\/teacher\/labs\/\d+\/weeks\/\d+\/questions\/\d+\/edit$/;
const TEACHER_QUESTION_TESTS_RE = /^\/teacher\/labs\/\d+\/weeks\/\d+\/questions\/\d+\/tests$/;

const isAllowedTeacherRoute = (path: string): boolean => {
  return (
    TEACHER_PAGE_RE.test(path) ||
    TEACHER_BANK_RE.test(path) ||
    path === '/teacher/labs/new' ||
    TEACHER_LAB_DETAIL_RE.test(path) ||
    TEACHER_WEEK_NEW_RE.test(path) ||
    TEACHER_WEEK_RE.test(path) ||
    TEACHER_QUESTION_NEW_RE.test(path) ||
    TEACHER_QUESTION_EDIT_RE.test(path) ||
    TEACHER_QUESTION_TESTS_RE.test(path)
  );
};

const STUDENT_PAGE_RE =
  /^\/student(\/(labs|join|cats|materials|progress|assignments(\/(pending|completed))?))?$/;
const STUDENT_LAB_DETAIL_RE = /^\/student\/labs\/\d+$/;
const STUDENT_WEEK_DETAIL_RE =
  /^\/student\/labs\/\d+\/(cats\/\d+|weeks\/\d+(\/(instructions|materials))?)$/;
const STUDENT_QUESTION_RE = /^\/student\/labs\/\d+\/weeks\/\d+\/questions\/\d+$/;

const isAllowedStudentRoute = (path: string): boolean => {
  return (
    STUDENT_PAGE_RE.test(path) ||
    STUDENT_LAB_DETAIL_RE.test(path) ||
    STUDENT_WEEK_DETAIL_RE.test(path) ||
    STUDENT_QUESTION_RE.test(path)
  );
};

const normalizePath = (pathname: string): string => {
  if (pathname.length > 1 && pathname.endsWith('/')) {
    return pathname.slice(0, -1);
  }
  return pathname;
};

export const App: React.FC = () => {
  const [user, setUser] = useState<User | null>(null);
  const [isCheckingAuth, setIsCheckingAuth] = useState<boolean>(
    Boolean(getStoredToken())
  );
  const [path, setPath] = useState<string>(() =>
    normalizePath(window.location.pathname)
  );

  const pathRef = useRef(path);

  const showPage = useCallback((nextPath: string, scrollTop: number) => {
    const previous = pathRef.current;
    pathRef.current = nextPath;
    if (isSamePage(previous, nextPath)) {
      setPath(nextPath);
      return;
    }
    changePage(previous, nextPath, () => {
      flushSync(() => setPath(nextPath));
      scrollPageTo(scrollTop);
    });
  }, []);

  const navigate = useCallback(
    (nextPath: string, replace = false) => {
      const normalized = normalizePath(nextPath);
      if (replace) {
        // Redirects after a sign-in or from a wrong address are not animated.
        window.history.replaceState(null, '', normalized);
        pathRef.current = normalized;
        setPath(normalized);
        return;
      }
      if (normalizePath(window.location.pathname) !== normalized) {
        // The back button returns to the same place in a long list.
        window.history.replaceState({ scrollTop: window.scrollY }, '');
        window.history.pushState(null, '', normalized);
      }
      showPage(normalized, 0);
    },
    [showPage]
  );

  useEffect(() => {
    window.history.scrollRestoration = 'manual';
    const handlePopState = (event: PopStateEvent) => {
      showPage(normalizePath(window.location.pathname), event.state?.scrollTop ?? 0);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [showPage]);

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setIsCheckingAuth(false);
      return;
    }

    let cancelled = false;
    getMeApi()
      .then((currentUser) => {
        if (!cancelled) {
          setUser(currentUser);
        }
      })
      .catch(() => {
        clearStoredToken();
        if (!cancelled) {
          setUser(null);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsCheckingAuth(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const handleAuthSuccess = useCallback(
    (authenticatedUser: User) => {
      setUser(authenticatedUser);
      navigate(ROLE_HOME[authenticatedUser.role], true);
    },
    [navigate]
  );

  const handleLogout = useCallback(() => {
    clearStoredToken();
    setUser(null);
    navigate('/login', true);
  }, [navigate]);

  // Enforce route guards
  useEffect(() => {
    if (isCheckingAuth) {
      return;
    }

    if (!user) {
      if (path !== '/login' && path !== '/register') {
        navigate('/login', true);
      }
      return;
    }

    if (path === '/profile') {
      return;
    }

    const expectedHome = ROLE_HOME[user.role];
    if (user.role === 'admin' && ADMIN_ROUTE_RE.test(path)) {
      return;
    }
    if (user.role === 'teacher' && isAllowedTeacherRoute(path)) {
      return;
    }
    if (user.role === 'student' && isAllowedStudentRoute(path)) {
      return;
    }
    if (path !== expectedHome) {
      navigate(expectedHome, true);
    }
  }, [isCheckingAuth, user, path, navigate]);

  if (isCheckingAuth) {
    return (
      <div className="auth-shell">
        <p className="loading-text">Verifying session...</p>
      </div>
    );
  }

  if (!user) {
    if (path === '/register') {
      return (
        <RegisterPage
          onAuthSuccess={handleAuthSuccess}
          onNavigateLogin={() => navigate('/login')}
        />
      );
    }
    return (
      <LoginPage
        onAuthSuccess={handleAuthSuccess}
        onNavigateRegister={() => navigate('/register')}
      />
    );
  }

  if (user.role !== 'admin' && (user.must_change_password || !user.profile_completed)) {
    return (
      <PortalLayout
        title={user.role === 'teacher' ? 'Teacher Portal' : 'Student Portal'}
        onLogout={handleLogout}
      >
        <AccountSetup user={user} onSaved={setUser} />
      </PortalLayout>
    );
  }

  const Portal = PORTALS[user.role];
  return (
    <Suspense
      fallback={
        <div className="auth-shell">
          <p className="loading-text">Loading...</p>
        </div>
      }
    >
      <Portal
        user={user}
        currentPath={path}
        onNavigate={navigate}
        onLogout={handleLogout}
        onUserChange={setUser}
      />
    </Suspense>
  );
};

export default App;
