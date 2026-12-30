import { FlaskConical, LayoutDashboard, LibraryBig } from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  addLabTeacherApi,
  createTeacherLabApi,
  deleteTeacherLabApi,
  extractApiError,
  getAvailableLabTeachersApi,
  getLabStudentsApi,
  getLabTeachersApi,
  getTeacherLabDetailApi,
  getTeacherLabsApi,
  removeLabStudentApi,
  removeLabTeacherApi,
  weekQuestionPath,
} from '../api/client';
import { plural } from '../components/AdminShared';
import { TeacherWeeks } from '../components/AdminWeeks';
import { confirmAction } from '../components/ConfirmDialog';
import { LabMaterialsTab, TeacherMaterials } from '../components/MaterialList';
import { BackLink, LabHeading, RoleBadge } from '../components/PageHeader';
import { PortalLayout, PortalSidebar } from '../components/PortalLayout';
import { TeacherSubmissions } from '../components/SubmissionList';
import { TeacherDashboard } from '../components/TeacherDashboard';
import {
  BankQuestionFormPage,
  BankQuestionTestsPage,
  TeacherQuestionBank,
} from '../components/TeacherQuestionBank';
import { StudentFilter, TeacherStudentPage, TeacherStudents } from '../components/TeacherStudents';
import { SearchField } from '../components/TeacherWeekMarks';
import {
  TeacherLabWeeksTab,
  TeacherQuestionFormPage,
  TeacherWeekFormPage,
} from '../components/TeacherWeeklyViews';
import { TeacherTestGenerationPage } from '../components/TeacherTestGeneration';
import { LabScoresTab } from '../components/LabScoresTab';
import { isWeekTab, TeacherWeekPage } from '../components/TeacherWeekPage';
import { ScoringStatus } from '../types/admin';
import { User } from '../types/auth';
import { AvailableTeacher, Lab, LabStudent, LabTeacher } from '../types/lab';
import { formatDate, matchesSearch } from '../utils/format';
import { ProfilePage } from './ProfilePage';

interface TeacherPortalProps {
  user: User;
  currentPath: string;
  onNavigate: (path: string) => void;
  onLogout: () => void;
  onUserChange: (user: User) => void;
}

const LAB_TABS = [
  { id: 'assignments', label: 'Assignments' },
  { id: 'scores', label: 'Scores' },
  { id: 'cat', label: 'CAT' },
  { id: 'materials', label: 'Study Materials' },
  { id: 'students', label: 'Students' },
  { id: 'teachers', label: 'Teachers' },
] as const;

type LabDetailTab = (typeof LAB_TABS)[number]['id'];

/** The lists over all labs, opened from the dashboard. The pages of a lab stay in the portal. */
const TeacherPage: React.FC<{
  path: string;
  labs: Lab[];
  onNavigate: (path: string) => void;
}> = ({ path, labs, onNavigate }) => {
  const [, , page, filter] = path.split('/');
  const options = labs.map((lab) => ({ value: String(lab.id), label: lab.name }));
  switch (page) {
    case 'assignments':
      return <TeacherWeeks key="lab" kind="lab" labs={options} onNavigate={onNavigate} />;
    case 'cats':
      return <TeacherWeeks key="cat" kind="cat" labs={options} onNavigate={onNavigate} />;
    case 'students':
      return (
        <TeacherStudents filter={(filter as StudentFilter) ?? null} onNavigate={onNavigate} />
      );
    case 'submissions':
      return (
        <TeacherSubmissions
          scoring={(filter as ScoringStatus) ?? null}
          labs={options}
          onNavigate={onNavigate}
        />
      );
    case 'materials':
      return <TeacherMaterials labs={options} onNavigate={onNavigate} />;
    default:
      return null;
  }
};

