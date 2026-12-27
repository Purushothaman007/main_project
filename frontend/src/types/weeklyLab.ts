export type SupportedLanguage = 'python' | 'java' | 'cpp';

export interface ExecutionRequest {
  language: SupportedLanguage;
  code: string;
  stdin?: string;
}

export interface ExecutionResponse {
  success: boolean;
  language: string;
  stdout: string;
  stderr: string;
  exit_code: number;
  execution_time_ms: number;
  status: string;
  execution_id: string;
}

export interface WeekUpsertRequest {
  week_number: number;
  title: string;
  instructions?: string | null;
  is_published: boolean;
}

export interface TeacherWeekSummary {
  id: number;
  lab_id: number;
  week_number: number;
  title: string;
  instructions: string | null;
  is_published: boolean;
  created_at: string;
  question_count: number;
}

export interface TeacherQuestionSummary {
  id: number;
  week_id: number;
  title: string;
  points: number;
  sequence_number: number;
  is_published: boolean;
  test_case_count: number;
  created_at: string;
}

export interface TeacherWeekDetail {
  id: number;
  lab_id: number;
  lab_name: string;
  week_number: number;
  title: string;
  instructions: string | null;
  is_published: boolean;
  is_owner: boolean;
  created_at: string;
  questions: TeacherQuestionSummary[];
}

export interface TestCaseInput {
  input_data: string;
  expected_output: string;
  is_sample: boolean;
  sequence_number?: number;
}

export interface TestCaseItem {
  id: number;
  input_data: string;
  expected_output: string;
  is_sample: boolean;
  sequence_number: number;
}

export interface QuestionUpsertRequest {
  title: string;
  problem_statement: string;
  input_format?: string | null;
  output_format?: string | null;
  constraints_text?: string | null;
  points: number;
  sequence_number: number;
  is_published: boolean;
  test_cases: TestCaseInput[];
}

export interface TeacherQuestionDetail {
  id: number;
  week_id: number;
  title: string;
  problem_statement: string;
  input_format: string | null;
  output_format: string | null;
  constraints_text: string | null;
  sample_input: string | null;
  sample_output: string | null;
  points: number;
  sequence_number: number;
  is_published: boolean;
  created_at: string;
  test_cases: TestCaseItem[];
}

export interface TeacherSubmissionItem {
  id: number;
  question_id: number;
  question_title: string;
  student_id: number;
  student_name: string;
  student_email: string;
  language: string;
  source_code: string;
  status: string;
  execution_result: Record<string, unknown> | null;
  submitted_at: string;
}

export interface StudentWeekSummary {
  id: number;
  lab_id: number;
  week_number: number;
  title: string;
  instructions: string | null;
  created_at: string;
  question_count: number;
}

export interface StudentQuestionListItem {
  id: number;
  title: string;
  points: number;
  sequence_number: number;
  submitted: boolean;
  submission_count: number;
}

export interface StudentWeekDetail {
  id: number;
  lab_id: number;
  lab_name: string;
  week_number: number;
  title: string;
  instructions: string | null;
  created_at: string;
  questions: StudentQuestionListItem[];
}

export interface StudentSampleTestCase {
  id: number;
  input_data: string;
  expected_output: string;
  sequence_number: number;
}

export interface StudentSubmissionItem {
  id: number;
  question_id: number;
  language: string;
  source_code: string;
  status: string;
  execution_result: Record<string, unknown> | null;
  submitted_at: string;
}

export interface StudentDraftItem {
  id: number;
  question_id: number;
  language: string;
  source_code: string;
  updated_at: string;
}

export interface SaveDraftRequest {
  language: SupportedLanguage;
  source_code: string;
}

export interface StudentQuestionDetail {
  id: number;
  week_id: number;
  week_number: number;
  week_title: string;
  lab_id: number;
  lab_name: string;
  title: string;
  problem_statement: string;
  input_format: string | null;
  output_format: string | null;
  constraints_text: string | null;
  sample_input: string | null;
  sample_output: string | null;
  points: number;
  sequence_number: number;
  question_index: number;
  total_questions: number;
  prev_question_id: number | null;
  next_question_id: number | null;
  sample_test_cases: StudentSampleTestCase[];
  submissions: StudentSubmissionItem[];
  drafts: StudentDraftItem[];
}

export interface CreateSubmissionRequest {
  language: SupportedLanguage;
  source_code: string;
  status: string;
  execution_result?: Record<string, unknown> | null;
}
