import { SubmissionScore } from './weeklyLab';

export interface ScoreQuestion {
  id: number;
  title: string;
  points: number;
  sequence_number: number;
}

/** One student's mark for one question. */
export interface QuestionScore {
  question_id: number;
  /** The submission with the highest score. */
  submission_id: number | null;
  submission_count: number;
  best_score: number | null;
  override_score: number | null;
  bonus: number;
  reason: string | null;
  /** null when there is nothing to mark yet. */
  final_score: number | null;
}

export interface StudentScores {
  student_id: number;
  name: string;
  email: string;
  roll_no: string | null;
  department: string | null;
  total: number;
  scores: QuestionScore[];
}

export interface WeekScores {
  max_total: number;
  pending_count: number;
  questions: ScoreQuestion[];
  students: StudentScores[];
}

export interface LabScores {
  max_total: number;
  pending_count: number;
  weeks: {
    id: number;
    kind: 'lab' | 'cat';
    week_number: number;
    title: string;
    max_total: number;
  }[];
  students: {
    student_id: number;
    name: string;
    email: string;
    roll_no: string | null;
    department: string | null;
    /** In the order of the weeks. null when there is nothing to mark yet. */
    week_totals: (number | null)[];
    total: number;
  }[];
}

export interface BonusRequest {
  question_id: number;
  marks: number;
  audience: 'submitted' | 'all';
  reason?: string | null;
}

export interface SubmissionDetail extends SubmissionScore {
  id: number;
  question_id: number;
  question_title: string;
  question_points: number;
  student_id: number;
  student_name: string;
  student_email: string;
  roll_no: string | null;
  department: string | null;
  language: string;
  source_code: string;
  status: string;
  execution_result: Record<string, unknown> | null;
  submitted_at: string;
  question_score: QuestionScore;
}

export interface WeekStatistics {
  student_count: number;
  submitted_count: number;
  completed_count: number;
  submission_count: number;
  max_total: number;
  average_total: number | null;
  highest_total: number | null;
  lowest_total: number | null;
  distribution: { label: string; student_count: number }[];
  questions: {
    question_id: number;
    title: string;
    points: number;
    submitted_count: number;
    full_marks_count: number;
    average_score: number | null;
  }[];
}
