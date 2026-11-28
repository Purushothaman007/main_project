import React, { useCallback, useEffect, useState } from 'react';
import {
  createTeacherLabApi,
  extractApiError,
  getLabStudentsApi,
  getTeacherLabDetailApi,
  getTeacherLabsApi,
} from '../api/client';
import { PortalLayout, PortalNavItem } from '../components/PortalLayout';
import {
  TeacherLabWeeksTab,
  TeacherQuestionFormPage,
  TeacherSubmissionsPage,
  TeacherWeekDetailPage,
  TeacherWeekFormPage,
} from '../components/TeacherWeeklyViews';
import { User } from '../types/auth';
import { Lab, LabStudent } from '../types/lab';

interface TeacherPortalProps {
  user: User;
  currentPath: string;
  onNavigate: (path: string) => void;
  onLogout: () => void;
}

type LabDetailTab = 'assignments' | 'cat' | 'students';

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

export const TeacherPortal: React.FC<TeacherPortalProps> = ({
  user,
  currentPath,
  onNavigate,
  onLogout,
}) => {
  const isCreatePage = currentPath === '/teacher/labs/new';
  const weekNewMatch = currentPath.match(/^\/teacher\/labs\/(\d+)\/weeks\/new$/);
  const weekEditMatch = currentPath.match(/^\/teacher\/labs\/(\d+)\/weeks\/(\d+)\/edit$/);
  const weekSubmissionsMatch = currentPath.match(
    /^\/teacher\/labs\/(\d+)\/weeks\/(\d+)\/submissions$/
  );
  const questionNewMatch = currentPath.match(
    /^\/teacher\/labs\/(\d+)\/weeks\/(\d+)\/questions\/new$/
  );
  const questionEditMatch = currentPath.match(
    /^\/teacher\/labs\/(\d+)\/weeks\/(\d+)\/questions\/(\d+)\/edit$/
  );
  const weekDetailMatch = currentPath.match(/^\/teacher\/labs\/(\d+)\/weeks\/(\d+)$/);
  const detailMatch = currentPath.match(/^\/teacher\/labs\/(\d+)$/);
  const selectedLabId = detailMatch ? Number(detailMatch[1]) : null;
  const isMyLabsRoot =
    !isCreatePage &&
    selectedLabId === null &&
    !weekNewMatch &&
    !weekEditMatch &&
    !weekSubmissionsMatch &&
    !questionNewMatch &&
    !questionEditMatch &&
    !weekDetailMatch;

  // My Labs state
  const [labs, setLabs] = useState<Lab[]>([]);
  const [isLoadingLabs, setIsLoadingLabs] = useState(true);
  const [labsError, setLabsError] = useState<string | null>(null);

  // Create Lab state
  const [labName, setLabName] = useState('');
  const [labDescription, setLabDescription] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);
  const [createdLab, setCreatedLab] = useState<Lab | null>(null);
  const [isCreating, setIsCreating] = useState(false);

  // Lab Details state
  const [selectedLab, setSelectedLab] = useState<Lab | null>(null);
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<LabDetailTab>('assignments');

  // Students state
  const [students, setStudents] = useState<LabStudent[]>([]);
  const [isLoadingStudents, setIsLoadingStudents] = useState(false);
  const [studentsError, setStudentsError] = useState<string | null>(null);

  const loadLabs = useCallback(async () => {
    setIsLoadingLabs(true);
    setLabsError(null);
    try {
      const data = await getTeacherLabsApi();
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
      const data = await getTeacherLabDetailApi(labId);
      setSelectedLab(data);
    } catch (err) {
      setDetailError(extractApiError(err, 'Unable to load lab details.'));
    } finally {
      setIsLoadingDetail(false);
    }
  }, []);

  const loadStudents = useCallback(async (labId: number) => {
    setIsLoadingStudents(true);
    setStudentsError(null);
    try {
      const data = await getLabStudentsApi(labId);
      setStudents(data);
    } catch (err) {
      setStudentsError(extractApiError(err, 'Unable to load enrolled students.'));
    } finally {
      setIsLoadingStudents(false);
    }
  }, []);

  useEffect(() => {
    if (isMyLabsRoot) {
      loadLabs();
    }
  }, [isMyLabsRoot, loadLabs]);

  useEffect(() => {
    if (selectedLabId !== null) {
      setActiveTab('assignments');
      setStudents([]);
      setStudentsError(null);
      loadLabDetail(selectedLabId);
    }
  }, [selectedLabId, loadLabDetail]);

  useEffect(() => {
    if (selectedLabId !== null && activeTab === 'students') {
      loadStudents(selectedLabId);
    }
  }, [selectedLabId, activeTab, loadStudents]);

  const handleCreateLab = async (event: React.FormEvent) => {
    event.preventDefault();
    setCreateError(null);
    setCreatedLab(null);
    setIsCreating(true);

    try {
      const created = await createTeacherLabApi({
        name: labName.trim(),
        description: labDescription.trim() || undefined,
      });
      setCreatedLab(created);
      setLabName('');
      setLabDescription('');
    } catch (err) {
      setCreateError(extractApiError(err, 'Could not create lab.'));
    } finally {
      setIsCreating(false);
    }
  };

  const navItems: PortalNavItem[] = [
    {
      label: 'My Labs',
      active: !isCreatePage,
      onClick: () => onNavigate('/teacher'),
    },
    {
      label: 'Create Lab',
      active: isCreatePage,
      onClick: () => {
        setCreateError(null);
        setCreatedLab(null);
        onNavigate('/teacher/labs/new');
      },
    },
  ];

  return (
    <PortalLayout
      title="Teacher Portal"
      user={user}
      onLogout={onLogout}
      navItems={navItems}
    >
      {weekNewMatch ? (
        <TeacherWeekFormPage
          labId={Number(weekNewMatch[1])}
          weekId={null}
          onNavigate={onNavigate}
        />
      ) : weekEditMatch ? (
        <TeacherWeekFormPage
          labId={Number(weekEditMatch[1])}
          weekId={Number(weekEditMatch[2])}
          onNavigate={onNavigate}
        />
      ) : weekSubmissionsMatch ? (
        <TeacherSubmissionsPage
          labId={Number(weekSubmissionsMatch[1])}
          weekId={Number(weekSubmissionsMatch[2])}
          onNavigate={onNavigate}
        />
      ) : questionNewMatch ? (
        <TeacherQuestionFormPage
          labId={Number(questionNewMatch[1])}
          weekId={Number(questionNewMatch[2])}
          questionId={null}
          onNavigate={onNavigate}
        />
      ) : questionEditMatch ? (
        <TeacherQuestionFormPage
          labId={Number(questionEditMatch[1])}
          weekId={Number(questionEditMatch[2])}
          questionId={Number(questionEditMatch[3])}
          onNavigate={onNavigate}
        />
      ) : weekDetailMatch ? (
        <TeacherWeekDetailPage
          labId={Number(weekDetailMatch[1])}
          weekId={Number(weekDetailMatch[2])}
          onNavigate={onNavigate}
        />
      ) : isCreatePage ? (
        <section className="portal-section">
          <div className="section-header">
            <h1>Create Lab</h1>
            <p>
              Set up a new coding lab. A unique join code will be generated
              automatically for your students.
            </p>
          </div>

          {createdLab && (
            <div className="alert alert-success" role="status">
              <p>
                Lab <strong>{createdLab.name}</strong> created. Share this join
                code with your students:
              </p>
              <div className="join-code-callout">
                <span className="join-code-badge">{createdLab.join_code}</span>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => onNavigate(`/teacher/labs/${createdLab.id}`)}
                >
                  Open Lab
                </button>
                <button
                  type="button"
                  className="link-button"
                  onClick={() => onNavigate('/teacher')}
                >
                  Back to My Labs
                </button>
              </div>
            </div>
          )}

          {createError && (
            <div className="alert alert-error" role="alert">
              {createError}
            </div>
          )}

          <form onSubmit={handleCreateLab} className="form-stack form-narrow">
            <div className="field">
              <label htmlFor="lab-name">Lab Name</label>
              <input
                id="lab-name"
                type="text"
                required
                minLength={2}
                maxLength={150}
                value={labName}
                onChange={(e) => setLabName(e.target.value)}
                placeholder="e.g. CS201 Data Structures Lab"
                disabled={isCreating}
              />
            </div>

            <div className="field">
              <label htmlFor="lab-description">Description (optional)</label>
              <textarea
                id="lab-description"
                rows={3}
                maxLength={2000}
                value={labDescription}
                onChange={(e) => setLabDescription(e.target.value)}
                placeholder="Brief course or lab section notes"
                disabled={isCreating}
              />
            </div>

            <div className="form-actions">
              <button
                type="submit"
                className="btn btn-primary"
                disabled={isCreating}
              >
                {isCreating ? 'Creating lab...' : 'Create Lab'}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => onNavigate('/teacher')}
                disabled={isCreating}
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
              onClick={() => onNavigate('/teacher')}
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
                <div className="join-code-box">
                  <span className="join-code-label">Join Code</span>
                  <span className="join-code-badge">{selectedLab.join_code}</span>
                </div>
              </div>

              <div className="subtabs" role="tablist" aria-label="Lab sections">
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'assignments'}
                  className={`subtab-btn ${activeTab === 'assignments' ? 'is-active' : ''}`}
                  onClick={() => setActiveTab('assignments')}
                >
                  Assignments
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'cat'}
                  className={`subtab-btn ${activeTab === 'cat' ? 'is-active' : ''}`}
                  onClick={() => setActiveTab('cat')}
                >
                  CAT
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'students'}
                  className={`subtab-btn ${activeTab === 'students' ? 'is-active' : ''}`}
                  onClick={() => setActiveTab('students')}
                >
                  Students
                </button>
              </div>

              {activeTab === 'assignments' && (
                <TeacherLabWeeksTab
                  labId={selectedLab.id}
                  onNavigate={onNavigate}
                />
              )}

              {activeTab === 'cat' && (
                <div className="status-box">
                  <p className="status-box-title">CAT — Coming soon</p>
                  <p className="status-box-text">
                    Continuous Assessment Tests and exam monitoring will be
                    available in a future update.
                  </p>
                </div>
              )}

              {activeTab === 'students' && (
                <div>
                  {studentsError && (
                    <div className="alert alert-error" role="alert">
                      {studentsError}
                    </div>
                  )}

                  {isLoadingStudents ? (
                    <p className="loading-text">Loading enrolled students...</p>
                  ) : students.length === 0 ? (
                    <div className="status-box">
                      <p className="status-box-title">No students joined yet</p>
                      <p className="status-box-text">
                        Share join code <strong>{selectedLab.join_code}</strong>{' '}
                        with your students once student enrollment is enabled.
                      </p>
                    </div>
                  ) : (
                    <div className="table-wrap">
                      <table className="data-table">
                        <thead>
                          <tr>
                            <th>Name</th>
                            <th>Email</th>
                            <th>Joined</th>
                          </tr>
                        </thead>
                        <tbody>
                          {students.map((student) => (
                            <tr key={student.id}>
                              <td>{student.name}</td>
                              <td>{student.email}</td>
                              <td>{formatDate(student.joined_at)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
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
              <p>Select a lab to view its join code and details.</p>
            </div>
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
              <p className="status-box-title">No labs created yet</p>
              <p className="status-box-text">
                Create your first coding lab to generate a join code for your
                students.
              </p>
              <div>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => onNavigate('/teacher/labs/new')}
                >
                  Create Lab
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
                  onClick={() => onNavigate(`/teacher/labs/${lab.id}`)}
                >
                  <div className="lab-list-main">
                    <span className="lab-list-title">{lab.name}</span>
                    {lab.description && (
                      <span className="lab-list-desc">{lab.description}</span>
                    )}
                  </div>
                  <div className="lab-list-meta">
                    <span className="join-code-badge">{lab.join_code}</span>
                    <span className="lab-list-date">
                      {formatDate(lab.created_at)}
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
