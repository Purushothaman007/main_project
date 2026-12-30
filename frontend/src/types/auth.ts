export type UserRole = 'admin' | 'teacher' | 'student';

export interface User {
  id: number;
  name: string;
  email: string;
  role: UserRole;
  roll_no: string | null;
  must_change_password: boolean;
  profile_completed: boolean;
}

export interface Profile {
  name: string;
  email: string;
  roll_no: string | null;
  department: string | null;
  date_of_birth: string | null;
  phone: string | null;
  address: string | null;
  blood_group: string | null;
  departments: string[];
  blood_groups: string[];
}

export interface ProfileRequest {
  name: string;
  roll_no: string | null;
  department: string;
  date_of_birth: string;
  phone: string;
  address: string;
  blood_group: string;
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
