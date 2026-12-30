import axios from 'axios';
import {
  Account,
  AccountDetail,
  AccountStatus,
  AdminDashboardResponse,
  AdminLab,
  AdminLabDetail,
  AdminMaterial,
  AdminSubmission,
  AdminWeek,
  ExecutionHealth,
  ScoringStatus,
} from '../types/admin';
import {
  CreateTeacherRequest,
  LoginRequest,
  LoginResponse,
  Profile,
  ProfileRequest,
  RegisterRequest,
  User,
} from '../types/auth';
import {
  AddLabTeacherRequest,
  AvailableTeacher,
  CreateLabRequest,
  JoinLabRequest,
  JoinLabResponse,
  Lab,
  LabStudent,
  LabTeacher,
  StudentLabItem,
} from '../types/lab';
import {
  CatOverview,
  ExamStart,
  ExamState,
  LeaveKind,
  FinalChoice,
  StudentCat,
  StudentReview,
} from '../types/cat';
import {
  BonusRequest,
  LabScores,
  QuestionScore,
  SubmissionDetail,
  WeekScores,
  WeekStatistics,
} from '../types/scores';
import { StudentProgress, StudentProgressDetail, TeacherDashboard } from '../types/progress';
import {
  StudyMaterialAccessMode,
  StudyMaterialAccessResponse,
  StudyMaterialItem,
} from '../types/studyMaterial';
import {
  BankQuestion,
  BankQuestionDetail,
  CreateSubmissionRequest,
  ExecutionRequest,
  ExecutionResponse,
  GenerationState,
  QuestionBankItem,
  QuestionContentRequest,
  QuestionSolution,
  QuestionUpsertRequest,
  SaveDraftRequest,
  StudentDraftItem,
  StudentQuestionDetail,
  StudentSubmissionItem,
  StudentWeekDetail,
  StudentWeekSummary,
  TeacherQuestionDetail,
  TeacherQuestionSummary,
  TeacherSubmissionItem,
  TeacherWeekDetail,
  TeacherWeekSummary,
  TestSettingsChange,
  WeekCreateRequest,
  WeekKind,
  WeekUpsertRequest,
} from '../types/weeklyLab';
import { forgetAll } from '../utils/cache';

const TOKEN_STORAGE_KEY = 'coding_lab_access_token';

export const getStoredToken = (): string | null => {
  return localStorage.getItem(TOKEN_STORAGE_KEY);
};

export const setStoredToken = (token: string): void => {
  localStorage.setItem(TOKEN_STORAGE_KEY, token);
};

export const clearStoredToken = (): void => {
  localStorage.removeItem(TOKEN_STORAGE_KEY);
  forgetAll();
};

const EXAM_KEY_STORAGE_KEY = 'coding_lab_exam_key';
let examKey: string | null = null;

/** Identifies this browser, so that a CAT is written in one browser at a time. */
export const getExamKey = (): string => {
  examKey ??= localStorage.getItem(EXAM_KEY_STORAGE_KEY);
  if (!examKey) {
    // crypto.randomUUID is missing on pages opened over plain http.
    examKey = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
      byte.toString(16).padStart(2, '0')
    ).join('');
    localStorage.setItem(EXAM_KEY_STORAGE_KEY, examKey);
  }
  return examKey;
};

const api = axios.create({
  baseURL: '',
  headers: {
    'Content-Type': 'application/json',
  },
  timeout: 15000,
});

api.interceptors.request.use((config) => {
  const token = getStoredToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  config.headers['X-Exam-Key'] = getExamKey();
  return config;
});

export const extractApiError = (error: unknown, fallback: string): string => {
  if (axios.isAxiosError(error)) {
    const detail = error.response?.data?.detail;
    if (typeof detail === 'string' && detail.trim()) {
      return detail;
    }
    if (Array.isArray(detail) && detail.length > 0) {
      const first = detail[0];
      if (typeof first?.msg === 'string') {
        return first.msg;
      }
    }
    if (error.message) {
      return error.message;
    }
  } else if (error instanceof Error && error.message) {
    return error.message;
  }
  return fallback;
};

export const getApiErrorStatus = (error: unknown): number | undefined =>
  axios.isAxiosError(error) ? error.response?.status : undefined;

export const loginApi = async (payload: LoginRequest): Promise<LoginResponse> => {
  const response = await api.post<LoginResponse>('/api/auth/login', payload);
  return response.data;
};

