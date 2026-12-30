import React, { useState } from 'react';
import { extractApiError, loginApi, setStoredToken } from '../api/client';
import { User } from '../types/auth';

interface LoginPageProps {
  onAuthSuccess: (user: User) => void;
  onNavigateRegister: () => void;
}

export const LoginPage: React.FC<LoginPageProps> = ({
  onAuthSuccess,
  onNavigateRegister,
}) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setIsSubmitting(true);

    try {
      const response = await loginApi({
        email: email.trim(),
        password,
      });
      setStoredToken(response.access_token);
      onAuthSuccess(response.user);
    } catch (err) {
      setError(extractApiError(err, 'Unable to sign in. Please try again.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="auth-shell">
      <div className="auth-panel">
        <div className="auth-header">
          <p className="auth-kicker">College Coding Lab</p>
          <h1>Sign in</h1>
          <p className="auth-subtitle">
            Enter your institutional email and password to continue.
          </p>
        </div>

        {error && (
          <div className="alert alert-error" role="alert">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="form-stack">
          <div className="field">
            <label htmlFor="login-email">Email</label>
            <input
              id="login-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@college.edu"
              disabled={isSubmitting}
            />
          </div>

          <div className="field">
            <label htmlFor="login-password">Password</label>
            <input
              id="login-password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter your password"
              disabled={isSubmitting}
            />
          </div>

          <button
            type="submit"
            className="btn btn-primary btn-full"
            disabled={isSubmitting}
          >
            {isSubmitting ? 'Signing in...' : 'Sign in'}
          </button>
        </form>

        <div className="auth-footer">
          <span>New student?</span>
          <button
            type="button"
            className="link-button"
            onClick={onNavigateRegister}
            disabled={isSubmitting}
          >
            Create a student account
          </button>
        </div>
        <p className="auth-note">Forgot your password? Ask the admin to reset it.</p>
      </div>
    </div>
  );
};
