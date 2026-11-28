import React from 'react';
import { PortalLayout } from '../components/PortalLayout';
import { User } from '../types/auth';

interface TeacherPortalProps {
  user: User;
  onLogout: () => void;
}

export const TeacherPortal: React.FC<TeacherPortalProps> = ({ user, onLogout }) => {
  return (
    <PortalLayout title="Teacher Portal" user={user} onLogout={onLogout}>
      <section className="portal-section">
        <div className="section-header">
          <h1>Teacher Portal</h1>
          <p>
            You are signed in as <strong>{user.name}</strong> ({user.email}).
          </p>
        </div>

        <div className="status-box">
          <p className="status-box-title">Authentication verified</p>
          <p className="status-box-text">
            Your teacher account is active. Lab creation, assignments, and CAT
            monitoring will be added in upcoming phases.
          </p>
        </div>
      </section>
    </PortalLayout>
  );
};