export const registerStudentApi = async (payload: RegisterRequest): Promise<User> => {
  const response = await api.post<User>('/api/auth/register', payload);
  return response.data;
};

export const getMeApi = async (): Promise<User> => {
  const response = await api.get<User>('/api/auth/me');
  return response.data;
};

export const getProfileApi = async (): Promise<Profile> => {
  const response = await api.get<Profile>('/api/profile');
  return response.data;
};

export const saveProfileApi = async (payload: ProfileRequest): Promise<User> => {
  const response = await api.put<User>('/api/profile', payload);
  return response.data;
};

export const changePasswordApi = async (
  currentPassword: string,
  newPassword: string
): Promise<User> => {
  const response = await api.post<User>('/api/profile/password', {
    current_password: currentPassword,
    new_password: newPassword,
  });
  return response.data;
};

export const searchAccountsApi = async (filters: {
  q: string;
  role?: 'teacher' | 'student';
  status?: AccountStatus;
  offset: number;
}): Promise<Account[]> => {
  const response = await api.get<Account[]>('/api/admin/users', { params: filters });
  return response.data;
};

export const getAccountApi = async (userId: number): Promise<AccountDetail> => {
  const response = await api.get<AccountDetail>(`/api/admin/users/${userId}`);
  return response.data;
};

export const changeRoleApi = async (
  userId: number,
  role: 'teacher' | 'student'
): Promise<AccountDetail> => {
  const response = await api.patch<AccountDetail>(`/api/admin/users/${userId}/role`, { role });
  return response.data;
};

export const resetPasswordApi = async (
  userId: number
): Promise<{ temporary_password: string }> => {
  const response = await api.post<{ temporary_password: string }>(
    `/api/admin/users/${userId}/reset-password`
  );
  return response.data;
};

export const createTeacherApi = async (payload: CreateTeacherRequest): Promise<User> => {
  const response = await api.post<User>('/api/admin/teachers', payload);
  return response.data;
};

/** Dashboards count submissions per day in the time zone of this browser. */
const timeZoneParams = () => ({ utc_offset: -new Date().getTimezoneOffset() });

export const getAdminDashboardApi = async (): Promise<AdminDashboardResponse> => {
  const response = await api.get<AdminDashboardResponse>('/api/admin/dashboard', {
    params: timeZoneParams(),
  });
  return response.data;
};

export const getAdminLabsApi = async (): Promise<AdminLab[]> => {
  const response = await api.get<AdminLab[]>('/api/admin/labs');
  return response.data;
};

export const getAdminLabApi = async (labId: number): Promise<AdminLabDetail> => {
  const response = await api.get<AdminLabDetail>(`/api/admin/labs/${labId}`);
  return response.data;
};

export const getAdminWeeksApi = async (filters: {
  kind?: WeekKind;
  lab_id?: number;
}): Promise<AdminWeek[]> => {
  const response = await api.get<AdminWeek[]>('/api/admin/weeks', { params: filters });
  return response.data;
};

export interface SubmissionFilters {
  scoring?: ScoringStatus;
  language?: string;
  q?: string;
  offset: number;
}

export const getAdminSubmissionsApi = async (
  filters: SubmissionFilters
): Promise<AdminSubmission[]> => {
  const response = await api.get<AdminSubmission[]>('/api/admin/submissions', { params: filters });
  return response.data;
};

export const getAdminMaterialsApi = async (): Promise<AdminMaterial[]> => {
  const response = await api.get<AdminMaterial[]>('/api/admin/materials');
  return response.data;
};

export const getAdminMaterialAccessApi = async (
  materialId: number
): Promise<StudyMaterialAccessResponse> => {
  const response = await api.get<StudyMaterialAccessResponse>(
    `/api/admin/materials/${materialId}/access`
  );
  return response.data;
};

export const getExecutionHealthApi = async (): Promise<ExecutionHealth> => {
  const response = await api.get<ExecutionHealth>('/health/execution');
  return response.data;
};

// Overview pages of a teacher, over all labs they own or share
export const getTeacherDashboardApi = async (): Promise<TeacherDashboard> => {
  const response = await api.get<TeacherDashboard>('/api/teacher/dashboard');
  return response.data;
};

export const getTeacherWeeksApi = async (): Promise<AdminWeek[]> => {
  const response = await api.get<AdminWeek[]>('/api/teacher/weeks');
  return response.data;
};

