export interface ApiEnvelope<T> {
  code: number;
  message: string;
  data: T;
}

export interface UserProfile {
  id: number;
  username: string;
  nickname: string;
  avatar_url: string;
  bio: string;
  hide_online: boolean;
  hide_read_receipt: boolean;
  allow_search_by_username?: boolean;
  created_at: string;
  updated_at: string;
}

export interface TokenPair {
  access_token: string;
  refresh_token: string;
  expires_in: number;
}

export interface AuthResponse {
  user: UserProfile;
  tokens: TokenPair;
}

export interface HealthResponse {
  status: string;
  service: string;
  version: string;
  timestamp: number;
}

export interface RegisterPayload {
  username: string;
  password: string;
  nickname?: string;
}

export interface LoginPayload {
  username: string;
  password: string;
}

export interface UpdateProfilePayload {
  nickname?: string;
  avatar_url?: string;
  bio?: string;
  hide_online?: boolean;
  hide_read_receipt?: boolean;
  allow_search_by_username?: boolean;
}

export interface ChangePasswordPayload {
  old_password: string;
  new_password: string;
}
