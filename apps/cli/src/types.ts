export const DEFAULT_API_URL = 'https://api.jadwaloka.id';

export const EXIT_CODES = {
  OK: 0,
  ERROR: 1,
  USAGE: 2,
  AUTH: 3,
} as const;

export type ExitCode = (typeof EXIT_CODES)[keyof typeof EXIT_CODES];

export type AuthType = 'oauth' | 'static';

export interface CliProfile {
  apiUrl: string;
  authType: AuthType;
  accessToken: string;
  refreshToken?: string;
  expiresAt?: string;
  clientId?: string;
  workspaceId?: string;
  workspaceName?: string;
  userEmail?: string;
  scopes?: string[];
}

export interface CredentialsFile {
  default_profile?: string;
  profiles: Record<string, CliProfile>;
}

export interface ResolvedAuth {
  profileName: string | null;
  source: 'env' | 'profile';
  apiUrl: string;
  authType: AuthType;
  token: string;
  refreshToken?: string;
  expiresAt?: string;
  clientId?: string;
}

export interface GlobalOptions {
  json?: boolean;
  apiUrl?: string;
  profile?: string;
}

export interface FieldError {
  field?: string;
  message: string;
}