export const getTeacherStudentsApi = async (): Promise<StudentProgress[]> => {
  const response = await api.get<StudentProgress[]>('/api/teacher/students');
  return response.data;
};

export const getTeacherStudentApi = async (
  labId: number,
  studentId: number
): Promise<StudentProgressDetail> => {
  const response = await api.get<StudentProgressDetail>(
    `/api/teacher/labs/${labId}/students/${studentId}`
  );
  return response.data;
};

export const getTeacherSubmissionsApi = async (
  filters: SubmissionFilters & { lab_id?: number; student_id?: number }
): Promise<AdminSubmission[]> => {
  const response = await api.get<AdminSubmission[]>('/api/teacher/submissions', {
    params: filters,
  });
  return response.data;
};

export const getTeacherMaterialsApi = async (labId?: number): Promise<AdminMaterial[]> => {
  const response = await api.get<AdminMaterial[]>('/api/teacher/materials', {
    params: { lab_id: labId },
  });
  return response.data;
};

export const getTeacherLabsApi = async (): Promise<Lab[]> => {
  const response = await api.get<Lab[]>('/api/teacher/labs');
  return response.data;
};

export const createTeacherLabApi = async (payload: CreateLabRequest): Promise<Lab> => {
  const response = await api.post<Lab>('/api/teacher/labs', payload);
  return response.data;
};

export const getTeacherLabDetailApi = async (labId: number): Promise<Lab> => {
  const response = await api.get<Lab>(`/api/teacher/labs/${labId}`);
  return response.data;
};

export const deleteTeacherLabApi = async (labId: number): Promise<void> => {
  await api.delete(`/api/teacher/labs/${labId}`);
};

export const getLabTeachersApi = async (labId: number): Promise<LabTeacher[]> => {
  const response = await api.get<LabTeacher[]>(`/api/teacher/labs/${labId}/teachers`);
  return response.data;
};

export const getAvailableLabTeachersApi = async (
  labId: number
): Promise<AvailableTeacher[]> => {
  const response = await api.get<AvailableTeacher[]>(
    `/api/teacher/labs/${labId}/available-teachers`
  );
  return response.data;
};

export const addLabTeacherApi = async (
  labId: number,
  payload: AddLabTeacherRequest
): Promise<LabTeacher> => {
  const response = await api.post<LabTeacher>(
    `/api/teacher/labs/${labId}/teachers`,
    payload
  );
  return response.data;
};

export const removeLabTeacherApi = async (
  labId: number,
  teacherId: number
): Promise<void> => {
  await api.delete(`/api/teacher/labs/${labId}/teachers/${teacherId}`);
};

export const getLabStudentsApi = async (labId: number): Promise<LabStudent[]> => {
  const response = await api.get<LabStudent[]>(`/api/teacher/labs/${labId}/students`);
  return response.data;
};

export const removeLabStudentApi = async (
  labId: number,
  studentId: number
): Promise<void> => {
  await api.delete(`/api/teacher/labs/${labId}/students/${studentId}`);
};

export const getStudentLabsApi = async (): Promise<StudentLabItem[]> => {
  const response = await api.get<StudentLabItem[]>('/api/student/labs');
  return response.data;
};

export const joinLabApi = async (payload: JoinLabRequest): Promise<JoinLabResponse> => {
  const response = await api.post<JoinLabResponse>('/api/student/labs/join', payload);
  return response.data;
};

export const getStudentLabDetailApi = async (labId: number): Promise<StudentLabItem> => {
  const response = await api.get<StudentLabItem>(`/api/student/labs/${labId}`);
  return response.data;
};

// Overview pages of a student, over all labs they joined
export const getStudentAssignmentsApi = async (): Promise<StudentWeekSummary[]> => {
  const response = await api.get<StudentWeekSummary[]>('/api/student/assignments');
  return response.data;
};

export const getAllStudentCatsApi = async (): Promise<StudentCat[]> => {
  const response = await api.get<StudentCat[]>('/api/student/cats');
  return response.data;
};

export const getStudentSubmissionsApi = async (
  offset: number,
  labId?: number
): Promise<AdminSubmission[]> => {
  const response = await api.get<AdminSubmission[]>('/api/student/submissions', {
    params: { offset, lab_id: labId },
  });
  return response.data;
};

export const getStudentMaterialsApi = async (labId?: number): Promise<AdminMaterial[]> => {
  const response = await api.get<AdminMaterial[]>('/api/student/materials', {
    params: { lab_id: labId },
  });
  return response.data;
};

