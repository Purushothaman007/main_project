export interface Lab {
  id: number;
  name: string;
  description: string | null;
  join_code: string;
  created_at: string;
  teacher_id: number;
  owner_name: string;
  is_owner: boolean;
  co_teacher_count: number;
  student_count: number;
  assignment_count: number;
  cat_count: number;
}

export interface LabTeacher {
  id: number;
  name: string;
  email: string;
  is_owner: boolean;
  added_at: string | null;
}

export interface AvailableTeacher {
  id: number;
  name: string;
  email: string;
}

export interface AddLabTeacherRequest {
  email?: string;
  teacher_id?: number;
}

export interface CreateLabRequest {
  name: string;
  description?: string;
}

export interface LabStudent {
  id: number;
  name: string;
  email: string;
  roll_no: string | null;
  department: string | null;
  joined_at: string;
}

export interface StudentLabItem {
  id: number;
  name: string;
  description: string | null;
  teacher_name: string;
  co_teacher_names?: string[];
  joined_at: string;
}

export interface JoinLabRequest {
  join_code: string;
}

export interface JoinLabResponse {
  message: string;
  lab: StudentLabItem;
}
