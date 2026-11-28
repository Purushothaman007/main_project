export type UserRole = 'admin' | 'teacher' | 'student';

export interface User {
  id: number;
  name: string;
  email: string;
  role: UserRole;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface LoginResponse {
  access_token: string;
  token_type: string;
  user: User;
}

export interface RegisterRequest {
  name: string;
  email: string;
  password: string;
}

export interface CreateTeacherRequest {
  name: string;
  email: string;
  password: string;
}

export interface RecentTeacherItem {
  id: number;
  name: string;
  email: string;
  created_at: string;
}

export interface AdminDashboardResponse {
  total_teachers: number;
  total_students: number;
  recent_teachers: RecentTeacherItem[];
}
