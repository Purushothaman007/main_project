import axios from 'axios';
import {
  AdminDashboardResponse,
  CreateTeacherRequest,
  LoginRequest,
  LoginResponse,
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
  StudyMaterialAccessMode,
  StudyMaterialAccessResponse,
  StudyMaterialItem,
} from '../types/studyMaterial';
import {
  CreateSubmissionRequest,
  ExecutionRequest,
  ExecutionResponse,
  GenerationState,
  QuestionBankItem,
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
  WeekUpsertRequest,
} from '../types/weeklyLab';

const TOKEN_STORAGE_KEY = 'coding_lab_access_token';

export const getStoredToken = (): string | null => {
  return localStorage.getItem(TOKEN_STORAGE_KEY);
};

export const setStoredToken = (token: string): void => {
  localStorage.setItem(TOKEN_STORAGE_KEY, token);
};

export const clearStoredToken = (): void => {
  localStorage.removeItem(TOKEN_STORAGE_KEY);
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

export const createTeacherApi = async (payload: CreateTeacherRequest): Promise<User> => {
  const response = await api.post<User>('/api/admin/teachers', payload);
  return response.data;
};

export const getAdminDashboardApi = async (): Promise<AdminDashboardResponse> => {
  const response = await api.get<AdminDashboardResponse>('/api/admin/dashboard');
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
export const getTeacherLabWeeksApi = async (labId: number): Promise<TeacherWeekSummary[]> => {
  const response = await api.get<TeacherWeekSummary[]>(`/api/teacher/labs/${labId}/weeks`);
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

const questionPath = (labId: number, weekId: number, questionId: number): string =>
  `/api/teacher/labs/${labId}/weeks/${weekId}/questions/${questionId}`;

export const getGenerationStateApi = async (
  labId: number,
  weekId: number,
  questionId: number
): Promise<GenerationState> => {
  const response = await api.get<GenerationState>(
    `${questionPath(labId, weekId, questionId)}/generation`
  );
  return response.data;
};

export const saveQuestionSolutionApi = async (
  labId: number,
  weekId: number,
  questionId: number,
  payload: QuestionSolution
): Promise<GenerationState> => {
  const response = await api.put<GenerationState>(
    `${questionPath(labId, weekId, questionId)}/solution`,
    payload
  );
  return response.data;
};

export const saveAnswerCheckerApi = async (
  labId: number,
  weekId: number,
  questionId: number,
  sourceCode: string
): Promise<GenerationState> => {
  const response = await api.put<GenerationState>(
    `${questionPath(labId, weekId, questionId)}/checker`,
    { source_code: sourceCode },
    { timeout: 90000 } // tries the checker on every test case
  );
  return response.data;
};

export const deleteAnswerCheckerApi = async (
  labId: number,
  weekId: number,
  questionId: number
): Promise<GenerationState> => {
  const response = await api.delete<GenerationState>(
    `${questionPath(labId, weekId, questionId)}/checker`
  );
  return response.data;
};

export const startTestGenerationApi = async (
  labId: number,
  weekId: number,
  questionId: number
): Promise<GenerationState> => {
  const response = await api.post<GenerationState>(
    `${questionPath(labId, weekId, questionId)}/generate-tests`
  );
  return response.data;
};

export const updateGeneratedTestApi = async (
  labId: number,
  weekId: number,
  questionId: number,
  testId: number,
  inputData: string,
  ignoreConstraints: boolean
): Promise<GenerationState> => {
  const response = await api.put<GenerationState>(
    `${questionPath(labId, weekId, questionId)}/generated-tests/${testId}`,
    { input_data: inputData, ignore_constraints: ignoreConstraints },
    { timeout: 90000 } // runs the constraint checker and the teacher's code
  );
  return response.data;
};

export const deleteGeneratedTestApi = async (
  labId: number,
  weekId: number,
  questionId: number,
  testId: number
): Promise<GenerationState> => {
  const response = await api.delete<GenerationState>(
    `${questionPath(labId, weekId, questionId)}/generated-tests/${testId}`
  );
  return response.data;
};

export const deleteAllGeneratedTestsApi = async (
  labId: number,
  weekId: number,
  questionId: number
): Promise<GenerationState> => {
  const response = await api.delete<GenerationState>(
    `${questionPath(labId, weekId, questionId)}/generated-tests`
  );
  return response.data;
};

export const approveGeneratedTestApi = async (
  labId: number,
  weekId: number,
  questionId: number,
  testId: number
): Promise<GenerationState> => {
  const response = await api.post<GenerationState>(
    `${questionPath(labId, weekId, questionId)}/generated-tests/${testId}/approve`
  );
  return response.data;
};

export const approveGeneratedTestsApi = async (
  labId: number,
  weekId: number,
  questionId: number
): Promise<GenerationState> => {
  const response = await api.post<GenerationState>(
    `${questionPath(labId, weekId, questionId)}/generated-tests/approve`
  );
  return response.data;
};

export const changeTestSettingsApi = async (
  labId: number,
  weekId: number,
  questionId: number,
  changes: TestSettingsChange[]
): Promise<GenerationState> => {
  const response = await api.patch<GenerationState>(
    `${questionPath(labId, weekId, questionId)}/test-cases`,
    { changes }
  );
  return response.data;
};

export const regradeSubmissionsApi = async (
  labId: number,
  weekId: number,
  questionId: number
): Promise<GenerationState> => {
  const response = await api.post<GenerationState>(
    `${questionPath(labId, weekId, questionId)}/regrade`
  );
  return response.data;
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
