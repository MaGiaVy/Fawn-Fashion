import {
  AuthApiError,
  getAccessToken,
  refreshSessionRequest,
  type ApiErrorPayload,
} from './auth-api';

const API_BASE = '/api/v1';

export interface NotificationItemData {
  id: string;
  event_code: string;
  title: string;
  body: string;
  action_url: string | null;
  metadata: unknown;
  is_read: boolean;
  read_at: string | null;
  created_at: string;
}

export interface UnreadCountData {
  unread_count: number;
  display_badge: string;
}

export interface NotificationPreferencesData {
  email_enabled: boolean;
  in_app_enabled: boolean;
  order_updates: boolean;
  review_replies: boolean;
  updated_at: string;
}

export interface NotificationsListResponse {
  items: NotificationItemData[];
  meta: {
    page: number;
    limit: number;
    total_items: number;
    total_pages: number;
    has_next: boolean;
    has_prev: boolean;
  };
}

async function authFetchEnvelope<T>(
  path: string,
  init: RequestInit = {},
  retryOn401 = true,
): Promise<{ data: T; meta?: NotificationsListResponse['meta'] }> {
  const token = getAccessToken();
  const headers: Record<string, string> = {
    ...(init.headers as Record<string, string> | undefined),
  };
  if (init.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
    credentials: 'include',
  });

  if (res.status === 401 && retryOn401) {
    try {
      await refreshSessionRequest();
      return authFetchEnvelope<T>(path, init, false);
    } catch {
      throw new AuthApiError(401, 'AUTH_TOKEN_EXPIRED', 'Vui lòng đăng nhập lại.');
    }
  }

  const body = (await res.json().catch(() => null)) as
    | { success: true; data: T; meta?: NotificationsListResponse['meta'] }
    | { success: false; error?: ApiErrorPayload }
    | null;

  if (!res.ok || !body || !body.success) {
    const err = body && !body.success ? body.error : undefined;
    throw new AuthApiError(
      res.status,
      err?.code ?? 'REQUEST_FAILED',
      err?.message ?? 'Không thể tải thông báo.',
    );
  }

  return { data: body.data, meta: body.meta };
}

export async function fetchNotificationsRequest(
  params: { page?: number; limit?: number; is_read?: boolean } = {},
): Promise<NotificationsListResponse> {
  const qs = new URLSearchParams();
  if (params.page) qs.set('page', String(params.page));
  if (params.limit) qs.set('limit', String(params.limit));
  if (params.is_read !== undefined) qs.set('is_read', String(params.is_read));
  const query = qs.toString();

  const res = await authFetchEnvelope<NotificationItemData[]>(
    `/notifications${query ? `?${query}` : ''}`,
  );
  return {
    items: res.data,
    meta: res.meta ?? {
      page: 1,
      limit: 20,
      total_items: res.data.length,
      total_pages: 1,
      has_next: false,
      has_prev: false,
    },
  };
}

export async function fetchUnreadNotificationCount(): Promise<UnreadCountData> {
  const res = await authFetchEnvelope<UnreadCountData>('/notifications/unread-count');
  return res.data;
}

export async function markNotificationReadRequest(
  id: string,
): Promise<NotificationItemData> {
  const res = await authFetchEnvelope<NotificationItemData>(
    `/notifications/${encodeURIComponent(id)}/read`,
    { method: 'PATCH' },
  );
  return res.data;
}

export async function markAllNotificationsReadRequest(): Promise<{
  updated_count: number;
}> {
  const res = await authFetchEnvelope<{ updated_count: number }>(
    '/notifications/read-all',
    { method: 'PATCH' },
  );
  return res.data;
}

export async function fetchNotificationPreferencesRequest(): Promise<NotificationPreferencesData> {
  const res = await authFetchEnvelope<NotificationPreferencesData>(
    '/notifications/preferences',
  );
  return res.data;
}

export async function updateNotificationPreferencesRequest(
  payload: Partial<
    Pick<
      NotificationPreferencesData,
      'email_enabled' | 'in_app_enabled' | 'order_updates' | 'review_replies'
    >
  >,
): Promise<NotificationPreferencesData> {
  const res = await authFetchEnvelope<NotificationPreferencesData>(
    '/notifications/preferences',
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    },
  );
  return res.data;
}
