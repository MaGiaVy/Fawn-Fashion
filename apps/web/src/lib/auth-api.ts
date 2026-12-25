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
  cart_merge_result?: {
    merged: boolean;
    merged_items_count: number;
    warnings: Array<{ sku: string; code: string; message: string }>;
  };
}

export interface RegisterResponseData {
  requires_email_verification: true;
  message: string;
  user: {
    id: string;
    email: string;
    full_name: string;
    status: 'PENDING_VERIFICATION';
    roles: string[];
    avatar_url: string | null;
  };
}

export interface UserProfileData extends AuthUser {
  phone: string | null;
  date_of_birth: string | null;
  gender: 'MALE' | 'FEMALE' | 'OTHER' | null;
  status: string;
  email_verified_at: string | null;
  has_password: boolean;
  google_linked: boolean;
  created_at: string;
}

export interface ActiveSessionData {
  id: string;
  ip_address: string | null;
  user_agent: string | null;
  created_at: string;
  expires_at: string;
  is_current: boolean;
}

export type GhnAddressMode = 'NEW_2_LEVEL' | 'LEGACY_3_LEVEL';

export interface UserAddressData {
  id: string;
  recipient_name: string;
  recipient_phone: string;
  province_id: number;
  province_name: string;
  district_id: number | null;
  district_name: string | null;
  ward_code: string;
  ward_name: string;
  street_address: string;
  address_type: 'HOME' | 'OFFICE';
  address_mode: GhnAddressMode;
  is_default: boolean;
  created_at: string;
  updated_at: string;
}

export interface AddressListData {
  address_mode: GhnAddressMode;
  max_addresses: number;
  items: UserAddressData[];
}

export interface ShippingLocationItem {
  id?: number;
  code?: string | null;
  province_id?: number;
  district_id?: number | null;
  name: string;
}

export interface ShippingLocationsData {
  address_mode: GhnAddressMode;
  level: 'province' | 'district' | 'ward';
  items: ShippingLocationItem[];
}

export interface SignedUploadParams {
  provider: 'cloudinary' | 'mock';
  upload_url: string;
  cloud_name: string;
  api_key: string;
  timestamp: number;
  signature: string;
  folder: string;
  public_id: string;
  allowed_formats: string[];
  max_file_size_bytes: number;
}

export interface WishlistItemData {
  product_id: string;
  added_at: string;
  product: {
    id: string;
    name: string;
    slug: string;
    style_code: string;
    primary_image_url: string | null;
    min_price: number;
    max_price: number;
    compare_at_price: number | null;
    in_stock: boolean;
  };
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

async function authenticatedRequest<T>(
  input: string,
  init: RequestInit = {},
): Promise<T> {
  let token = getAccessToken();
  if (!token) {
    const refreshed = await refreshSessionRequest();
    token = refreshed.access_token;
  }

  const send = (bearer: string) =>
    fetch(input, {
      ...init,
      credentials: 'include',
      headers: {
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(init.headers ?? {}),
        Authorization: `Bearer ${bearer}`,
      },
    });

  let res = await send(token);
  if (res.status === 401) {
    try {
      const refreshed = await refreshSessionRequest();
      res = await send(refreshed.access_token);
    } catch {
      setAccessToken(null);
    }
  }

  return parseJsonResponse<T>(res);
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
}): Promise<RegisterResponseData> {
  const res = await fetch('/api/v1/auth/register', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<RegisterResponseData>(res);
}

export async function verifyEmailRequest(
  token: string,
): Promise<{ verified: true; message: string }> {
  const res = await fetch('/api/v1/auth/verify-email', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  });
  return parseJsonResponse<{ verified: true; message: string }>(res);
}

