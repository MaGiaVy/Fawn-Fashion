export interface AuthUser {
  id: string;
  email: string;
  full_name: string;
  roles: string[];
  permissions: string[];
  avatar_url: string | null;
}

export interface AuthSessionData {
  access_token: string;
  expires_in: number;
  user: AuthUser;
}

export interface ApiErrorPayload {
  code: string;
  message: string;
  details?: Array<Record<string, unknown>>;
}

export class AuthApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: Array<Record<string, unknown>>,
  ) {
    super(message);
    this.name = 'AuthApiError';
  }
}

// Access token lives strictly in memory — never in localStorage or sessionStorage (security_spec.md §2.3)
let inMemoryAccessToken: string | null = null;

export function getAccessToken(): string | null {
  return inMemoryAccessToken;
}

export function setAccessToken(token: string | null): void {
  inMemoryAccessToken = token;
}

/**
 * Prevent Open Redirect (BR-01-12): allow only relative internal paths starting with single '/'.
 */
export function sanitizeReturnUrl(raw: string | null | undefined): string {
  if (!raw) return '/';
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\\')) {
    return '/';
  }
  return trimmed;
}

async function parseJsonResponse<T>(res: Response): Promise<T> {
  let body: { success?: boolean; data?: T; error?: ApiErrorPayload } | null = null;
  try {
    body = (await res.json()) as { success?: boolean; data?: T; error?: ApiErrorPayload };
  } catch {
    body = null;
  }

  if (!res.ok || !body?.success) {
    throw new AuthApiError(
      res.status,
      body?.error?.code ?? 'INTERNAL_SERVER_ERROR',
      body?.error?.message ?? 'Không thể kết nối máy chủ. Vui lòng thử lại sau.',
      body?.error?.details,
    );
  }

  return body.data as T;
}

export async function loginRequest(payload: {
  email: string;
  password: string;
  remember_me?: boolean;
}): Promise<AuthSessionData> {
  const res = await fetch('/api/v1/auth/login', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await parseJsonResponse<AuthSessionData>(res);
  setAccessToken(data.access_token);
  return data;
}

export async function registerRequest(payload: {
  full_name: string;
  email: string;
  password: string;
  accept_terms: boolean;
}): Promise<AuthSessionData> {
  const res = await fetch('/api/v1/auth/register', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await parseJsonResponse<AuthSessionData>(res);
  setAccessToken(data.access_token);
  return data;
}

export async function refreshSessionRequest(): Promise<AuthSessionData> {
  const res = await fetch('/api/v1/auth/refresh', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
    },
  });
  const data = await parseJsonResponse<AuthSessionData>(res);
  setAccessToken(data.access_token);
  return data;
}

export async function logoutRequest(allDevices = false): Promise<void> {
  const token = getAccessToken();
  const endpoint = allDevices ? '/api/v1/auth/logout-all' : '/api/v1/auth/logout';
  try {
    await fetch(endpoint, {
      method: 'POST',
      credentials: 'include',
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });
  } finally {
    setAccessToken(null);
  }
}