// Code Execution (existing platform endpoint)
export const executeCodeApi = async (payload: ExecutionRequest): Promise<ExecutionResponse> => {
  const response = await api.post<ExecutionResponse>('/api/v1/execute', payload, {
    timeout: 30000,
  });
  return response.data;
};

// AI Hint Assistant
export interface HintConversationMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface HintApiRequest {
  question_id: number;
  provider?: 'ollama' | 'gemini' | 'groq';
  language: ExecutionRequest['language'];
  source_code?: string;
  hint_level?: 1 | 2 | 3;
  student_message: string;
  error_output?: string;
  conversation_history?: HintConversationMessage[];
  problem_statement?: string;
}

export interface HintApiResponse {
  hint_level: number;
  hint_type: string;
  message: string;
  next_hint_available: boolean;
}

export const requestHintApi = async (payload: HintApiRequest): Promise<HintApiResponse> => {
  const response = await api.post<HintApiResponse>('/api/ai/hints', payload, {
    timeout: 70000,
  });
  return response.data;
};

// Teacher Weekly Lab APIs
export const getTeacherLabWeeksApi = async (
  labId: number,
  kind: WeekKind = 'lab'
): Promise<TeacherWeekSummary[]> => {
  const response = await api.get<TeacherWeekSummary[]>(`/api/teacher/labs/${labId}/weeks`, {
    params: { kind },
  });
  return response.data;
};

export const createTeacherWeekApi = async (
  labId: number,
  payload: WeekCreateRequest
): Promise<TeacherWeekSummary> => {
  const response = await api.post<TeacherWeekSummary>(`/api/teacher/labs/${labId}/weeks`, payload);
  return response.data;
};

export const getTeacherWeekDetailApi = async (
  labId: number,
  weekId: number
): Promise<TeacherWeekDetail> => {
  const response = await api.get<TeacherWeekDetail>(`/api/teacher/labs/${labId}/weeks/${weekId}`);
  return response.data;
};

export const updateTeacherWeekApi = async (
  labId: number,
  weekId: number,
  payload: WeekUpsertRequest
): Promise<TeacherWeekSummary> => {
  const response = await api.put<TeacherWeekSummary>(
    `/api/teacher/labs/${labId}/weeks/${weekId}`,
    payload
  );
  return response.data;
};

export const publishTeacherWeekApi = async (
  labId: number,
  weekId: number,
  isPublished: boolean
): Promise<TeacherWeekSummary> => {
  const response = await api.patch<TeacherWeekSummary>(
    `/api/teacher/labs/${labId}/weeks/${weekId}/publish`,
    { is_published: isPublished }
  );
  return response.data;
};

export const getLabScoresApi = async (labId: number): Promise<LabScores> => {
  const response = await api.get<LabScores>(`/api/teacher/labs/${labId}/scores`);
  return response.data;
};

export const getWeekScoresApi = async (labId: number, weekId: number): Promise<WeekScores> => {
  const response = await api.get<WeekScores>(`/api/teacher/labs/${labId}/weeks/${weekId}/scores`);
  return response.data;
};

/** A null score goes back to the best submission. */
export const setStudentScoreApi = async (
  labId: number,
  weekId: number,
  questionId: number,
  studentId: number,
  payload: { score: number | null; reason?: string | null }
): Promise<QuestionScore> => {
  const response = await api.put<QuestionScore>(
    `/api/teacher/labs/${labId}/weeks/${weekId}/questions/${questionId}/scores/${studentId}`,
    payload
  );
  return response.data;
};

export const addBonusMarksApi = async (
  labId: number,
  weekId: number,
  payload: BonusRequest
): Promise<{ student_count: number }> => {
  const response = await api.post<{ student_count: number }>(
    `/api/teacher/labs/${labId}/weeks/${weekId}/scores/bonus`,
    payload
  );
  return response.data;
};

export const getWeekStatisticsApi = async (
  labId: number,
  weekId: number
): Promise<WeekStatistics> => {
  const response = await api.get<WeekStatistics>(
    `/api/teacher/labs/${labId}/weeks/${weekId}/statistics`
  );
  return response.data;
};

export const getSubmissionDetailApi = async (
  labId: number,
  weekId: number,
  submissionId: number
): Promise<SubmissionDetail> => {
  const response = await api.get<SubmissionDetail>(
    `/api/teacher/labs/${labId}/weeks/${weekId}/submissions/${submissionId}`
  );
  return response.data;
};

