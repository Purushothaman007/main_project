import { CatSettings, CatSettingsRequest } from './cat';

export type SupportedLanguage = 'python' | 'java' | 'cpp';

export const LANGUAGE_NAMES: Record<SupportedLanguage, string> = {
  python: 'Python 3.11',
  java: 'Java 17',
  cpp: 'C++ (GCC)',
};

export const SUPPORTED_LANGUAGES = Object.keys(LANGUAGE_NAMES) as SupportedLanguage[];

/** A CAT is a week of kind "cat" with extra settings. */
export type WeekKind = 'lab' | 'cat';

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
  allow_copy_paste: boolean;
  hints_enabled: boolean;
  allowed_languages: SupportedLanguage[];
  cat?: CatSettingsRequest;
}

export interface WeekCreateRequest extends WeekUpsertRequest {
  kind: WeekKind;
  question_ids: number[];
}

export interface TeacherWeekSummary {
  id: number;
  lab_id: number;
  week_number: number;
  title: string;
  instructions: string | null;
  is_published: boolean;
  allow_copy_paste: boolean;
  hints_enabled: boolean;
  allowed_languages: SupportedLanguage[];
  kind: WeekKind;
  cat: CatSettings | null;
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
  question_version: number;
  hidden_test_count: number;
  pending_test_count: number;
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
  allow_copy_paste: boolean;
  hints_enabled: boolean;
  allowed_languages: SupportedLanguage[];
  kind: WeekKind;
  cat: CatSettings | null;
  is_owner: boolean;
  created_at: string;
  questions: TeacherQuestionSummary[];
}

export interface TestCaseInput {
  input_data: string;
  expected_output: string;
  is_sample: boolean;
  sequence_number?: number;
  weight: number;
}

export interface TestCaseItem {
  id: number;
  input_data: string;
  expected_output: string;
  is_sample: boolean;
  sequence_number: number;
  weight: number;
  source: 'teacher' | 'generated';
  category: TestCategory | null;
  status: 'draft' | 'approved' | 'stale';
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
  bank_question_id: number;
  question_version: number;
  has_solution: boolean;
  test_cases: TestCaseItem[];
}

export interface GradingResult {
  number: number;
  is_sample: boolean;
  outcome: string;
  weight: number;
  points: number;
}

/** grading_status is null when the question has no test cases to score with. */
export interface SubmissionScore {
  grading_status: 'queued' | 'running' | 'done' | 'failed' | null;
  score: number | null;
  max_score: number | null;
  grading_report: { passed: number; total: number; results: GradingResult[] } | null;
}

export interface TeacherSubmissionItem extends SubmissionScore {
  id: number;
  question_id: number;
  question_title: string;
  student_id: number;
  student_name: string;
  student_email: string;
  roll_no: string | null;
  language: string;
  source_code: string;
  status: string;
  execution_result: Record<string, unknown> | null;
  submitted_at: string;
}

export interface StudentWeekSummary {
  id: number;
  lab_id: number;
  lab_name: string;
  week_number: number;
  title: string;
  instructions: string | null;
  created_at: string;
  allowed_languages: SupportedLanguage[];
  hints_enabled: boolean;
  material_count: number;
  /** Questions that are open now, and how many of them this student submitted. */
  question_count: number;
  answered_count: number;
  max_total: number;
  /** null when there is nothing to mark yet. */
  mark: number | null;
}

export interface StudentQuestionListItem {
  id: number;
  title: string;
  points: number;
  sequence_number: number;
  submitted: boolean;
  submission_count: number;
  final_score: number | null;
}

export interface StudentWeekDetail {
  id: number;
  lab_id: number;
  lab_name: string;
  week_number: number;
  title: string;
  instructions: string | null;
  created_at: string;
  allowed_languages: SupportedLanguage[];
  hints_enabled: boolean;
  questions: StudentQuestionListItem[];
}

export interface StudentSampleTestCase {
  id: number;
  input_data: string;
  expected_output: string;
  sequence_number: number;
}

export interface StudentSubmissionItem extends SubmissionScore {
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
  allow_copy_paste: boolean;
  hints_enabled: boolean;
  allowed_languages: SupportedLanguage[];
  /** In a CAT no scores are shown, and running code may be off. */
  is_cat: boolean;
  allow_run: boolean;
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

export type TestCategory = 'minimum' | 'maximum' | 'random' | 'special';

export interface QuestionBankItem {
  id: number;
  title: string;
  problem_statement: string;
  constraints_text: string | null;
  version: number;
  author_name: string | null;
  has_solution: boolean;
  hidden_test_count: number;
  week_count: number;
}

export interface QuestionSolution {
  language: SupportedLanguage;
  source_code: string;
}

export interface QuestionTest {
  id: number;
  input_data: string;
  expected_output: string;
  source: 'teacher' | 'generated';
  is_sample: boolean;
  weight: number;
  award_to_all: boolean;
  job_id: number | null;
  category: TestCategory | null;
  status: 'draft' | 'approved' | 'stale';
  sequence_number: number;
}

export interface GenerationJob {
  id: number;
  status: 'queued' | 'running' | 'completed' | 'needs_attention' | 'failed';
  step: string | null;
  error: string | null;
  seed: number;
  model: string | null;
  generator_script: string | null;
  validator_script: string | null;
  report: {
    warnings: string[];
    counts: Record<string, number>;
    answer_rule?: { script: string; minimum: number } | null;
  } | null;
  created_at: string;
  finished_at: string | null;
}

export interface GenerationState {
  title: string;
  question_version: number;
  is_published: boolean;
  sample_count: number;
  has_constraints: boolean;
  solution: QuestionSolution | null;
  /** Python program that accepts any correct answer, or null for an exact match. */
  checker: string | null;
  job: GenerationJob | null;
  points: number;
  submission_count: number;
  test_cases: QuestionTest[];
}

export interface TestSettingsChange {
  id: number;
  is_sample?: boolean;
  weight?: number;
  /** Give the marks of this test to everyone who submitted. */
  award_to_all?: boolean;
}
