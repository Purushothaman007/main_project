import React, { useCallback, useEffect, useState } from 'react';
import {
  extractApiError,
  getStudentLabDetailApi,
  getStudentLabsApi,
  joinLabApi,
} from '../api/client';
import { PortalLayout, PortalNavItem } from '../components/PortalLayout';
import {
  StudentLabWeeksTab,
  StudentQuestionEditorPage,
  StudentWeekDetailPage,
} from '../components/StudentWeeklyViews';
import { User } from '../types/auth';
import { StudentLabItem } from '../types/lab';

interface StudentPortalProps {
  user: User;
  currentPath: string;
  onNavigate: (path: string) => void;
  onLogout: () => void;
}

const formatDate = (isoString: string): string => {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return isoString;
  }
  return date.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
};

export const StudentPortal: React.FC<StudentPortalProps> = ({
  user,
  currentPath,
  onNavigate,
  onLogout,
}) => {
  const isJoinPage = currentPath === '/student/join';
  const questionMatch = currentPath.match(
    /^\/student\/labs\/(\d+)\/weeks\/(\d+)\/questions\/(\d+)$/
  );
  const weekDetailMatch = currentPath.match(
    /^\/student\/labs\/(\d+)\/weeks\/(\d+)$/
  );
  const detailMatch = currentPath.match(/^\/student\/labs\/(\d+)$/);
  const selectedLabId = detailMatch ? Number(detailMatch[1]) : null;
  const isMyLabsRoot =
    !isJoinPage &&
    selectedLabId === null &&
    !weekDetailMatch &&
    !questionMatch;

  const [labSubTab, setLabSubTab] = useState<'assignments' | 'cat'>('assignments');

  // My Labs state
  const [labs, setLabs] = useState<StudentLabItem[]>([]);
  const [isLoadingLabs, setIsLoadingLabs] = useState(true);
  const [labsError, setLabsError] = useState<string | null>(null);

  // Join Lab state
  const [joinCode, setJoinCode] = useState('');
  const [joinError, setJoinError] = useState<string | null>(null);
  const [joinSuccess, setJoinSuccess] = useState<string | null>(null);
  const [isJoining, setIsJoining] = useState(false);

  // Lab Detail state
  const [selectedLab, setSelectedLab] = useState<StudentLabItem | null>(null);
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const loadLabs = useCallback(async () => {
    setIsLoadingLabs(true);
    setLabsError(null);
    try {
      const data = await getStudentLabsApi();
      setLabs(data);
    } catch (err) {
      setLabsError(extractApiError(err, 'Unable to load your labs.'));
    } finally {
      setIsLoadingLabs(false);
    }
  }, []);

  const loadLabDetail = useCallback(async (labId: number) => {
    setIsLoadingDetail(true);
    setDetailError(null);
    setSelectedLab(null);
    try {
      const data = await getStudentLabDetailApi(labId);
      setSelectedLab(data);
    } catch (err) {
      setDetailError(extractApiError(err, 'Unable to load lab details.'));
    } finally {
      setIsLoadingDetail(false);
    }
  }, []);

  useEffect(() => {
    if (isMyLabsRoot) {
      loadLabs();
    }
  }, [isMyLabsRoot, loadLabs]);

  useEffect(() => {
    if (selectedLabId !== null) {
      setLabSubTab('assignments');
      loadLabDetail(selectedLabId);
    }
  }, [selectedLabId, loadLabDetail]);

  const handleJoinLab = async (event: React.FormEvent) => {
    event.preventDefault();
    setJoinError(null);
    setJoinSuccess(null);
    setIsJoining(true);

    try {
      const result = await joinLabApi({ join_code: joinCode.trim() });
      setJoinSuccess(result.message);
      setJoinCode('');
    } catch (err) {
      setJoinError(extractApiError(err, 'Unable to join lab.'));
    } finally {
      setIsJoining(false);
    }
  };

  const navItems: PortalNavItem[] = [
    {
      label: 'My Labs',
      active: !isJoinPage,
      onClick: () => onNavigate('/student'),
    },
    {
      label: 'Join Lab',
      active: isJoinPage,
      onClick: () => {
        setJoinError(null);
        setJoinSuccess(null);
        onNavigate('/student/join');
      },
    },
  ];

  return (
    <PortalLayout
      title="Student Portal"
      user={user}
      onLogout={onLogout}
      navItems={navItems}
      variant={questionMatch ? 'workspace' : 'default'}
    >
      {questionMatch ? (
        <StudentQuestionEditorPage
          labId={Number(questionMatch[1])}
          weekId={Number(questionMatch[2])}
          questionId={Number(questionMatch[3])}
          onNavigate={onNavigate}
        />
      ) : weekDetailMatch ? (
        <StudentWeekDetailPage
          labId={Number(weekDetailMatch[1])}
          weekId={Number(weekDetailMatch[2])}
          onNavigate={onNavigate}
        />
      ) : isJoinPage ? (
        <section className="portal-section">
          <div className="section-header">
            <h1>Join a Lab</h1>
            <p>
              Enter the join code provided by your teacher to enroll in their
              coding lab.
            </p>
          </div>

          {joinSuccess && (
            <div className="alert alert-success" role="status">
              <p>{joinSuccess}</p>
              <div style={{ marginTop: '8px' }}>
                <button
                  type="button"
                  className="link-button"
                  onClick={() => onNavigate('/student')}
                >
                  Go to My Labs
                </button>
              </div>
            </div>
          )}

          {joinError && (
            <div className="alert alert-error" role="alert">
              {joinError}
            </div>
          )}

          <form onSubmit={handleJoinLab} className="form-stack form-narrow">
            <div className="field">
              <label htmlFor="join-code">Join Code</label>
              <input
                id="join-code"
                type="text"
                required
                maxLength={20}
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                placeholder="e.g. AB3X7K"
                disabled={isJoining}
                autoComplete="off"
                style={{ letterSpacing: '0.08em', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace' }}
              />
            </div>

            <div className="form-actions">
              <button
                type="submit"
                className="btn btn-primary"
                disabled={isJoining || !joinCode.trim()}
              >
                {isJoining ? 'Joining...' : 'Join Lab'}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => onNavigate('/student')}
                disabled={isJoining}
              >
                Cancel
              </button>
            </div>
          </form>
        </section>
      ) : selectedLabId !== null ? (
        <section className="portal-section">
          <div className="detail-top-bar">
            <button
              type="button"
              className="link-button"
              onClick={() => onNavigate('/student')}
            >
              &larr; Back to My Labs
            </button>
          </div>

          {isLoadingDetail ? (
            <p className="loading-text">Loading lab details...</p>
          ) : detailError ? (
            <div className="alert alert-error" role="alert">
              {detailError}
            </div>
          ) : selectedLab ? (
            <>
              <div className="lab-detail-header">
                <div>
                  <h1>{selectedLab.name}</h1>
                  {selectedLab.description && (
                    <p className="lab-detail-description">
                      {selectedLab.description}
                    </p>
                  )}
                </div>
              </div>

              <div className="detail-meta-row">
                <span className="detail-meta-item">
                  <strong>
                    {selectedLab.co_teacher_names && selectedLab.co_teacher_names.length > 0
                      ? 'Teachers:'
                      : 'Teacher:'}
                  </strong>{' '}
                  {selectedLab.co_teacher_names && selectedLab.co_teacher_names.length > 0
                    ? [selectedLab.teacher_name, ...selectedLab.co_teacher_names].join(', ')
                    : selectedLab.teacher_name}
                </span>
                <span className="detail-meta-item">
                  <strong>Joined:</strong> {formatDate(selectedLab.joined_at)}
                </span>
              </div>

              <div className="subtabs" role="tablist" aria-label="Lab sections">
                <button
                  type="button"
                  role="tab"
                  aria-selected={labSubTab === 'assignments'}
                  className={`subtab-btn ${labSubTab === 'assignments' ? 'is-active' : ''}`}
                  onClick={() => setLabSubTab('assignments')}
                >
                  Assignments
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={labSubTab === 'cat'}
                  className={`subtab-btn ${labSubTab === 'cat' ? 'is-active' : ''}`}
                  onClick={() => setLabSubTab('cat')}
                >
                  CAT
                </button>
              </div>

              {labSubTab === 'assignments' ? (
                <StudentLabWeeksTab
                  labId={selectedLab.id}
                  onNavigate={onNavigate}
                />
              ) : (
                <div className="status-box">
                  <p className="status-box-title">CAT — Coming soon</p>
                  <p className="status-box-text">
                    Continuous Assessment Tests for this lab will be available in
                    a future update.
                  </p>
                </div>
              )}
            </>
          ) : null}
        </section>
      ) : (
        <section className="portal-section">
          <div className="section-header-row">
            <div>
              <h1>My Labs</h1>
              <p>Labs you have joined. Click a lab to view details.</p>
            </div>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setJoinError(null);
                setJoinSuccess(null);
                onNavigate('/student/join');
              }}
            >
              Join Lab
            </button>
          </div>

          {labsError && (
            <div className="alert alert-error" role="alert">
              {labsError}
            </div>
          )}

          {isLoadingLabs ? (
            <p className="loading-text">Loading labs...</p>
          ) : labs.length === 0 ? (
            <div className="status-box empty-state-box">
              <p className="status-box-title">No labs joined yet</p>
              <p className="status-box-text">
                Ask your teacher for a join code to enroll in their coding lab.
              </p>
              <div>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => onNavigate('/student/join')}
                >
                  Join a Lab
                </button>
              </div>
            </div>
          ) : (
            <div className="lab-list">
              {labs.map((lab) => (
                <button
                  key={lab.id}
                  type="button"
                  className="lab-list-item"
                  onClick={() => onNavigate(`/student/labs/${lab.id}`)}
                >
                  <div className="lab-list-main">
                    <span className="lab-list-title">{lab.name}</span>
                    {lab.description && (
                      <span className="lab-list-desc">{lab.description}</span>
                    )}
                    <span className="lab-list-teacher">
                      {lab.co_teacher_names && lab.co_teacher_names.length > 0
                        ? [lab.teacher_name, ...lab.co_teacher_names].join(', ')
                        : lab.teacher_name}
                    </span>
                  </div>
                  <div className="lab-list-meta">
                    <span className="lab-list-date">
                      Joined {formatDate(lab.joined_at)}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      )}
    </PortalLayout>
  );
};