export const deleteTeacherWeekApi = async (
  labId: number,
  weekId: number
): Promise<void> => {
  await api.delete(`/api/teacher/labs/${labId}/weeks/${weekId}`);
};

export const getTeacherQuestionDetailApi = async (
  labId: number,
  weekId: number,
  questionId: number
): Promise<TeacherQuestionDetail> => {
  const response = await api.get<TeacherQuestionDetail>(
    `/api/teacher/labs/${labId}/weeks/${weekId}/questions/${questionId}`
  );
  return response.data;
};

export const createTeacherQuestionApi = async (
  labId: number,
  weekId: number,
  payload: QuestionUpsertRequest
): Promise<TeacherQuestionDetail> => {
  const response = await api.post<TeacherQuestionDetail>(
    `/api/teacher/labs/${labId}/weeks/${weekId}/questions`,
    payload
  );
  return response.data;
};

export const updateTeacherQuestionApi = async (
  labId: number,
  weekId: number,
  questionId: number,
  payload: QuestionUpsertRequest
): Promise<TeacherQuestionDetail> => {
  const response = await api.put<TeacherQuestionDetail>(
    `/api/teacher/labs/${labId}/weeks/${weekId}/questions/${questionId}`,
    payload
  );
  return response.data;
};

export const toggleTeacherQuestionPublishApi = async (
  labId: number,
  weekId: number,
  questionId: number,
  isPublished: boolean
): Promise<TeacherQuestionSummary> => {
  const response = await api.patch<TeacherQuestionSummary>(
    `/api/teacher/labs/${labId}/weeks/${weekId}/questions/${questionId}/publish`,
    { is_published: isPublished }
  );
  return response.data;
};

export const deleteTeacherQuestionApi = async (
  labId: number,
  weekId: number,
  questionId: number
): Promise<void> => {
  await api.delete(`/api/teacher/labs/${labId}/weeks/${weekId}/questions/${questionId}`);
};

export const getTeacherWeekSubmissionsApi = async (
  labId: number,
  weekId: number,
  filters?: { questionId?: number; status?: string }
): Promise<TeacherSubmissionItem[]> => {
  const params: Record<string, string | number> = {};
  if (filters?.questionId) params.question_id = filters.questionId;
  if (filters?.status) params.status = filters.status;
  const response = await api.get<TeacherSubmissionItem[]>(
    `/api/teacher/labs/${labId}/weeks/${weekId}/submissions`,
    { params }
  );
  return response.data;
};

// Question bank and test case generation APIs (Teacher)
export const searchQuestionBankApi = async (query: string): Promise<QuestionBankItem[]> => {
  const response = await api.get<QuestionBankItem[]>('/api/teacher/question-bank', {
    params: { q: query },
  });
  return response.data;
};

export const attachQuestionsApi = async (
  labId: number,
  weekId: number,
  questionIds: number[]
): Promise<TeacherQuestionSummary[]> => {
  const response = await api.post<TeacherQuestionSummary[]>(
    `/api/teacher/labs/${labId}/weeks/${weekId}/questions/attach`,
    { question_ids: questionIds }
  );
  return response.data;
};

/** The address of a question in a week. The functions below also take one of the bank. */
export const weekQuestionPath = (labId: number, weekId: number, questionId: number): string =>
  `/api/teacher/labs/${labId}/weeks/${weekId}/questions/${questionId}`;

export const getGenerationStateApi = async (path: string): Promise<GenerationState> => {
  const response = await api.get<GenerationState>(`${path}/generation`);
  return response.data;
};

export const saveQuestionSolutionApi = async (
  path: string,
  payload: QuestionSolution
): Promise<GenerationState> => {
  const response = await api.put<GenerationState>(`${path}/solution`, payload);
  return response.data;
};

export const saveAnswerCheckerApi = async (
  path: string,
  sourceCode: string
): Promise<GenerationState> => {
  const response = await api.put<GenerationState>(
    `${path}/checker`,
    { source_code: sourceCode },
    { timeout: 90000 } // tries the checker on every test case
  );
  return response.data;
};

export const deleteAnswerCheckerApi = async (path: string): Promise<GenerationState> => {
  const response = await api.delete<GenerationState>(`${path}/checker`);
  return response.data;
};

export const startTestGenerationApi = async (path: string): Promise<GenerationState> => {
  const response = await api.post<GenerationState>(`${path}/generate-tests`);
  return response.data;
};

