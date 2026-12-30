import { UserRole } from './auth';
import { CatState } from './cat';
import { LabStudent, LabTeacher } from './lab';
import { StudyMaterialItem } from './studyMaterial';
import { WeekKind } from './weeklyLab';

export type AccountStatus = 'ready' | 'temporary_password' | 'details_missing';

export const ACCOUNT_STATUS_LABELS: Record<AccountStatus, string> = {
  ready: 'Ready',
  temporary_password: 'Temporary password',
  details_missing: 'Details missing',
};

/** An account as an admin sees it. */
export interface Account {
  id: number;
  name: string;
  email: string;
  role: UserRole;
  roll_no: string | null;
  department: string | null;
  must_change_password: boolean;
  account_status: AccountStatus;
  created_at: string;
}

export interface AccountDetail extends Account {
  labs: { id: number; name: string; since: string; is_owner: boolean }[];
  submission_count: number;
  last_submission_at: string | null;
  /** Why the role is fixed, or null when it can be changed. */
  role_locked_reason: string | null;
}

export interface AdminLab {
  id: number;
  name: string;
  description: string | null;
  join_code: string;
  teacher_name: string;
  co_teacher_count: number;
  student_count: number;
  assignment_count: number;
  cat_count: number;
  material_count: number;
  submission_count: number;
  /** The newest submission or enrollment. */
  last_activity_at: string | null;
  is_active: boolean;
  created_at: string;
}

export interface AdminLabDetail extends AdminLab {
  teachers: LabTeacher[];
  students: LabStudent[];
}

export interface AdminCatInfo {
  starts_at: string;
  ends_at: string;
  duration_minutes: number | null;
  state: CatState;
  started_count: number;
  finished_count: number;
  results_released: boolean;
}

/** A weekly assignment, or a CAT when `cat` is set. */
export interface AdminWeek {
  id: number;
  lab_id: number;
  lab_name: string;
  teacher_name: string;
  kind: WeekKind;
  week_number: number;
  title: string;
  is_published: boolean;
  hints_enabled: boolean;
  allowed_languages: string[];
  question_count: number;
  published_question_count: number;
  max_total: number;
  student_count: number;
  submitted_count: number;
  /** Students who submitted every question of a weekly assignment, and the others. */
  completed_count: number;
  missing_count: number;
  submission_count: number;
  pending_count: number;
  failed_count: number;
  created_at: string;
  cat: AdminCatInfo | null;
}

/** "unscored" submissions belong to questions that had no approved test cases. */
export type ScoringStatus = 'done' | 'pending' | 'failed' | 'unscored';

export const SCORING_LABELS: Record<ScoringStatus, string> = {
  done: 'Scored',
  pending: 'Waiting',
  failed: 'Failed',
  unscored: 'No tests',
};

export interface AdminSubmission {
  id: number;
  student_id: number;
  student_name: string;
  student_roll_no: string | null;
  lab_id: number;
  lab_name: string;
  week_id: number;
  kind: WeekKind;
  week_number: number;
  question_id: number;
  question_title: string;
  language: string;
  submitted_at: string;
  scoring: ScoringStatus;
  score: number | null;
  max_score: number | null;
  passed_tests: number | null;
  total_tests: number | null;
}

export interface EvaluationSummary extends Record<ScoringStatus, number> {
  total: number;
  average_percent: number | null;
  by_language: Record<string, number>;
  /** Oldest first, ending today. */
  daily: { day: string; count: number }[];
}

export interface AdminMaterial extends StudyMaterialItem {
  lab_id: number;
  lab_name: string;
  kind: WeekKind;
  week_number: number;
  week_title: string;
}

export interface AdminDashboardResponse {
  total_teachers: number;
  total_students: number;
  unfinished_accounts: number;
  total_labs: number;
  active_labs: number;
  active_days: number;
  total_assignments: number;
  published_assignments: number;
  total_cats: number;
  open_cats: number;
  upcoming_cats: number;
  total_materials: number;
  materials_size: number;
  evaluation: EvaluationSummary;
  hints: { provider: string; model: string; enabled_assignments: number };
  next_cats: AdminWeek[];
  recent_teachers: { id: number; name: string; email: string; created_at: string }[];
}

export interface ExecutionHealth {
  status: string;
  docker_reachable: boolean;
  images: { python: boolean; java: boolean; cpp: boolean };
}
