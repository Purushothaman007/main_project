import React, { useState } from 'react';
import {
  extractApiError,
  loginApi,
  registerStudentApi,
  setStoredToken,
} from '../api/client';
import { User } from '../types/auth';

interface RegisterPageProps {
  onAuthSuccess: (user: User) => void;
  onNavigateLogin: () => void;
}

export const RegisterPage: React.FC<RegisterPageProps> = ({
  onAuthSuccess,
  onNavigateLogin,
}) => {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setIsSubmitting(true);

    const cleanedName = name.trim();
    const cleanedEmail = email.trim();

    try {
      await registerStudentApi({
        name: cleanedName,
        email: cleanedEmail,
        password,
      });
      const loginResponse = await loginApi({
        email: cleanedEmail,
        password,
      });
      setStoredToken(loginResponse.access_token);
      onAuthSuccess(loginResponse.user);
    } catch (err) {
      setError(extractApiError(err, 'Registration failed. Please check your details.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="auth-shell">
      <div className="auth-panel">
        <div className="auth-header">
          <p className="auth-kicker">College Coding Lab</p>
          <h1>Student Registration</h1>
          <p className="auth-subtitle">
            Register with your name, email, and password to access the student portal.
          </p>
        </div>

        {error && (
          <div className="alert alert-error" role="alert">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="form-stack">
          <div className="field">
            <label htmlFor="register-name">Full Name</label>
            <input
              id="register-name"
              type="text"
              autoComplete="name"
              required
              minLength={2}
              maxLength={100}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Ananya Sharma"
              disabled={isSubmitting}
            />
          </div>

          <div className="field">
            <label htmlFor="register-email">Email</label>
            <input
              id="register-email"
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
            <label htmlFor="register-password">Password</label>
            <input
              id="register-password"
              type="password"
              autoComplete="new-password"
              required
              minLength={6}
              maxLength={128}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Minimum 6 characters"
              disabled={isSubmitting}
            />
          </div>

          <button
            type="submit"
            className="btn btn-primary btn-full"
            disabled={isSubmitting}
          >
            {isSubmitting ? 'Creating account...' : 'Register as Student'}
          </button>
        </form>

        <div className="auth-footer">
          <span>Already have an account?</span>
          <button
            type="button"
            className="link-button"
            onClick={onNavigateLogin}
            disabled={isSubmitting}
          >
            Back to sign in
          </button>
        </div>
      </div>
    </div>
  );
};
