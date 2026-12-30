export interface CatSettingsRequest {
  starts_at: string;
  ends_at: string;
  /** Minutes per student. null gives everyone until the end time. */
  duration_minutes: number | null;
  allow_run: boolean;
  /** Times a student may leave the exam screen before marks are reduced. */
  free_switches: number;
  /** Percent of the total marks for each later switch. One more submits the CAT. */
  reductions: number[];
}

export interface CatSettings extends CatSettingsRequest {
  results_released: boolean;
}

export type CatState = 'upcoming' | 'open' | 'closed';
export type FinishReason = 'student' | 'time' | 'switches' | 'teacher';

export interface StudentCat {
  id: number;
  lab_id: number;
  lab_name: string;
  week_number: number;
  title: string;
  instructions: string | null;
  question_count: number;
  max_total: number;
  allowed_languages: string[];
  allow_copy_paste: boolean;
  settings: CatSettings;
  state: CatState;
  opens_in_seconds: number;
  attempt: 'none' | 'active' | 'finished';
  finish_reason: FinishReason | null;
  switch_count: number;
  /** Only after the teacher releases the marks. */
  result: { score: number; reduction_percent: number; final_mark: number } | null;
}

export type LeaveKind = 'tab' | 'window' | 'fullscreen' | 'closed';

export interface ExamState {
  finished: boolean;
  finish_reason: FinishReason | null;
  seconds_left: number;
  switch_count: number;
  free_switches: number;
  reductions: number[];
}

export interface ExamStart extends ExamState {
  questions: { id: number; title: string; points: number; submitted: boolean }[];
}

export interface CatSwitch {
  id: number;
  kind: LeaveKind | 'disconnected';
  left_at: string;
  returned_at: string | null;
  ignored: boolean;
}

/** The full score, or the score after the reductions. */
export type FinalChoice = 'score' | 'reduced';

export interface CatStudent {
  student_id: number;
  name: string;
  email: string;
  roll_no: string | null;
  department: string | null;
  status: 'absent' | 'active' | 'finished';
  started_at: string | null;
  finished_at: string | null;
  finish_reason: FinishReason | null;
  seconds_left: number | null;
  is_disconnected: boolean;
  switches: CatSwitch[];
  switch_count: number;
  reduction_percent: number;
  score: number | null;
  reduced_score: number | null;
  final_mark: number | null;
  /** The teacher entered the final mark of this student. */
  is_edited: boolean;
  /** The AI reviews of all questions together. "none" when nothing was submitted. */
  review_status: ReviewStatus;
}

export type ReviewStatus = 'none' | 'pending' | 'processing' | 'completed' | 'failed';

export interface ReviewContent {
  complexity: { time_explanation: string; time: string; space_explanation: string; space: string };
  quality: { readability: string; structure: string; naming: string; practices: string };
  issues: {
    logic: string[];
    unnecessary_operations: string[];
    inefficient_code: string[];
    edge_cases: string[];
  };
  suggestions: { efficiency: string[]; alternatives: string[]; code_quality: string[] };
}

export interface QuestionReview {
  question_id: number;
  sequence_number: number;
  title: string;
  status: ReviewStatus;
  language: string | null;
  source_code: string | null;
  review: ReviewContent | null;
  /** Why it failed. Only sent to teachers. */
  error: string | null;
}

export interface StudentReview {
  /** False while somebody may still write the CAT. */
  available: boolean;
  questions: QuestionReview[];
}

export interface CatOverview {
  settings: CatSettings;
  state: CatState;
  max_total: number;
  pending_count: number;
  /** The final mark of every student whose mark is not edited. */
  final_choice: FinalChoice;
  students: CatStudent[];
}