export const updateGeneratedTestApi = async (
  path: string,
  testId: number,
  inputData: string,
  ignoreConstraints: boolean
): Promise<GenerationState> => {
  const response = await api.put<GenerationState>(
    `${path}/generated-tests/${testId}`,
    { input_data: inputData, ignore_constraints: ignoreConstraints },
    { timeout: 90000 } // runs the constraint checker and the teacher's code
  );
  return response.data;
};

export const deleteGeneratedTestApi = async (
  path: string,
  testId: number
): Promise<GenerationState> => {
  const response = await api.delete<GenerationState>(`${path}/generated-tests/${testId}`);
  return response.data;
};

export const deleteAllGeneratedTestsApi = async (path: string): Promise<GenerationState> => {
  const response = await api.delete<GenerationState>(`${path}/generated-tests`);
  return response.data;
};

export const approveGeneratedTestApi = async (
  path: string,
  testId: number
): Promise<GenerationState> => {
  const response = await api.post<GenerationState>(`${path}/generated-tests/${testId}/approve`);
  return response.data;
};

export const approveGeneratedTestsApi = async (path: string): Promise<GenerationState> => {
  const response = await api.post<GenerationState>(`${path}/generated-tests/approve`);
  return response.data;
};

export const changeTestSettingsApi = async (
  path: string,
  changes: TestSettingsChange[]
): Promise<GenerationState> => {
  const response = await api.patch<GenerationState>(`${path}/test-cases`, { changes });
  return response.data;
};

export const regradeSubmissionsApi = async (path: string): Promise<GenerationState> => {
  const response = await api.post<GenerationState>(`${path}/regrade`);
  return response.data;
};

// A teacher's own questions
export const bankQuestionPath = (id: number): string => `/api/teacher/question-bank/${id}`;

export const getOwnQuestionsApi = async (): Promise<BankQuestion[]> => {
  const response = await api.get<BankQuestion[]>('/api/teacher/question-bank/mine');
  return response.data;
};

export const getBankQuestionApi = async (id: number): Promise<BankQuestionDetail> => {
  const response = await api.get<BankQuestionDetail>(bankQuestionPath(id));
  return response.data;
};

export const createBankQuestionApi = async (
  payload: QuestionContentRequest
): Promise<BankQuestionDetail> => {
  const response = await api.post<BankQuestionDetail>('/api/teacher/question-bank', payload);
  return response.data;
};

export const updateBankQuestionApi = async (
  id: number,
  payload: QuestionContentRequest
): Promise<BankQuestionDetail> => {
  const response = await api.put<BankQuestionDetail>(bankQuestionPath(id), payload);
  return response.data;
};

export const copyBankQuestionApi = async (id: number): Promise<BankQuestionDetail> => {
  const response = await api.post<BankQuestionDetail>(`${bankQuestionPath(id)}/copy`);
  return response.data;
};

export const deleteBankQuestionApi = async (id: number): Promise<void> => {
  await api.delete(bankQuestionPath(id));
};

// Student Weekly Lab APIs
export const getStudentLabWeeksApi = async (labId: number): Promise<StudentWeekSummary[]> => {
  const response = await api.get<StudentWeekSummary[]>(`/api/student/labs/${labId}/weeks`);
  return response.data;
};

export const getStudentWeekDetailApi = async (
  labId: number,
  weekId: number
): Promise<StudentWeekDetail> => {
  const response = await api.get<StudentWeekDetail>(`/api/student/labs/${labId}/weeks/${weekId}`);
  return response.data;
};

export const getStudentQuestionDetailApi = async (
  labId: number,
  weekId: number,
  questionId: number
): Promise<StudentQuestionDetail> => {
  const response = await api.get<StudentQuestionDetail>(
    `/api/student/labs/${labId}/weeks/${weekId}/questions/${questionId}`
  );
  return response.data;
};

export const saveStudentDraftApi = async (
  labId: number,
  weekId: number,
  questionId: number,
  payload: SaveDraftRequest
): Promise<StudentDraftItem> => {
  const response = await api.put<StudentDraftItem>(
    `/api/student/labs/${labId}/weeks/${weekId}/questions/${questionId}/draft`,
    payload
  );
  return response.data;
};

/**
 * Best-effort draft save using fetch(..., { keepalive: true }) so pending edits
 * can survive page refresh, tab close, or component unmount.
 */
