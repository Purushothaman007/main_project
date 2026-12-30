import { FlaskConical, LayoutDashboard } from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  extractApiError,
  getStudentLabDetailApi,
  getStudentLabsApi,
  joinLabApi,
} from '../api/client';
import { plural } from '../components/AdminShared';
import { LabMaterialsTab, MaterialsPage } from '../components/MaterialList';
import { BackLink, LabHeading } from '../components/PageHeader';
import { PortalLayout, PortalSidebar } from '../components/PortalLayout';
import {
  AssignmentFilter,
  assignmentState,
  StudentAssignments,
  StudentLabWeeksTab,
  useMyAssignments,
} from '../components/StudentAssignments';
import { StudentCatPage, StudentCats, StudentCatsTab } from '../components/StudentCat';
import { StudentDashboard } from '../components/StudentDashboard';
import { StudentProgress } from '../components/StudentProgress';
import {
  StudentQuestionEditorPage,
  StudentWeekDetailPage,
  StudentWeekTab,
} from '../components/StudentWeeklyViews';
import { User } from '../types/auth';
import { JoinLabResponse, StudentLabItem } from '../types/lab';
import { formatDate } from '../utils/format';
import { ProfilePage } from './ProfilePage';

interface StudentPortalProps {
  user: User;
  currentPath: string;
  onNavigate: (path: string) => void;
  onLogout: () => void;
  onUserChange: (user: User) => void;
}

const LAB_TABS = [
  { id: 'assignments', label: 'Assignments' },
  { id: 'cat', label: 'CAT' },
  { id: 'materials', label: 'Study Materials' },
] as const;

/** The lists over all labs, opened from the dashboard. The pages of a lab stay in the portal. */
const StudentPage: React.FC<{ path: string; onNavigate: (path: string) => void }> = ({
  path,
  onNavigate,
}) => {
  const [, , page, filter] = path.split('/');
  switch (page) {
    case 'assignments':
      return (
        <StudentAssignments filter={(filter as AssignmentFilter) ?? null} onNavigate={onNavigate} />
      );
    case 'cats':
      return <StudentCats onNavigate={onNavigate} />;
    case 'materials':
      return <MaterialsPage area="student" onNavigate={onNavigate} />;
    case 'progress':
      return <StudentProgress onNavigate={onNavigate} />;
    default:
      return null;
  }
};

const teacherNames = (lab: StudentLabItem): string =>
  [lab.teacher_name, ...(lab.co_teacher_names ?? [])].join(', ');

