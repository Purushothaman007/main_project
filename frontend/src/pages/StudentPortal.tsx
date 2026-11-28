import React from 'react';
import { PortalLayout } from '../components/PortalLayout';
import { User } from '../types/auth';

interface StudentPortalProps {
  user: User;
  onLogout: () => void;
}

export const StudentPortal: React.FC<StudentPortalProps> = ({ user, onLogout }) => {
  return (
    <PortalLayout title="Student Portal" user={user} onLogout={onLogout}>
      <section className="portal-section">
        <div className="section-header">
          <h1>Student Portal</h1>
          <p>
            You are signed in as <strong>{user.name}</strong> ({user.email}).
          </p>
        </div>

        <div className="status-box">
          <p className="status-box-title">Authentication verified</p>
          <p className="status-box-text">
            Your student account is active. Lab enrollment and coding exercises
            will be added in upcoming phases.
          </p>
        </div>
      </section>
    </PortalLayout>
  );
};