export const saveStudentDraftKeepalive = (
  labId: number,
  weekId: number,
  questionId: number,
  payload: SaveDraftRequest
): boolean => {
  const token = getStoredToken();
  if (!token || typeof fetch !== 'function') {
    return false;
  }

  const body = JSON.stringify(payload);
  // Browsers enforce a ~64 KB limit on keepalive request bodies.
  if (body.length > 60000) {
    return false;
  }

  try {
    void fetch(
      `/api/student/labs/${labId}/weeks/${weekId}/questions/${questionId}/draft`,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'X-Exam-Key': getExamKey(),
        },
        body,
        keepalive: true,
      }
    ).catch(() => {
      // Best-effort unload flush; errors cannot be surfaced after page close.
    });
    return true;
  } catch {
    return false;
  }
};

export const saveStudentSubmissionApi = async (
  labId: number,
  weekId: number,
  questionId: number,
  payload: CreateSubmissionRequest
): Promise<StudentSubmissionItem> => {
  const response = await api.post<StudentSubmissionItem>(
    `/api/student/labs/${labId}/weeks/${weekId}/questions/${questionId}/submissions`,
    payload
  );
  return response.data;
};

// CAT APIs (Student)
export const getStudentCatsApi = async (labId: number): Promise<StudentCat[]> => {
  const response = await api.get<StudentCat[]>(`/api/student/labs/${labId}/cats`);
  return response.data;
};

export const getStudentCatApi = async (labId: number, catId: number): Promise<StudentCat> => {
  const response = await api.get<StudentCat>(`/api/student/labs/${labId}/cats/${catId}`);
  return response.data;
};

/** The AI review of the student's own code. */
export const getMyReviewApi = async (labId: number, catId: number): Promise<StudentReview> => {
  const response = await api.get<StudentReview>(`/api/student/labs/${labId}/cats/${catId}/review`);
  return response.data;
};

export const startCatApi = async (labId: number, catId: number): Promise<ExamStart> => {
  const response = await api.post<ExamStart>(`/api/student/labs/${labId}/cats/${catId}/start`, {
    device_key: getExamKey(),
  });
  return response.data;
};

export const examHeartbeatApi = async (labId: number, catId: number): Promise<ExamState> => {
  const response = await api.post<ExamState>(
    `/api/student/labs/${labId}/cats/${catId}/heartbeat`
  );
  return response.data;
};

export const finishCatApi = async (labId: number, catId: number): Promise<ExamState> => {
  const response = await api.post<ExamState>(`/api/student/labs/${labId}/cats/${catId}/finish`);
  return response.data;
};

/**
 * Reports leaving or returning to the exam screen. Uses keepalive, so it is also sent when
 * the page closes. Returns null when the server refused it, and throws when it was not reached.
 */