export async function resendVerificationRequest(
  email: string,
): Promise<{ sent: true; cooldown_seconds: number; message: string }> {
  const res = await fetch('/api/v1/auth/resend-verification', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  return parseJsonResponse<{
    sent: true;
    cooldown_seconds: number;
    message: string;
  }>(res);
}

export async function forgotPasswordRequest(
  email: string,
): Promise<{ sent: true; message: string }> {
  const res = await fetch('/api/v1/auth/forgot-password', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  return parseJsonResponse<{ sent: true; message: string }>(res);
}

export async function resetPasswordRequest(payload: {
  token: string;
  new_password: string;
  confirm_password: string;
}): Promise<{ reset: true; message: string }> {
  const res = await fetch('/api/v1/auth/reset-password', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<{ reset: true; message: string }>(res);
}

export async function changePasswordRequest(payload: {
  current_password?: string;
  new_password: string;
  confirm_password: string;
}): Promise<{ changed: true; access_token: string; expires_in: number }> {
  const data = await authenticatedRequest<{
    changed: true;
    access_token: string;
    expires_in: number;
  }>('/api/v1/auth/change-password', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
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

export async function fetchProfileRequest(): Promise<UserProfileData> {
  return authenticatedRequest<UserProfileData>('/api/v1/users/me', {
    method: 'GET',
  });
}

export async function updateProfileRequest(payload: {
  full_name?: string;
  phone?: string | null;
  date_of_birth?: string | null;
  gender?: 'MALE' | 'FEMALE' | 'OTHER' | null;
  avatar_key?: string | null;
  avatar_url?: string | null;
  avatar_mime_type?: string;
  avatar_file_size_bytes?: number;
}): Promise<UserProfileData> {
  return authenticatedRequest<UserProfileData>('/api/v1/users/me', {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export async function createAvatarUploadSignature(payload: {
  content_type: string;
  file_size_bytes: number;
}): Promise<SignedUploadParams> {
  return authenticatedRequest<SignedUploadParams>(
    '/api/v1/users/me/avatar/upload-signature',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
}

export async function uploadAvatarFile(file: File): Promise<UserProfileData> {
  const signed = await createAvatarUploadSignature({
    content_type: file.type,
    file_size_bytes: file.size,
  });

  if (signed.provider === 'mock') {
    const mockUrl = `https://res.cloudinary.com/${signed.cloud_name}/image/upload/${signed.public_id}`;
    return updateProfileRequest({
      avatar_key: signed.public_id,
      avatar_url: mockUrl,
      avatar_mime_type: file.type,
      avatar_file_size_bytes: file.size,
    });
  }

  const form = new FormData();
  form.append('file', file);
  form.append('api_key', signed.api_key);
  form.append('timestamp', String(signed.timestamp));
  form.append('signature', signed.signature);
  form.append('folder', signed.folder);
  form.append('public_id', signed.public_id);
  form.append('allowed_formats', signed.allowed_formats.join(','));

  const uploadRes = await fetch(signed.upload_url, {
    method: 'POST',
    body: form,
  });
  const uploaded = (await uploadRes.json().catch(() => null)) as {
    public_id?: string;
    secure_url?: string;
    error?: { message?: string };
  } | null;

  if (!uploadRes.ok || !uploaded?.public_id || !uploaded?.secure_url) {
    throw new AuthApiError(
      uploadRes.status || 502,
      'UPLOAD_FAILED',
      uploaded?.error?.message ?? 'Không thể tải ảnh đại diện lên Cloudinary.',
    );
  }

  return updateProfileRequest({
    avatar_key: uploaded.public_id,
    avatar_url: uploaded.secure_url,
    avatar_mime_type: file.type,
    avatar_file_size_bytes: file.size,
  });
}

export async function fetchSessionsRequest(): Promise<ActiveSessionData[]> {
  return authenticatedRequest<ActiveSessionData[]>('/api/v1/users/me/sessions', {
    method: 'GET',
  });
}

export async function revokeSessionRequest(
  sessionId: string,
): Promise<{ revoked_session_id: string }> {
  return authenticatedRequest<{ revoked_session_id: string }>(
    `/api/v1/users/me/sessions/${encodeURIComponent(sessionId)}`,
    { method: 'DELETE' },
  );
}

export async function fetchAddressesRequest(): Promise<AddressListData> {
  return authenticatedRequest<AddressListData>('/api/v1/addresses', {
    method: 'GET',
  });
}

export async function createAddressRequest(payload: {
  recipient_name: string;
  recipient_phone: string;
  province_id: number;
  district_id?: number | null;
  ward_code: string;
  street_address: string;
  address_type?: 'HOME' | 'OFFICE';
  is_default?: boolean;
}): Promise<UserAddressData> {
  return authenticatedRequest<UserAddressData>('/api/v1/addresses', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updateAddressRequest(
  id: string,
  payload: {
    recipient_name?: string;
    recipient_phone?: string;
    province_id?: number;
    district_id?: number | null;
    ward_code?: string;
    street_address?: string;
    address_type?: 'HOME' | 'OFFICE';
    is_default?: boolean;
  },
): Promise<UserAddressData> {
  return authenticatedRequest<UserAddressData>(
    `/api/v1/addresses/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    },
  );
}

export async function setDefaultAddressRequest(
  id: string,
): Promise<UserAddressData> {
  return authenticatedRequest<UserAddressData>(
    `/api/v1/addresses/${encodeURIComponent(id)}/default`,
    { method: 'PATCH' },
  );
}

export async function deleteAddressRequest(
  id: string,
): Promise<{ deleted: true; id: string; promoted_default_id: string | null }> {
  return authenticatedRequest<{
    deleted: true;
    id: string;
    promoted_default_id: string | null;
  }>(`/api/v1/addresses/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function fetchShippingLocations(params: {
  level: 'province' | 'district' | 'ward';
  province_id?: number;
  district_id?: number;
}): Promise<ShippingLocationsData> {
  const qs = new URLSearchParams({ level: params.level });
  if (params.province_id !== undefined) {
    qs.set('province_id', String(params.province_id));
  }
  if (params.district_id !== undefined) {
    qs.set('district_id', String(params.district_id));
  }
  const res = await fetch(`/api/v1/shipping/locations?${qs.toString()}`, {
    method: 'GET',
    credentials: 'include',
  });
  return parseJsonResponse<ShippingLocationsData>(res);
}

export async function fetchWishlistRequest(): Promise<WishlistItemData[]> {
  return authenticatedRequest<WishlistItemData[]>('/api/v1/wishlists?page=1&limit=24', {
    method: 'GET',
  });
}

export async function removeWishlistItemRequest(
  productId: string,
): Promise<{ product_id: string; removed: boolean }> {
  return authenticatedRequest<{ product_id: string; removed: boolean }>(
    `/api/v1/wishlists/${encodeURIComponent(productId)}`,
    { method: 'DELETE' },
  );
}