const StudentLabList: React.FC<{
  labs: StudentLabItem[];
  onNavigate: (path: string) => void;
}> = ({ labs, onNavigate }) => {
  const { data: weeks } = useMyAssignments();
  return (
    <div className="lab-list">
      {labs.map((lab) => {
        const states = (weeks ?? [])
          .filter((week) => week.lab_id === lab.id)
          .map(assignmentState)
          .filter((state) => state !== null);
        return (
          <button
            key={lab.id}
            type="button"
            className="lab-list-item"
            onClick={() => onNavigate(`/student/labs/${lab.id}`)}
          >
            <span className="lab-list-main">
              <span className="lab-list-title">{lab.name}</span>
              {lab.description && <span className="lab-list-desc">{lab.description}</span>}
              <span className="lab-list-teacher">{teacherNames(lab)}</span>
              {states.length > 0 && (
                <span className="lab-list-teacher">
                  {states.filter((state) => state === 'completed').length} of{' '}
                  {plural(states.length, 'assignment')} completed
                </span>
              )}
            </span>
            <span className="lab-list-meta">
              <span className="lab-list-date">Joined {formatDate(lab.joined_at)}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
};

export const StudentPortal: React.FC<StudentPortalProps> = ({
  user,
  currentPath,
  onNavigate,
  onLogout,
  onUserChange,
}) => {
  const isProfilePage = currentPath === '/profile';
  const isJoinPage = currentPath === '/student/join';
  const questionMatch = currentPath.match(
    /^\/student\/labs\/(\d+)\/weeks\/(\d+)\/questions\/(\d+)$/
  );
  const weekDetailMatch = currentPath.match(
    /^\/student\/labs\/(\d+)\/weeks\/(\d+)(?:\/(instructions|materials))?$/
  );
  const catMatch = currentPath.match(/^\/student\/labs\/(\d+)\/cats\/(\d+)$/);
  const detailMatch = currentPath.match(/^\/student\/labs\/(\d+)$/);
  const selectedLabId = detailMatch ? Number(detailMatch[1]) : null;
  const isDashboard = currentPath === '/student';
  const isLabsPage = currentPath === '/student/labs';
  const isInLabs = isJoinPage || currentPath.startsWith('/student/labs');

  const [labSubTab, setLabSubTab] = useState<(typeof LAB_TABS)[number]['id']>('assignments');

  // My Labs state
  const [labs, setLabs] = useState<StudentLabItem[]>([]);
  const [isLoadingLabs, setIsLoadingLabs] = useState(true);
  const [labsError, setLabsError] = useState<string | null>(null);

  // Join Lab state
  const [joinCode, setJoinCode] = useState('');
  const [joinError, setJoinError] = useState<string | null>(null);
  const [joinResult, setJoinResult] = useState<JoinLabResponse | null>(null);
  const [isJoining, setIsJoining] = useState(false);

  // Lab Detail state
  const [selectedLab, setSelectedLab] = useState<StudentLabItem | null>(null);
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const labsRef = useRef(labs);
  labsRef.current = labs;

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
    // The list already has the same details, so the page opens at once.
    const known = labsRef.current.find((lab) => lab.id === labId) ?? null;
    setIsLoadingDetail(known === null);
    setDetailError(null);
    setSelectedLab(known);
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
    // The dashboard needs the labs too, and a lab opens faster when they are known.
    loadLabs();
  }, [isLabsPage, loadLabs]);

  useEffect(() => {
    if (selectedLabId !== null) {
      setLabSubTab('assignments');
      loadLabDetail(selectedLabId);
    }
  }, [selectedLabId, loadLabDetail]);

  const handleJoinLab = async (event: React.FormEvent) => {
    event.preventDefault();
    setJoinError(null);
    setJoinResult(null);
    setIsJoining(true);

    try {
      setJoinResult(await joinLabApi({ join_code: joinCode.trim() }));
      setJoinCode('');
      void loadLabs();
    } catch (err) {
      setJoinError(extractApiError(err, 'Unable to join lab.'));
    } finally {
      setIsJoining(false);
    }
  };

  const openJoinPage = () => {
    setJoinError(null);
    setJoinResult(null);
    onNavigate('/student/join');
  };

  const sidebar: PortalSidebar = {
    links: [
      {
        label: 'My Labs',
        icon: FlaskConical,
        active: isInLabs,
        onClick: () => onNavigate('/student/labs'),
      },
      {
        label: 'Dashboard',
        icon: LayoutDashboard,
        active: !isInLabs && !isProfilePage,
        onClick: () => onNavigate('/student'),
      },
    ],
    hasAccountLinks: true,
  };

  return (
    <PortalLayout
      title="Student Portal"
      user={user}
      onLogout={onLogout}
      onHome={() => onNavigate('/student/labs')}
      onProfile={() => onNavigate('/profile')}
      isProfileOpen={isProfilePage}
      sidebar={sidebar}
      variant={questionMatch ? 'workspace' : 'default'}
    >
      {isProfilePage ? (
        <ProfilePage user={user} onSaved={onUserChange} />
      ) : questionMatch ? (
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
          tab={(weekDetailMatch[3] as StudentWeekTab) ?? 'questions'}
          onNavigate={onNavigate}
        />
      ) : catMatch ? (
        <StudentCatPage
          key={catMatch[2]}
          labId={Number(catMatch[1])}
          catId={Number(catMatch[2])}
          onNavigate={onNavigate}
        />
      ) : isDashboard ? (
        <StudentDashboard
          labs={labs}
          isLoadingLabs={isLoadingLabs}
          labsError={labsError}
          onReloadLabs={loadLabs}
          onNavigate={onNavigate}
        />
      ) : !isInLabs ? (
        <>
          <BackLink onClick={() => onNavigate('/student')}>Back to Dashboard</BackLink>
          <StudentPage path={currentPath} onNavigate={onNavigate} />
        </>
      ) : isJoinPage ? (
        <section className="portal-section">
          <div className="section-header">
            <h1>Join a Lab</h1>
            <p>
              Enter the join code provided by your teacher to enroll in their
              coding lab.
            </p>
          </div>

          {joinResult && (
            <div className="alert alert-success" role="status">
              <p>{joinResult.message}</p>
              <div style={{ marginTop: '8px' }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => onNavigate(`/student/labs/${joinResult.lab.id}`)}
                >
                  Open {joinResult.lab.name}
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
                onClick={() => onNavigate('/student/labs')}
                disabled={isJoining}
              >
                Cancel
              </button>
            </div>
          </form>
        </section>
      ) : selectedLabId !== null ? (
        <section className="portal-section">
          <BackLink onClick={() => onNavigate('/student/labs')}>Back to My Labs</BackLink>

          {isLoadingDetail ? (
            <p className="loading-text">Loading lab details...</p>
          ) : detailError ? (
            <div className="alert alert-error" role="alert">
              {detailError}
            </div>
          ) : selectedLab ? (
            <>
              <div className="lab-detail-header">
                <LabHeading name={selectedLab.name} description={selectedLab.description} />
              </div>

              <div className="detail-meta-row">
                <span className="detail-meta-item">
                  <strong>
                    {selectedLab.co_teacher_names?.length ? 'Teachers:' : 'Teacher:'}
                  </strong>{' '}
                  {teacherNames(selectedLab)}
                </span>
                <span className="detail-meta-item">
                  <strong>Joined:</strong> {formatDate(selectedLab.joined_at)}
                </span>
              </div>

              <div className="subtabs" role="tablist" aria-label="Lab sections">
                {LAB_TABS.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={labSubTab === tab.id}
                    className={`subtab-btn ${labSubTab === tab.id ? 'is-active' : ''}`}
                    onClick={() => setLabSubTab(tab.id)}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {labSubTab === 'assignments' ? (
                <StudentLabWeeksTab
                  key={selectedLab.id}
                  labId={selectedLab.id}
                  onNavigate={onNavigate}
                />
              ) : labSubTab === 'cat' ? (
                <StudentCatsTab
                  key={selectedLab.id}
                  labId={selectedLab.id}
                  onNavigate={onNavigate}
                />
              ) : (
                <LabMaterialsTab
                  key={selectedLab.id}
                  area="student"
                  labId={selectedLab.id}
                  onNavigate={onNavigate}
                />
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
            <button type="button" className="btn btn-primary" onClick={openJoinPage}>
              + Join Lab
            </button>
          </div>

          {labsError && (
            <div className="alert alert-error" role="alert">
              {labsError}
            </div>
          )}

          {isLoadingLabs && labs.length === 0 ? (
            <p className="loading-text">Loading labs...</p>
          ) : labs.length === 0 ? (
            <div className="status-box empty-state-box">
              <p className="status-box-title">No labs joined yet</p>
              <p className="status-box-text">
                Ask your teacher for a join code, then use the Join Lab button.
              </p>
            </div>
          ) : (
            <StudentLabList labs={labs} onNavigate={onNavigate} />
          )}
        </section>
      )}
    </PortalLayout>
  );
};
