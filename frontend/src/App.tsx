import React, { useCallback, useEffect, useState } from 'react';
import { clearStoredToken, getMeApi, getStoredToken } from './api/client';
import { AdminPortal } from './pages/AdminPortal';
import { LoginPage } from './pages/LoginPage';
import { RegisterPage } from './pages/RegisterPage';
import { StudentPortal } from './pages/StudentPortal';
import { TeacherPortal } from './pages/TeacherPortal';
import { User, UserRole } from './types/auth';

const ROLE_HOME: Record<UserRole, string> = {
  admin: '/admin',
  teacher: '/teacher',
  student: '/student',
};

const ADMIN_ROUTES = new Set(['/admin', '/admin/teachers']);
const TEACHER_LAB_DETAIL_RE = /^\/teacher\/labs\/\d+$/;
const TEACHER_WEEK_NEW_RE = /^\/teacher\/labs\/\d+\/weeks\/new$/;
const TEACHER_WEEK_DETAIL_RE = /^\/teacher\/labs\/\d+\/weeks\/\d+$/;
const TEACHER_WEEK_EDIT_RE = /^\/teacher\/labs\/\d+\/weeks\/\d+\/edit$/;
const TEACHER_QUESTION_NEW_RE = /^\/teacher\/labs\/\d+\/weeks\/\d+\/questions\/new$/;
const TEACHER_QUESTION_EDIT_RE = /^\/teacher\/labs\/\d+\/weeks\/\d+\/questions\/\d+\/edit$/;
const TEACHER_QUESTION_TESTS_RE = /^\/teacher\/labs\/\d+\/weeks\/\d+\/questions\/\d+\/tests$/;
const TEACHER_WEEK_SUBMISSIONS_RE = /^\/teacher\/labs\/\d+\/weeks\/\d+\/submissions$/;

const isAllowedTeacherRoute = (path: string): boolean => {
  return (
    path === '/teacher' ||
    path === '/teacher/labs/new' ||
    TEACHER_LAB_DETAIL_RE.test(path) ||
    TEACHER_WEEK_NEW_RE.test(path) ||
    TEACHER_WEEK_DETAIL_RE.test(path) ||
    TEACHER_WEEK_EDIT_RE.test(path) ||
    TEACHER_QUESTION_NEW_RE.test(path) ||
    TEACHER_QUESTION_EDIT_RE.test(path) ||
    TEACHER_QUESTION_TESTS_RE.test(path) ||
    TEACHER_WEEK_SUBMISSIONS_RE.test(path)
  );
};

const STUDENT_LAB_DETAIL_RE = /^\/student\/labs\/\d+$/;
const STUDENT_WEEK_DETAIL_RE = /^\/student\/labs\/\d+\/weeks\/\d+$/;
const STUDENT_QUESTION_RE = /^\/student\/labs\/\d+\/weeks\/\d+\/questions\/\d+$/;

const isAllowedStudentRoute = (path: string): boolean => {
  return (
    path === '/student' ||
    path === '/student/join' ||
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

  const navigate = useCallback((nextPath: string, replace = false) => {
    const normalized = normalizePath(nextPath);
    if (normalizePath(window.location.pathname) !== normalized) {
      if (replace) {
        window.history.replaceState(null, '', normalized);
      } else {
        window.history.pushState(null, '', normalized);
      }
    }
    setPath(normalized);
  }, []);

  useEffect(() => {
    const handlePopState = () => {
      setPath(normalizePath(window.location.pathname));
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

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

    const expectedHome = ROLE_HOME[user.role];
    if (user.role === 'admin' && ADMIN_ROUTES.has(path)) {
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

  if (user.role === 'admin') {
    return (
      <AdminPortal
        user={user}
        currentPath={path}
        onNavigate={navigate}
        onLogout={handleLogout}
      />
    );
  }

  if (user.role === 'teacher') {
    return (
      <TeacherPortal
        user={user}
        currentPath={path}
        onNavigate={navigate}
        onLogout={handleLogout}
      />
    );
  }

  return (
    <StudentPortal
      user={user}
      currentPath={path}
      onNavigate={navigate}
      onLogout={handleLogout}
    />
  );
};

export default App;
