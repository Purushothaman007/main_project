import { ArrowLeft, Crown, FlaskConical, Users } from 'lucide-react';
import React from 'react';

/** The button at the top of a page that opens the page above it. */
export const BackLink: React.FC<{ onClick: () => void; children: React.ReactNode }> = ({
  onClick,
  children,
}) => (
  <button type="button" className="back-link" onClick={onClick}>
    <ArrowLeft size={15} aria-hidden="true" />
    <span>{children}</span>
  </button>
);

/** Whether a teacher created the lab or was added to it. */
export const RoleBadge: React.FC<{ isOwner: boolean; children: React.ReactNode }> = ({
  isOwner,
  children,
}) => {
  const Icon = isOwner ? Crown : Users;
  return (
    <span className={`role-badge role-badge-${isOwner ? 'owner' : 'shared'}`}>
      <Icon size={12} aria-hidden="true" />
      {children}
    </span>
  );
};

/** The name of a lab at the top of its page. */
export const LabHeading: React.FC<{
  name: string;
  description: string | null;
  badge?: React.ReactNode;
  children?: React.ReactNode;
}> = ({ name, description, badge, children }) => (
  <div className="lab-heading">
    <span className="lab-heading-icon" aria-hidden="true">
      <FlaskConical size={22} />
    </span>
    <div className="lab-heading-text">
      <div className="lab-title-row">
        <h1>{name}</h1>
        {badge}
      </div>
      {description && <p className="lab-detail-description">{description}</p>}
      {children}
    </div>
  </div>
);
