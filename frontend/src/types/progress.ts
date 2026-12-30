import { AdminSubmission, EvaluationSummary } from './admin';
import { CatState, StudentCat } from './cat';
import { WeekKind } from './weeklyLab';

/** One student in one lab. */
export interface StudentProgress {
  student_id: number;
  name: string;
  email: string;
  roll_no: string | null;
  department: string | null;
  lab_id: number;
  lab_name: string;
  joined_at: string;
  last_submitted_at: string | null;
  /** Weekly assignments. One is completed when every question has a submission. */
  assignment_count: number;
  completed_count: number;
  assignment_mark: number;
  assignment_max: number;
  /** CATs that have opened. The marks are only from CATs with a final mark. */
  cat_count: number;
  cats_taken: number;
  cat_mark: number;
  cat_max: number;
}

export interface StudentWeekProgress {
  id: number;
  kind: WeekKind;
  week_number: number;
  title: string;
  is_published: boolean;
  question_count: number;
  answered_count: number;
  max_total: number;
  /** null when there is nothing to mark yet. */
  mark: number | null;
  /** Only for a CAT. */
  cat_state: Exclude<CatState, 'upcoming'> | null;
  attempt: StudentCat['attempt'] | null;
}

export interface StudentProgressDetail extends StudentProgress {
  weeks: StudentWeekProgress[];
}

export interface TeacherDashboard {
  /** Each student once, however many labs they share with this teacher. */
  student_count: number;
  evaluation: EvaluationSummary;
  recent_submissions: AdminSubmission[];
  recent_joins: {
    student_id: number;
    student_name: string;
    lab_id: number;
    lab_name: string;
    joined_at: string;
  }[];
  /** Generated test cases that wait for the teacher's approval. */
  tests_to_review: {
    lab_id: number;
    lab_name: string;
    week_id: number;
    kind: WeekKind;
    week_number: number;
    question_id: number;
    question_title: string;
    test_count: number;
  }[];
}
