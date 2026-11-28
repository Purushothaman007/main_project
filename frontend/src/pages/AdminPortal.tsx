import React, { useState } from 'react';
import { createTeacherApi, extractApiError } from '../api/client';
import { PortalLayout } from '../components/PortalLayout';
import { User } from '../types/auth';

interface AdminPortalProps {
  user: User;
  onLogout: () => void;
}

export const AdminPortal: React.FC<AdminPortalProps> = ({ user, onLogout }) => {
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

  return (
    <PortalLayout title="Admin Portal" user={user} onLogout={onLogout}>
      <section className="portal-section">
        <div className="section-header">
          <h1>Create Teacher Account</h1>
          <p>
            Provision a faculty account with an initial password. Teachers can sign
            in immediately on the shared login page.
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
              placeholder="e.g. Prof. Rajesh Kumar"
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
    </PortalLayout>
  );
};