export const reportExamScreenApi = async (
  labId: number,
  catId: number,
  report: { kind: LeaveKind; seconds_ago: number } | null
): Promise<ExamState | null> => {
  const response = await fetch(
    `/api/student/labs/${labId}/cats/${catId}/${report ? 'leave' : 'return'}`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${getStoredToken() ?? ''}`,
        'X-Exam-Key': getExamKey(),
      },
      body: report ? JSON.stringify(report) : undefined,
      keepalive: true,
    }
  );
  if (response.status >= 500) throw new Error('The server could not be reached.');
  return response.ok ? ((await response.json()) as ExamState) : null;
};

// CAT APIs (Teacher)
const catPath = (labId: number, weekId: number): string =>
  `/api/teacher/labs/${labId}/weeks/${weekId}/cat`;

export const getCatOverviewApi = async (labId: number, weekId: number): Promise<CatOverview> => {
  const response = await api.get<CatOverview>(catPath(labId, weekId));
  return response.data;
};

export const getStudentReviewApi = async (
  labId: number,
  weekId: number,
  studentId: number
): Promise<StudentReview> => {
  const response = await api.get<StudentReview>(`${catPath(labId, weekId)}/reviews/${studentId}`);
  return response.data;
};

/** Without a student, the failed reviews of everyone are written again. */
export const retryReviewsApi = async (
  labId: number,
  weekId: number,
  studentId: number | null
): Promise<CatOverview> => {
  const response = await api.post<CatOverview>(`${catPath(labId, weekId)}/reviews/retry`, {
    student_id: studentId,
  });
  return response.data;
};

export const stopCatApi = async (labId: number, weekId: number): Promise<CatOverview> => {
  const response = await api.post<CatOverview>(`${catPath(labId, weekId)}/stop`);
  return response.data;
};

/** Without a student, everyone who is writing gets the time. */
export const giveExtraTimeApi = async (
  labId: number,
  weekId: number,
  payload: { student_id: number | null; minutes: number; reopen: boolean }
): Promise<CatOverview> => {
  const response = await api.post<CatOverview>(`${catPath(labId, weekId)}/extra-time`, payload);
  return response.data;
};

export const ignoreSwitchApi = async (
  labId: number,
  weekId: number,
  switchId: number,
  ignored: boolean
): Promise<CatOverview> => {
  const response = await api.patch<CatOverview>(
    `${catPath(labId, weekId)}/switches/${switchId}`,
    { ignored }
  );
  return response.data;
};

/** A null choice takes the decision back. */
/** Sets what counts as the final mark of all students. Edited marks stay. */
export const chooseFinalMarksApi = async (
  labId: number,
  weekId: number,
  choice: FinalChoice
): Promise<CatOverview> => {
  const response = await api.put<CatOverview>(`${catPath(labId, weekId)}/final-choice`, {
    choice,
  });
  return response.data;
};

/** Without a mark, the edit is taken back. */
export const editFinalMarkApi = async (
  labId: number,
  weekId: number,
  studentId: number,
  mark: number | null
): Promise<CatOverview> => {
  const response = await api.put<CatOverview>(`${catPath(labId, weekId)}/marks`, {
    student_id: studentId,
    mark,
  });
  return response.data;
};

export const releaseCatMarksApi = async (
  labId: number,
  weekId: number,
  released: boolean
): Promise<CatOverview> => {
  const response = await api.put<CatOverview>(`${catPath(labId, weekId)}/release`, { released });
  return response.data;
};

// Study Materials APIs (Teacher)
export const getTeacherStudyMaterialsApi = async (
  labId: number,
  weekId: number
): Promise<StudyMaterialItem[]> => {
  const response = await api.get<StudyMaterialItem[]>(
    `/api/teacher/labs/${labId}/weeks/${weekId}/materials`
  );
  return response.data;
};

export const uploadTeacherStudyMaterialApi = async (
  labId: number,
  weekId: number,
  payload: { title: string; description?: string; file: File },
  onProgress?: (percent: number) => void
): Promise<StudyMaterialItem> => {
  const formData = new FormData();
  formData.append('title', payload.title);
  if (payload.description && payload.description.trim()) {
    formData.append('description', payload.description.trim());
  }
  formData.append('file', payload.file);

  const response = await api.post<StudyMaterialItem>(
    `/api/teacher/labs/${labId}/weeks/${weekId}/materials`,
    formData,
    {
      headers: {
        'Content-Type': 'multipart/form-data',
      },
      timeout: 60000,
      onUploadProgress: (progressEvent) => {
        if (!onProgress || !progressEvent.total) return;
        const pct = Math.round((progressEvent.loaded * 100) / progressEvent.total);
        onProgress(Math.min(100, Math.max(0, pct)));
      },
    }
  );
  return response.data;
};

export const getTeacherStudyMaterialAccessApi = async (
  labId: number,
  weekId: number,
  materialId: number,
  mode: StudyMaterialAccessMode
): Promise<StudyMaterialAccessResponse> => {
  const response = await api.get<StudyMaterialAccessResponse>(
    `/api/teacher/labs/${labId}/weeks/${weekId}/materials/${materialId}/access`,
    { params: { mode } }
  );
  return response.data;
};

export const deleteTeacherStudyMaterialApi = async (
  labId: number,
  weekId: number,
  materialId: number
): Promise<void> => {
  await api.delete(
    `/api/teacher/labs/${labId}/weeks/${weekId}/materials/${materialId}`
  );
};

// Study Materials APIs (Student)
export const getStudentStudyMaterialsApi = async (
  labId: number,
  weekId: number
): Promise<StudyMaterialItem[]> => {
  const response = await api.get<StudyMaterialItem[]>(
    `/api/student/labs/${labId}/weeks/${weekId}/materials`
  );
  return response.data;
};

export const getStudentStudyMaterialAccessApi = async (
  labId: number,
  weekId: number,
  materialId: number,
  mode: StudyMaterialAccessMode
): Promise<StudyMaterialAccessResponse> => {
  const response = await api.get<StudyMaterialAccessResponse>(
    `/api/student/labs/${labId}/weeks/${weekId}/materials/${materialId}/access`,
    { params: { mode } }
  );
  return response.data;
};