export const TeacherPortal: React.FC<TeacherPortalProps> = ({
  user,
  currentPath,
  onNavigate,
  onLogout,
  onUserChange,
}) => {
  const isProfilePage = currentPath === '/profile';
  const isCreatePage = currentPath === '/teacher/labs/new';
  const weekNewMatch = currentPath.match(/^\/teacher\/labs\/(\d+)\/(weeks|cats)\/new$/);
  const questionNewMatch = currentPath.match(
    /^\/teacher\/labs\/(\d+)\/weeks\/(\d+)\/questions\/new$/
  );
  const questionEditMatch = currentPath.match(
    /^\/teacher\/labs\/(\d+)\/weeks\/(\d+)\/questions\/(\d+)\/edit$/
  );
  const questionTestsMatch = currentPath.match(
    /^\/teacher\/labs\/(\d+)\/weeks\/(\d+)\/questions\/(\d+)\/tests$/
  );
  // The week number, then optionally a tab, then optionally a submission.
  const weekMatch = currentPath.match(
    /^\/teacher\/labs\/(\d+)\/weeks\/(\d+)(?:\/([a-z]+)(?:\/(\d+))?)?$/
  );
  const detailMatch = currentPath.match(/^\/teacher\/labs\/(\d+)$/);
  const selectedLabId = detailMatch ? Number(detailMatch[1]) : null;
  const studentMatch = currentPath.match(/^\/teacher\/labs\/(\d+)\/students\/(\d+)$/);
  const isDashboard = currentPath === '/teacher';
  const isLabsPage = currentPath === '/teacher/labs';
  const isInLabs = currentPath.startsWith('/teacher/labs');
  // Optionally a question number or "new", then optionally its test cases.
  const bankMatch = currentPath.match(/^\/teacher\/question-bank(?:\/(new|\d+)(\/tests)?)?$/);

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
  const [isDeletingLab, setIsDeletingLab] = useState(false);
  const [activeTab, setActiveTab] = useState<LabDetailTab>('assignments');

  // Students state
  const [students, setStudents] = useState<LabStudent[]>([]);
  const [studentSearch, setStudentSearch] = useState('');
  const [isLoadingStudents, setIsLoadingStudents] = useState(false);
  const [studentsError, setStudentsError] = useState<string | null>(null);
  const [studentsSuccess, setStudentsSuccess] = useState<string | null>(null);
  const [removingStudentId, setRemovingStudentId] = useState<number | null>(null);

  // Teachers state
  const [labTeachers, setLabTeachers] = useState<LabTeacher[]>([]);
  const [availableTeachers, setAvailableTeachers] = useState<AvailableTeacher[]>([]);
  const [selectedTeacherId, setSelectedTeacherId] = useState<string>('');
  const [isLoadingTeachers, setIsLoadingTeachers] = useState(false);
  const [isAddingTeacher, setIsAddingTeacher] = useState(false);
  const [removingTeacherId, setRemovingTeacherId] = useState<number | null>(null);
  const [teachersError, setTeachersError] = useState<string | null>(null);
  const [teachersSuccess, setTeachersSuccess] = useState<string | null>(null);

  const labsRef = useRef(labs);
  labsRef.current = labs;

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
    // The list already has the same details, so the page opens at once.
    const known = labsRef.current.find((lab) => lab.id === labId) ?? null;
    setIsLoadingDetail(known === null);
    setDetailError(null);
    setSelectedLab(known);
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

  const loadTeachers = useCallback(async (labId: number, isOwner: boolean) => {
    setIsLoadingTeachers(true);
    setTeachersError(null);
    try {
      const [current, available] = await Promise.all([
        getLabTeachersApi(labId),
        isOwner ? getAvailableLabTeachersApi(labId) : null,
      ]);
      setLabTeachers(current);
      if (available) {
        setAvailableTeachers(available);
        setSelectedTeacherId(available.length > 0 ? String(available[0].id) : '');
      } else {
        setAvailableTeachers([]);
        setSelectedTeacherId('');
      }
    } catch (err) {
      setTeachersError(extractApiError(err, 'Unable to load lab teachers.'));
    } finally {
      setIsLoadingTeachers(false);
    }
  }, []);

  useEffect(() => {
    // Most pages need the labs, for example for a filter. The labs page also shows their numbers.
    loadLabs();
  }, [isLabsPage, loadLabs]);

  useEffect(() => {
    if (selectedLabId !== null) {
      setActiveTab('assignments');
      setStudents([]);
      setStudentSearch('');
      setStudentsError(null);
      setStudentsSuccess(null);
      setLabTeachers([]);
      setAvailableTeachers([]);
      setSelectedTeacherId('');
      setTeachersError(null);
      setTeachersSuccess(null);
      loadLabDetail(selectedLabId);
    }
  }, [selectedLabId, loadLabDetail]);

  useEffect(() => {
    if (selectedLabId !== null && activeTab === 'students') {
      loadStudents(selectedLabId);
    }
  }, [selectedLabId, activeTab, loadStudents]);

  useEffect(() => {
    if (selectedLab && activeTab === 'teachers') {
      loadTeachers(selectedLab.id, selectedLab.is_owner);
    }
  }, [selectedLab, activeTab, loadTeachers]);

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
      setLabs((prev) => [created, ...prev]);
      setLabName('');
      setLabDescription('');
    } catch (err) {
      setCreateError(extractApiError(err, 'Could not create lab.'));
    } finally {
      setIsCreating(false);
    }
  };

  const handleDeleteLab = async () => {
    if (!selectedLab || !selectedLab.is_owner) return;
    const isConfirmed = await confirmAction({
      title: `Delete lab "${selectedLab.name}"?`,
      message:
        'This permanently removes all weeks, CATs, study materials, enrollments and student submissions in this lab. It cannot be undone.',
      confirmLabel: 'Delete Lab',
      isDanger: true,
    });
    if (!isConfirmed) return;

    setDetailError(null);
    setIsDeletingLab(true);
    try {
      await deleteTeacherLabApi(selectedLab.id);
      onNavigate('/teacher/labs');
    } catch (err) {
      setDetailError(extractApiError(err, 'Could not delete lab.'));
      setIsDeletingLab(false);
    }
  };

  const handleRemoveStudent = async (student: LabStudent) => {
    if (!selectedLab || !selectedLab.is_owner) return;
    const isConfirmed = await confirmAction({
      title: `Remove ${student.name} from this lab?`,
      message: `${student.email} is no longer enrolled in ${selectedLab.name}, and their submissions in this lab are deleted.`,
      confirmLabel: 'Remove Student',
      isDanger: true,
    });
    if (!isConfirmed) return;

    setStudentsError(null);
    setStudentsSuccess(null);
    setRemovingStudentId(student.id);
    try {
      await removeLabStudentApi(selectedLab.id, student.id);
      setStudents((prev) => prev.filter((item) => item.id !== student.id));
      setStudentsSuccess(`"${student.name}" has been removed from this lab.`);
    } catch (err) {
      setStudentsError(extractApiError(err, 'Could not remove student from lab.'));
    } finally {
      setRemovingStudentId(null);
    }
  };

  const handleAddTeacher = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedLab || !selectedLab.is_owner || !selectedTeacherId) return;

    setTeachersError(null);
    setTeachersSuccess(null);
    setIsAddingTeacher(true);
    try {
      const added = await addLabTeacherApi(selectedLab.id, {
        teacher_id: Number(selectedTeacherId),
      });
      setLabTeachers((prev) => [...prev, added]);
      setAvailableTeachers((prev) => {
        const next = prev.filter((t) => t.id !== added.id);
        setSelectedTeacherId(next.length > 0 ? String(next[0].id) : '');
        return next;
      });
      setSelectedLab((prev) =>
        prev ? { ...prev, co_teacher_count: prev.co_teacher_count + 1 } : prev
      );
      setTeachersSuccess(`"${added.name}" added as a co-teacher.`);
    } catch (err) {
      setTeachersError(extractApiError(err, 'Could not add co-teacher.'));
    } finally {
      setIsAddingTeacher(false);
    }
  };

  const handleRemoveTeacher = async (teacher: LabTeacher) => {
    if (!selectedLab || !selectedLab.is_owner || teacher.is_owner) return;
    const isConfirmed = await confirmAction({
      title: `Remove co-teacher ${teacher.name}?`,
      message: `${teacher.email} loses access to ${selectedLab.name}.`,
      confirmLabel: 'Remove Co-Teacher',
      isDanger: true,
    });
    if (!isConfirmed) return;

    setTeachersError(null);
    setTeachersSuccess(null);
    setRemovingTeacherId(teacher.id);
    try {
      await removeLabTeacherApi(selectedLab.id, teacher.id);
      setLabTeachers((prev) => prev.filter((item) => item.id !== teacher.id));
      setAvailableTeachers((prev) => {
        const next = [
          ...prev,
          { id: teacher.id, name: teacher.name, email: teacher.email },
        ].sort((a, b) => a.name.localeCompare(b.name));
        if (!selectedTeacherId) {
          setSelectedTeacherId(String(next[0].id));
        }
        return next;
      });
      setSelectedLab((prev) =>
        prev
          ? { ...prev, co_teacher_count: Math.max(0, prev.co_teacher_count - 1) }
          : prev
      );
      setTeachersSuccess(`"${teacher.name}" removed from this lab.`);
    } catch (err) {
      setTeachersError(extractApiError(err, 'Could not remove co-teacher.'));
    } finally {
      setRemovingTeacherId(null);
    }
  };

  const shownStudents = students.filter((s) =>
    matchesSearch(studentSearch, [s.name, s.roll_no, s.email, s.department])
  );

  const openCreatePage = () => {
    setCreateError(null);
    setCreatedLab(null);
    onNavigate('/teacher/labs/new');
  };

  const sidebar: PortalSidebar = {
    links: [
      {
        label: 'My Labs',
        icon: FlaskConical,
        active: isInLabs,
        onClick: () => onNavigate('/teacher/labs'),
      },
      {
        label: 'Question Bank',
        icon: LibraryBig,
        active: bankMatch !== null,
        onClick: () => onNavigate('/teacher/question-bank'),
      },
      {
        label: 'Dashboard',
        icon: LayoutDashboard,
        active: !isInLabs && !bankMatch && !isProfilePage,
        onClick: () => onNavigate('/teacher'),
      },
    ],
  };

  return (
    <PortalLayout
      title="Teacher Portal"
      onLogout={onLogout}
      onHome={() => onNavigate('/teacher/labs')}
      onProfile={() => onNavigate('/profile')}
      isProfileOpen={isProfilePage}
      sidebar={sidebar}
    >
      {isProfilePage ? (
        <ProfilePage user={user} onSaved={onUserChange} />
      ) : weekNewMatch ? (
        <TeacherWeekFormPage
          key={weekNewMatch[2]}
          labId={Number(weekNewMatch[1])}
          kind={weekNewMatch[2] === 'cats' ? 'cat' : 'lab'}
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
      ) : questionTestsMatch ? (
        <TeacherTestGenerationPage
          apiPath={weekQuestionPath(
            Number(questionTestsMatch[1]),
            Number(questionTestsMatch[2]),
            Number(questionTestsMatch[3])
          )}
          detailsPath={currentPath.replace(/tests$/, 'edit')}
          backPath={currentPath.replace(/\/\d+\/tests$/, '')}
          backLabel="All questions"
          onNavigate={onNavigate}
        />
      ) : bankMatch?.[2] ? (
        <BankQuestionTestsPage questionId={Number(bankMatch[1])} onNavigate={onNavigate} />
      ) : bankMatch?.[1] ? (
        <BankQuestionFormPage
          key={bankMatch[1]}
          questionId={bankMatch[1] === 'new' ? null : Number(bankMatch[1])}
          onNavigate={onNavigate}
        />
      ) : bankMatch ? (
        <TeacherQuestionBank
          labs={labs.map((lab) => ({ value: String(lab.id), label: lab.name }))}
          onNavigate={onNavigate}
        />
      ) : studentMatch ? (
        <TeacherStudentPage
          key={currentPath}
          labId={Number(studentMatch[1])}
          studentId={Number(studentMatch[2])}
          onNavigate={onNavigate}
        />
      ) : isDashboard ? (
        <TeacherDashboard
          labs={labs}
          isLoadingLabs={isLoadingLabs}
          labsError={labsError}
          onReloadLabs={loadLabs}
          onNavigate={onNavigate}
        />
      ) : !isInLabs ? (
        <>
          <BackLink onClick={() => onNavigate('/teacher')}>Back to Dashboard</BackLink>
          <TeacherPage path={currentPath} labs={labs} onNavigate={onNavigate} />
        </>
      ) : weekMatch ? (
        <TeacherWeekPage
          labId={Number(weekMatch[1])}
          weekId={Number(weekMatch[2])}
          tab={weekMatch[3] && isWeekTab(weekMatch[3]) ? weekMatch[3] : 'details'}
          submissionId={weekMatch[4] ? Number(weekMatch[4]) : null}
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
                  onClick={() => onNavigate('/teacher/labs')}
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
                onClick={() => onNavigate('/teacher/labs')}
                disabled={isCreating}
              >
                Cancel
              </button>
            </div>
          </form>
        </section>
      ) : selectedLabId !== null ? (
        <section className="portal-section">
          <BackLink onClick={() => onNavigate('/teacher/labs')}>Back to My Labs</BackLink>

          {isLoadingDetail ? (
            <p className="loading-text">Loading lab details...</p>
          ) : detailError && !selectedLab ? (
            <div className="alert alert-error" role="alert">
              {detailError}
            </div>
          ) : selectedLab ? (
            <>
              {detailError && (
                <div className="alert alert-error" role="alert">
                  {detailError}
                </div>
              )}

              <div className="lab-detail-header">
                <LabHeading
                  name={selectedLab.name}
                  description={selectedLab.description}
                  badge={
                    <RoleBadge isOwner={selectedLab.is_owner}>
                      {selectedLab.is_owner ? 'Owner' : 'Co-Teacher'}
                    </RoleBadge>
                  }
                >
                  {!selectedLab.is_owner && (
                    <p className="lab-shared-by">
                      Created by {selectedLab.owner_name} &middot; Shared lab
                    </p>
                  )}
                </LabHeading>
                <div className="lab-header-actions">
                  <div className="join-code-box">
                    <span className="join-code-label">Join Code</span>
                    <span className="join-code-badge">{selectedLab.join_code}</span>
                  </div>
                  {selectedLab.is_owner && (
                    <button
                      type="button"
                      className="btn btn-danger-outline btn-sm"
                      disabled={isDeletingLab}
                      onClick={handleDeleteLab}
                    >
                      {isDeletingLab ? 'Deleting...' : 'Delete Lab'}
                    </button>
                  )}
                </div>
              </div>

              <div className="subtabs" role="tablist" aria-label="Lab sections">
                {LAB_TABS.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={activeTab === tab.id}
                    className={`subtab-btn ${activeTab === tab.id ? 'is-active' : ''}`}
                    onClick={() => setActiveTab(tab.id)}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {(activeTab === 'assignments' || activeTab === 'cat') && (
                <TeacherLabWeeksTab
                  key={activeTab}
                  labId={selectedLab.id}
                  kind={activeTab === 'cat' ? 'cat' : 'lab'}
                  canDelete={selectedLab.is_owner}
                  onNavigate={onNavigate}
                />
              )}

              {activeTab === 'scores' && (
                <LabScoresTab
                  labId={selectedLab.id}
                  labName={selectedLab.name}
                  onNavigate={onNavigate}
                />
              )}

              {activeTab === 'materials' && (
                <LabMaterialsTab
                  key={selectedLab.id}
                  area="teacher"
                  labId={selectedLab.id}
                  onNavigate={onNavigate}
                />
              )}

              {activeTab === 'students' && (
                <div>
                  {studentsError && (
                    <div className="alert alert-error" role="alert">
                      {studentsError}
                    </div>
                  )}

                  {studentsSuccess && (
                    <div className="alert alert-success" role="status">
                      {studentsSuccess}
                    </div>
                  )}

                  {isLoadingStudents ? (
                    <p className="loading-text">Loading enrolled students...</p>
                  ) : students.length === 0 ? (
                    <div className="status-box">
                      <p className="status-box-title">No students joined yet</p>
                      <p className="status-box-text">
                        Share join code <strong>{selectedLab.join_code}</strong>{' '}
                        with your students. They enter it in My Labs, under Join Lab.
                      </p>
                    </div>
                  ) : (
                    <>
                      <div className="filter-bar">
                        <SearchField value={studentSearch} onChange={setStudentSearch} />
                      </div>
                      <p className="table-note" role="status">
                        {shownStudents.length} of {plural(students.length, 'student')}. Select a
                        name to see the student's progress.
                      </p>
                      <div className="table-wrap">
                        <table className="data-table data-table-medium">
                          <thead>
                            <tr>
                              <th>Roll No</th>
                              <th>Name</th>
                              <th>Email</th>
                              <th>Department</th>
                              <th>Joined</th>
                              {selectedLab.is_owner && <th>Action</th>}
                            </tr>
                          </thead>
                          <tbody>
                            {shownStudents.map((student) => (
                              <tr key={student.id}>
                                <td>{student.roll_no ?? '—'}</td>
                                <td>
                                  <button
                                    type="button"
                                    className="link-button table-link"
                                    onClick={() =>
                                      onNavigate(
                                        `/teacher/labs/${selectedLab.id}/students/${student.id}`
                                      )
                                    }
                                  >
                                    {student.name}
                                  </button>
                                </td>
                                <td>{student.email}</td>
                                <td>{student.department ?? '—'}</td>
                                <td>{formatDate(student.joined_at)}</td>
                                {selectedLab.is_owner && (
                                  <td>
                                    <button
                                      type="button"
                                      className="btn btn-danger-outline btn-sm"
                                      disabled={removingStudentId === student.id}
                                      onClick={() => handleRemoveStudent(student)}
                                    >
                                      {removingStudentId === student.id
                                        ? 'Removing...'
                                        : 'Remove'}
                                    </button>
                                  </td>
                                )}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </>
                  )}
                </div>
              )}

              {activeTab === 'teachers' && (
                <div className="section-stack">
                  <div className="shared-lab-note">
                    Co-teachers can jointly create new weeks, edit week
                    assignments, publish questions, upload study materials, and
                    view student submissions. Only the parent teacher (creator)
                    can delete the lab, delete weeks or assignments, manage
                    teachers, and remove students.
                  </div>

                  {teachersError && (
                    <div className="alert alert-error" role="alert">
                      {teachersError}
                    </div>
                  )}

                  {teachersSuccess && (
                    <div className="alert alert-success" role="status">
                      {teachersSuccess}
                    </div>
                  )}

                  {selectedLab.is_owner && (
                    <div className="status-box">
                      <p className="status-box-title">Add Co-Teacher</p>
                      {availableTeachers.length === 0 ? (
                        <p className="status-box-text">
                          No other teacher accounts are available to add right
                          now.
                        </p>
                      ) : (
                        <form
                          onSubmit={handleAddTeacher}
                          className="co-teacher-form"
                        >
                          <select
                            aria-label="Select teacher to add"
                            value={selectedTeacherId}
                            onChange={(e) => setSelectedTeacherId(e.target.value)}
                            disabled={isAddingTeacher}
                            className="co-teacher-select"
                          >
                            {availableTeachers.map((teacher) => (
                              <option key={teacher.id} value={teacher.id}>
                                {teacher.name} ({teacher.email})
                              </option>
                            ))}
                          </select>
                          <button
                            type="submit"
                            className="btn btn-primary btn-sm"
                            disabled={isAddingTeacher || !selectedTeacherId}
                          >
                            {isAddingTeacher ? 'Adding...' : 'Add Teacher'}
                          </button>
                        </form>
                      )}
                    </div>
                  )}

                  {isLoadingTeachers ? (
                    <p className="loading-text">Loading lab teachers...</p>
                  ) : (
                    <div className="table-wrap">
                      <table className="data-table">
                        <thead>
                          <tr>
                            <th>Name</th>
                            <th>Email</th>
                            <th>Role</th>
                            <th>Added</th>
                            {selectedLab.is_owner && <th>Action</th>}
                          </tr>
                        </thead>
                        <tbody>
                          {labTeachers.map((teacher) => (
                            <tr key={teacher.id}>
                              <td>{teacher.name}</td>
                              <td>{teacher.email}</td>
                              <td>
                                <RoleBadge isOwner={teacher.is_owner}>
                                  {teacher.is_owner ? 'Parent Teacher' : 'Co-Teacher'}
                                </RoleBadge>
                              </td>
                              <td>{teacher.added_at ? formatDate(teacher.added_at) : '—'}</td>
                              {selectedLab.is_owner && (
                                <td>
                                  {teacher.is_owner ? (
                                    <span className="muted-text">Creator</span>
                                  ) : (
                                    <button
                                      type="button"
                                      className="btn btn-danger-outline btn-sm"
                                      disabled={removingTeacherId === teacher.id}
                                      onClick={() => handleRemoveTeacher(teacher)}
                                    >
                                      {removingTeacherId === teacher.id
                                        ? 'Removing...'
                                        : 'Remove'}
                                    </button>
                                  )}
                                </td>
                              )}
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
              <p>Select a lab to manage its assignments, CATs, files and students.</p>
            </div>
            <button type="button" className="btn btn-primary" onClick={openCreatePage}>
              + Create Lab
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
              <p className="status-box-title">No labs created yet</p>
              <p className="status-box-text">
                Use the Create Lab button to make your first lab. You get a join code for your
                students.
              </p>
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
                    <div className="lab-list-title-row">
                      <span className="lab-list-title">{lab.name}</span>
                      <RoleBadge isOwner={lab.is_owner}>
                        {lab.is_owner ? 'Owner' : 'Shared'}
                      </RoleBadge>
                    </div>
                    {lab.description && (
                      <span className="lab-list-desc">{lab.description}</span>
                    )}
                    <span className="lab-list-teacher">
                      {lab.is_owner
                        ? lab.co_teacher_count > 0
                          ? `Shared with ${lab.co_teacher_count} ${
                              lab.co_teacher_count === 1
                                ? 'co-teacher'
                                : 'co-teachers'
                            }`
                          : 'Only you'
                        : `Parent teacher: ${lab.owner_name}`}
                    </span>
                    <span className="lab-list-teacher">
                      {[
                        plural(lab.student_count, 'student'),
                        plural(lab.assignment_count, 'assignment'),
                        plural(lab.cat_count, 'CAT'),
                      ].join(' · ')}
                    </span>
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
