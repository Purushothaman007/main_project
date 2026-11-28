export interface Lab {
  id: number;
  name: string;
  description: string | null;
  join_code: string;
  created_at: string;
}

export interface CreateLabRequest {
  name: string;
  description?: string;
}

export interface LabStudent {
  id: number;
  name: string;
  email: string;
  joined_at: string;
}

export interface StudentLabItem {
  id: number;
  name: string;
  description: string | null;
  teacher_name: string;
  joined_at: string;
}

export interface JoinLabRequest {
  join_code: string;
}

export interface JoinLabResponse {
  message: string;
  lab: StudentLabItem;
}
