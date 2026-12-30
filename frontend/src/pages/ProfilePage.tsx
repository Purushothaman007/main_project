import React, { useEffect, useState } from 'react';
import {
  changePasswordApi,
  extractApiError,
  getProfileApi,
  saveProfileApi,
} from '../api/client';
import { Profile, User } from '../types/auth';

export const ChangePasswordForm: React.FC<{ onSaved: (user: User) => void }> = ({
  onSaved,
}) => {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (next !== repeat) {
      setError('The new passwords do not match.');
      return;
    }
    setError(null);
    setIsSaving(true);
    try {
      const user = await changePasswordApi(current, next);
      setCurrent('');
      setNext('');
      setRepeat('');
      onSaved(user);
    } catch (err) {
      setError(extractApiError(err, 'Could not change the password.'));
    } finally {
      setIsSaving(false);
    }
  };

  const field = (
    id: string,
    label: string,
    value: string,
    onChange: (value: string) => void,
    isNew: boolean
  ) => (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="password"
        required
        minLength={isNew ? 8 : 1}
        maxLength={128}
        autoComplete={isNew ? 'new-password' : 'current-password'}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={isSaving}
      />
    </div>
  );

  return (
    <form onSubmit={handleSubmit} className="form-stack form-narrow">
      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}
      {field('password-current', 'Current password', current, setCurrent, false)}
      {field('password-new', 'New password (at least 8 characters)', next, setNext, true)}
      {field('password-repeat', 'New password again', repeat, setRepeat, true)}
      <div>
        <button type="submit" className="btn btn-primary" disabled={isSaving}>
          {isSaving ? 'Saving...' : 'Change Password'}
        </button>
      </div>
    </form>
  );
};

/** Personal details. Teachers have the same fields as students, except the roll number. */
export const ProfileForm: React.FC<{ user: User; onSaved: (user: User) => void }> = ({
  user,
  onSaved,
}) => {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getProfileApi()
      .then((data) => {
        if (!cancelled) setProfile(data);
      })
      .catch((err) => {
        if (!cancelled) setError(extractApiError(err, 'Unable to load your details.'));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!profile) {
    return error ? (
      <div className="alert alert-error" role="alert">
        {error}
      </div>
    ) : (
      <p className="loading-text">Loading your details...</p>
    );
  }

  const change = (changes: Partial<Profile>) => setProfile({ ...profile, ...changes });

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setIsSaving(true);
    try {
      const saved = await saveProfileApi({
        name: profile.name,
        roll_no: user.role === 'student' ? profile.roll_no : null,
        department: profile.department ?? '',
        date_of_birth: profile.date_of_birth ?? '',
        phone: profile.phone ?? '',
        address: profile.address ?? '',
        blood_group: profile.blood_group ?? '',
      });
      onSaved(saved);
    } catch (err) {
      setError(extractApiError(err, 'Could not save your details.'));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="form-stack">
      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}
      <div className="form-row-2">
        {user.role === 'student' && (
          <div className="field">
            <label htmlFor="profile-roll">Roll number</label>
            <input
              id="profile-roll"
              required
              maxLength={30}
              value={profile.roll_no ?? ''}
              onChange={(e) => change({ roll_no: e.target.value.toUpperCase() })}
              disabled={isSaving}
            />
          </div>
        )}
        <div className="field">
          <label htmlFor="profile-name">Full name</label>
          <input
            id="profile-name"
            required
            minLength={2}
            maxLength={100}
            autoComplete="name"
            value={profile.name}
            onChange={(e) => change({ name: e.target.value })}
            disabled={isSaving}
          />
        </div>
        <div className="field">
          <label htmlFor="profile-email">Email</label>
          <input id="profile-email" value={profile.email} disabled />
        </div>
        <div className="field">
          <label htmlFor="profile-department">Department</label>
          <select
            id="profile-department"
            required
            value={profile.department ?? ''}
            onChange={(e) => change({ department: e.target.value })}
            disabled={isSaving}
          >
            <option value="">Select department</option>
            {profile.departments.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="profile-dob">Date of birth</label>
          <input
            id="profile-dob"
            type="date"
            required
            max={new Date().toISOString().slice(0, 10)}
            value={profile.date_of_birth ?? ''}
            onChange={(e) => change({ date_of_birth: e.target.value })}
            disabled={isSaving}
          />
        </div>
        <div className="field">
          <label htmlFor="profile-phone">Phone number</label>
          <input
            id="profile-phone"
            type="tel"
            required
            maxLength={20}
            autoComplete="tel"
            placeholder="10-digit mobile number"
            value={profile.phone ?? ''}
            onChange={(e) => change({ phone: e.target.value })}
            disabled={isSaving}
          />
        </div>
        <div className="field">
          <label htmlFor="profile-blood">Blood group</label>
          <select
            id="profile-blood"
            required
            value={profile.blood_group ?? ''}
            onChange={(e) => change({ blood_group: e.target.value })}
            disabled={isSaving}
          >
            <option value="">Select blood group</option>
            {profile.blood_groups.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </div>
      </div>
      <div className="field">
        <label htmlFor="profile-address">Address</label>
        <textarea
          id="profile-address"
          rows={3}
          required
          minLength={5}
          maxLength={500}
          autoComplete="street-address"
          value={profile.address ?? ''}
          onChange={(e) => change({ address: e.target.value })}
          disabled={isSaving}
        />
      </div>
      <div>
        <button type="submit" className="btn btn-primary" disabled={isSaving}>
          {isSaving ? 'Saving...' : 'Save Details'}
        </button>
      </div>
    </form>
  );
};

/** Shown after sign-in until the password is changed and the details are filled in. */
export const AccountSetup: React.FC<{ user: User; onSaved: (user: User) => void }> = ({
  user,
  onSaved,
}) => (
  <section className="portal-section">
    <div className="section-header">
      <h1>{user.must_change_password ? 'Choose Your Own Password' : 'Complete Your Details'}</h1>
      <p>
        {user.must_change_password
          ? 'You signed in with a password from the admin. Choose your own to continue.'
          : 'We need these details once before you can continue.'}
      </p>
    </div>
    {user.must_change_password ? (
      <ChangePasswordForm onSaved={onSaved} />
    ) : (
      <ProfileForm user={user} onSaved={onSaved} />
    )}
  </section>
);

export const ProfilePage: React.FC<{ user: User; onSaved: (user: User) => void }> = ({
  user,
  onSaved,
}) => {
  const [notice, setNotice] = useState<string | null>(null);
  const saved = (message: string) => (next: User) => {
    setNotice(message);
    onSaved(next);
  };

  return (
    <section className="portal-section">
      <div className="section-header">
        <h1>My Profile</h1>
      </div>
      {notice && (
        <div className="alert alert-success" role="status">
          {notice}
        </div>
      )}
      <div className="section-stack">
        {user.role !== 'admin' && (
          <ProfileForm user={user} onSaved={saved('Your details are saved.')} />
        )}
        <div className="subsection">
          <h2 className="subsection-title">Change password</h2>
          <ChangePasswordForm onSaved={saved('Your password is changed.')} />
        </div>
      </div>
    </section>
  );
};
