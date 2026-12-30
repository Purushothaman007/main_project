import React, { useCallback, useState } from 'react';
import {
  changeRoleApi,
  extractApiError,
  getAccountApi,
  resetPasswordApi,
  searchAccountsApi,
} from '../api/client';
import { Account, ACCOUNT_STATUS_LABELS, AccountDetail, AccountStatus } from '../types/admin';
import { formatDate, formatDateTime } from '../utils/format';
import {
  EmptyBox,
  FilterSelect,
  LabLink,
  LoadMore,
  plural,
  usePages,
  useSettled,
} from './AdminShared';
import { confirmAction } from './ConfirmDialog';
import { Modal } from './Modal';
import { ErrorAlert, SearchField, useLoaded } from './TeacherWeekMarks';

const AccountStatusPill: React.FC<{ status: AccountStatus }> = ({ status }) => (
  <span className={`status-pill status-pill-${status === 'ready' ? 'published' : 'draft'}`}>
    {ACCOUNT_STATUS_LABELS[status]}
  </span>
);

/** Details of one account, its labs, and its role while the account is unused. */
const AccountWindow: React.FC<{
  account: Account;
  onChange: (account: AccountDetail) => void;
  onNavigate: (path: string) => void;
  onClose: () => void;
}> = ({ account, onChange, onNavigate, onClose }) => {
  const load = useCallback(() => getAccountApi(account.id), [account.id]);
  const { data, error, setData } = useLoaded(load, 'Unable to load this account.');
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const handleRole = async (role: 'teacher' | 'student') => {
    const effect =
      role === 'teacher'
        ? 'They can then create labs and see the work of their students.'
        : 'They then enter their roll number at the next sign-in.';
    const isConfirmed = await confirmAction({
      title: `Make ${account.name} a ${role}?`,
      message: effect,
      confirmLabel: `Change to ${role}`,
    });
    if (!isConfirmed) return;
    setSaveError(null);
    setIsSaving(true);
    try {
      const changed = await changeRoleApi(account.id, role);
      setData(changed);
      onChange(changed);
    } catch (err) {
      setSaveError(extractApiError(err, 'Could not change the role.'));
    } finally {
      setIsSaving(false);
    }
  };

  const otherRole = data?.role === 'student' ? 'teacher' : 'student';
  return (
    <Modal title={account.name} onClose={onClose}>
      <ErrorAlert message={error ?? saveError} />
      {!data ? (
        !error && <p className="loading-text">Loading account...</p>
      ) : (
        <div className="section-stack">
          <dl className="detail-list">
            <dt>Email</dt>
            <dd>{data.email}</dd>
            <dt>Role</dt>
            <dd className="role-label">{data.role}</dd>
            {data.role === 'student' && (
              <>
                <dt>Roll No</dt>
                <dd>{data.roll_no ?? '—'}</dd>
              </>
            )}
            <dt>Department</dt>
            <dd>{data.department ?? '—'}</dd>
            <dt>Status</dt>
            <dd>
              <AccountStatusPill status={data.account_status} />
            </dd>
            <dt>Registered</dt>
            <dd>{formatDate(data.created_at)}</dd>
            {data.role === 'student' && (
              <>
                <dt>Submissions</dt>
                <dd>
                  {data.submission_count}
                  {data.last_submission_at &&
                    `, last on ${formatDateTime(data.last_submission_at, true)}`}
                </dd>
              </>
            )}
          </dl>

          <div className="subsection">
            <h3 className="subsection-title">Labs</h3>
            {data.labs.length === 0 ? (
              <p className="muted-text">
                {data.role === 'student' ? 'Has not joined a lab yet.' : 'Has no labs yet.'}
              </p>
            ) : (
              <ul className="account-labs">
                {data.labs.map((lab) => (
                  <li key={lab.id}>
                    <LabLink id={lab.id} name={lab.name} onNavigate={onNavigate} />
                    <span className="muted-text">
                      {data.role === 'student' ? 'joined' : lab.is_owner ? 'created' : 'shared'}{' '}
                      {formatDate(lab.since)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="subsection">
            <h3 className="subsection-title">Role</h3>
            {data.role_locked_reason ? (
              <p className="muted-text">{data.role_locked_reason}</p>
            ) : (
              <div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={isSaving}
                  onClick={() => void handleRole(otherRole)}
                >
                  {isSaving ? 'Changing...' : `Change to ${otherRole}`}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
};

/** Finds teachers and students, shows their details and resets forgotten passwords. */
export const AdminAccounts: React.FC<{ onNavigate: (path: string) => void }> = ({
  onNavigate,
}) => {
  const [search, setSearch] = useState('');
  const [role, setRole] = useState('');
  const [status, setStatus] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [opened, setOpened] = useState<Account | null>(null);
  const [reset, setReset] = useState<{ account: Account; password: string } | null>(null);
  const q = useSettled(search.trim());

  const fetchPage = useCallback(
    (offset: number) =>
      searchAccountsApi({
        q,
        offset,
        role: (role as 'teacher' | 'student') || undefined,
        status: (status as AccountStatus) || undefined,
      }),
    [q, role, status]
  );
  const { items, setItems, hasMore, isLoading, error, loadMore } = usePages(
    fetchPage,
    'Unable to load the accounts.'
  );

  const updateAccount = (id: number, changes: Partial<Account>) =>
    setItems((prev) => prev && prev.map((a) => (a.id === id ? { ...a, ...changes } : a)));

  const handleReset = async (account: Account) => {
    const isConfirmed = await confirmAction({
      title: `Reset the password of ${account.name}?`,
      message: `The current password of ${account.email} stops working. You get a temporary one to pass on.`,
      confirmLabel: 'Reset Password',
      isDanger: true,
    });
    if (!isConfirmed) return;
    setActionError(null);
    setBusyId(account.id);
    try {
      const { temporary_password } = await resetPasswordApi(account.id);
      setReset({ account, password: temporary_password });
      updateAccount(account.id, {
        must_change_password: true,
        account_status: 'temporary_password',
      });
    } catch (err) {
      setActionError(extractApiError(err, 'Could not reset the password.'));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="portal-section">
      <div className="section-header">
        <h1>Accounts</h1>
        <p>
          Teachers and students. Click a name for the details, or reset a password that somebody
          forgot.
        </p>
      </div>

      <ErrorAlert message={error ?? actionError} />

      <div className="filter-bar">
        <SearchField label="Search accounts" value={search} onChange={setSearch} />
        <FilterSelect
          id="account-role"
          label="Role"
          value={role}
          options={[
            { value: 'student', label: 'Students' },
            { value: 'teacher', label: 'Teachers' },
          ]}
          onChange={setRole}
        />
        <FilterSelect
          id="account-status"
          label="Status"
          value={status}
          options={Object.entries(ACCOUNT_STATUS_LABELS).map(([value, label]) => ({
            value,
            label,
          }))}
          onChange={setStatus}
        />
      </div>

      {!items ? (
        !error && <p className="loading-text">Loading accounts...</p>
      ) : items.length === 0 ? (
        <EmptyBox>No accounts found.</EmptyBox>
      ) : (
        <>
          <p className="table-note" role="status">
            {hasMore
              ? `The first ${plural(items.length, 'account')} by name`
              : plural(items.length, 'account')}
          </p>
          <div className="table-wrap" aria-busy={isLoading}>
            <table className="data-table data-table-wide">
              <thead>
                <tr>
                  <th>Roll No</th>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Role</th>
                  <th>Department</th>
                  <th>Status</th>
                  <th>Registered</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {items.map((account) => (
                  <tr key={account.id}>
                    <td>{account.roll_no ?? '—'}</td>
                    <td>
                      <button
                        type="button"
                        className="link-button table-link"
                        onClick={() => setOpened(account)}
                      >
                        {account.name}
                      </button>
                    </td>
                    <td>{account.email}</td>
                    <td className="role-label">{account.role}</td>
                    <td>{account.department ?? '—'}</td>
                    <td>
                      <AccountStatusPill status={account.account_status} />
                    </td>
                    <td className="cell-nowrap">{formatDate(account.created_at)}</td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm cell-nowrap"
                        aria-label={`Reset password of ${account.name}`}
                        disabled={busyId !== null}
                        onClick={() => void handleReset(account)}
                      >
                        {busyId === account.id ? 'Resetting...' : 'Reset Password'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {hasMore && <LoadMore isLoading={isLoading} onClick={loadMore} />}
        </>
      )}

      {opened && (
        <AccountWindow
          account={opened}
          onChange={({ role: newRole, roll_no, account_status }) =>
            updateAccount(opened.id, { role: newRole, roll_no, account_status })
          }
          onNavigate={onNavigate}
          onClose={() => setOpened(null)}
        />
      )}

      {reset && (
        <Modal title="Temporary Password" onClose={() => setReset(null)}>
          <div className="form-stack">
            <p>
              Give this password to <strong>{reset.account.name}</strong>. They choose their own at
              the next sign-in.
            </p>
            <pre className="code-block temporary-password">{reset.password}</pre>
            <p className="muted-text">It is not shown again after you close this window.</p>
          </div>
        </Modal>
      )}
    </section>
  );
};
