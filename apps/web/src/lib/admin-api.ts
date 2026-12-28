import {
  AuthApiError,
  getAccessToken,
  refreshSessionRequest,
  setAccessToken,
  type SignedUploadParams,
} from './auth-api';

export interface PaginationMeta {
  page: number;
  limit: number;
  total_items: number;
  total_pages: number;
  has_next: boolean;
  has_prev: boolean;
}

export interface PaginatedResult<T> {
  items: T[];
  meta: PaginationMeta;
}

export interface AdminUserItem {
  id: string;
  email: string;
  full_name: string;
  phone: string | null;
  avatar_url: string | null;
  status: 'PENDING_VERIFICATION' | 'ACTIVE' | 'LOCKED';
  lock_reason: string | null;
  roles: string[];
  primary_role: string;
  last_login_at: string | null;
  created_at: string;
  orders_count: number;
}

export interface AdminRoleItem {
  id: string;
  code: string;
  name: string;
  description: string | null;
  is_system: boolean;
  users_count: number;
  permissions: string[];
}

export interface AdminPermissionItem {
  id: string;
  key: string;
  module: string;
  description: string | null;
}

export interface AuditLogEntry {
  id: string;
  actor_id: string | null;
  actor_role: string;
  actor_email: string | null;
  actor_name: string | null;
  action: string;
  entity_type: string;
  entity_id: string;
  old_values: Record<string, unknown> | null;
  new_values: Record<string, unknown> | null;
  request_id: string | null;
  ip_address: string | null;
  user_agent: string | null;
  created_at: string;
}

export interface AdminProductVariant {
  id: string;
  sku: string;
  variant_label: string;
  price_override: number | null;
  compare_at_price_override: number | null;
  effective_price?: number;
  weight_grams: number;
  is_default: boolean;
  is_active: boolean;
  inventory?: {
    on_hand_qty: number;
    reserved_qty: number;
    available_qty: number;
  };
}

export interface AdminProductImage {
  id: string;
  object_key: string;
  image_url: string;
  alt_text: string | null;
  sort_order: number;
  is_primary: boolean;
  color_attribute_value_id: string | null;
}

export interface AdminProductItem {
  id: string;
  name: string;
  slug: string;
  style_code: string;
  category_id: string;
  brand_id: string | null;
  size_guide_id: string | null;
  description: string | null;
  material: string | null;
  fit_style: string | null;
  care_instructions: string | null;
  base_price: number;
  base_compare_at_price: number | null;
  min_price: number;
  max_price: number;
  status: 'DRAFT' | 'ACTIVE' | 'HIDDEN' | 'ARCHIVED';
  created_at: string;
  updated_at?: string;
  variants?: AdminProductVariant[];
  images?: AdminProductImage[];
  primary_image_url?: string | null;
}

export interface AdminCategoryNode {
  id: string;
  parent_id: string | null;
  name: string;
  slug: string;
  description: string | null;
  image_url: string | null;
  level: number;
  sort_order: number;
  is_active: boolean;
  direct_product_count?: number;
  total_product_count?: number;
  children?: AdminCategoryNode[];
}

export interface AdminBrandItem {
  id: string;
  name: string;
  slug: string;
  logo_url: string | null;
  is_active: boolean;
}

export interface AdminAttributeValue {
  id: string;
  value: string;
  slug: string;
  code: string;
  hex_color: string | null;
  sort_order: number;
  is_active: boolean;
}

export interface AdminAttributeItem {
  id: string;
  code: string;
  name: string;
  display_type: 'COLOR_SWATCH' | 'TEXT_PILL';
  is_filterable: boolean;
  sort_order: number;
  values: AdminAttributeValue[];
}

export interface AdminSizeGuideItem {
  id: string;
  name: string;
  chart_data: Record<string, unknown> | null;
  image_url: string | null;
  notes: string | null;
}

export async function adminFetchRaw(
  input: string,
  init: RequestInit = {},
): Promise<Response> {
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
  return res;
}

interface AdminJsonBody<T> {
  success?: boolean;
  data?: T;
  error?: {
    code: string;
    message: string;
    details?: Array<Record<string, unknown>>;
  };
}

interface AdminPaginatedBody<T> {
  success?: boolean;
  data?: T[];
  meta?: PaginationMeta;
  error?: {
    code: string;
    message: string;
    details?: Array<Record<string, unknown>>;
  };
}

export async function adminRequest<T>(
  input: string,
  init: RequestInit = {},
): Promise<T> {
  const res = await adminFetchRaw(input, init);
  let body: AdminJsonBody<T> | null = null;
  try {
    body = (await res.json()) as AdminJsonBody<T>;
  } catch {
    body = null;
  }

  if (!res.ok || !body?.success) {
    throw new AuthApiError(
      res.status,
      body?.error?.code ?? 'INTERNAL_SERVER_ERROR',
      body?.error?.message ?? 'Không thể xử lý yêu cầu quản trị.',
      body?.error?.details,
    );
  }
  return body.data as T;
}

export async function adminPaginatedRequest<T>(
  input: string,
): Promise<PaginatedResult<T>> {
  const res = await adminFetchRaw(input, { method: 'GET' });
  let body: AdminPaginatedBody<T> | null = null;
  try {
    body = (await res.json()) as AdminPaginatedBody<T>;
  } catch {
    body = null;
  }

  if (!res.ok || !body?.success) {
    throw new AuthApiError(
      res.status,
      body?.error?.code ?? 'INTERNAL_SERVER_ERROR',
      body?.error?.message ?? 'Không thể tải dữ liệu quản trị.',
      body?.error?.details,
    );
  }
  return {
    items: body.data ?? [],
    meta: body.meta ?? {
      page: 1,
      limit: 20,
      total_items: (body.data ?? []).length,
      total_pages: 1,
      has_next: false,
      has_prev: false,
    },
  };
}

// ---------- USERS & RBAC ----------

export async function fetchAdminUsers(params: {
  scope?: 'all' | 'staff' | 'customer';
  role?: string;
  status?: string;
  q?: string;
  page?: number;
  limit?: number;
}): Promise<PaginatedResult<AdminUserItem>> {
  const qs = new URLSearchParams();
  if (params.scope) qs.set('scope', params.scope);
  if (params.role) qs.set('role', params.role);
  if (params.status) qs.set('status', params.status);
  if (params.q) qs.set('q', params.q);
  if (params.page) qs.set('page', String(params.page));
  if (params.limit) qs.set('limit', String(params.limit));
  return adminPaginatedRequest<AdminUserItem>(`/api/v1/admin/users?${qs.toString()}`);
}

export async function createAdminStaffUser(payload: {
  email: string;
  full_name: string;
  phone?: string | null;
  role_code: string;
}): Promise<AdminUserItem> {
  return adminRequest<AdminUserItem>('/api/v1/admin/users', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updateAdminUser(
  id: string,
  payload: {
    full_name?: string;
    phone?: string | null;
    status?: 'ACTIVE' | 'LOCKED';
    lock_reason?: string | null;
    role_code?: string;
  },
): Promise<AdminUserItem> {
  return adminRequest<AdminUserItem>(
    `/api/v1/admin/users/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    },
  );
}

export async function fetchAdminRoles(): Promise<AdminRoleItem[]> {
  return adminRequest<AdminRoleItem[]>('/api/v1/admin/roles');
}

export async function fetchAdminPermissions(): Promise<AdminPermissionItem[]> {
  return adminRequest<AdminPermissionItem[]>('/api/v1/admin/permissions');
}

export async function updateAdminRolePermissions(
  roleId: string,
  permissionKeys: string[],
): Promise<{ id: string; code: string; name: string; permissions: string[] }> {
  return adminRequest(
    `/api/v1/admin/roles/${encodeURIComponent(roleId)}/permissions`,
    {
      method: 'PUT',
      body: JSON.stringify({ permission_keys: permissionKeys }),
    },
  );
}

// ---------- AUDIT LOGS ----------

export async function fetchAuditLogs(params: {
  actor_id?: string;
  action?: string;
  entity_type?: string;
  entity_id?: string;
  from_date?: string;
  to_date?: string;
  page?: number;
  limit?: number;
}): Promise<PaginatedResult<AuditLogEntry>> {
  const qs = new URLSearchParams();
  if (params.actor_id) qs.set('actor_id', params.actor_id);
  if (params.action) qs.set('action', params.action);
  if (params.entity_type) qs.set('entity_type', params.entity_type);
  if (params.entity_id) qs.set('entity_id', params.entity_id);
  if (params.from_date) qs.set('from_date', params.from_date);
  if (params.to_date) qs.set('to_date', params.to_date);
  if (params.page) qs.set('page', String(params.page));
  if (params.limit) qs.set('limit', String(params.limit));
  return adminPaginatedRequest<AuditLogEntry>(
    `/api/v1/admin/audit-logs?${qs.toString()}`,
  );
}

export async function exportAuditLogsCsv(params: {
  entity_type?: string;
  action?: string;
  from_date?: string;
  to_date?: string;
}): Promise<string> {
  const qs = new URLSearchParams();
  if (params.entity_type) qs.set('entity_type', params.entity_type);
  if (params.action) qs.set('action', params.action);
  if (params.from_date) qs.set('from_date', params.from_date);
  if (params.to_date) qs.set('to_date', params.to_date);
  const res = await adminFetchRaw(
    `/api/v1/admin/audit-logs/export?${qs.toString()}`,
    { method: 'GET' },
  );
  if (!res.ok) {
    throw new AuthApiError(
      res.status,
      'EXPORT_FAILED',
      'Không thể xuất CSV nhật ký hệ thống.',
    );
  }
  return res.text();
}

// ---------- CATALOG: PRODUCTS, VARIANTS, MEDIA ----------

export async function fetchAdminProducts(params: {
  page?: number;
  limit?: number;
  status?: string;
  category_id?: string;
  sku?: string;
}): Promise<PaginatedResult<AdminProductItem>> {
  const qs = new URLSearchParams();
  if (params.page) qs.set('page', String(params.page));
  if (params.limit) qs.set('limit', String(params.limit));
  if (params.status) qs.set('status', params.status);
  if (params.category_id) qs.set('category_id', params.category_id);
  if (params.sku) qs.set('sku', params.sku);
  return adminPaginatedRequest<AdminProductItem>(
    `/api/v1/admin/products?${qs.toString()}`,
  );
}

export async function fetchAdminProductById(
  id: string,
): Promise<AdminProductItem> {
  return adminRequest<AdminProductItem>(
    `/api/v1/admin/products/${encodeURIComponent(id)}`,
  );
}

export async function createAdminProduct(payload: {
  name: string;
  style_code: string;
  slug?: string;
  category_id: string;
  brand_id?: string | null;
  size_guide_id?: string | null;
  description?: string | null;
  material?: string | null;
  fit_style?: string | null;
  base_price: number;
  base_compare_at_price?: number | null;
  status?: 'DRAFT' | 'ACTIVE' | 'HIDDEN' | 'ARCHIVED';
  variants?: Array<{
    sku: string;
    attribute_value_ids?: string[];
    price_override?: number | null;
    weight_grams?: number;
    is_default?: boolean;
    is_active?: boolean;
  }>;
}): Promise<AdminProductItem> {
  return adminRequest<AdminProductItem>('/api/v1/admin/products', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updateAdminProduct(
  id: string,
  payload: {
    name?: string;
    category_id?: string;
    brand_id?: string | null;
    size_guide_id?: string | null;
    description?: string | null;
    material?: string | null;
    fit_style?: string | null;
    base_price?: number;
    base_compare_at_price?: number | null;
  },
): Promise<AdminProductItem> {
  return adminRequest<AdminProductItem>(
    `/api/v1/admin/products/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    },
  );
}

export async function changeAdminProductStatus(
  id: string,
  status: 'DRAFT' | 'ACTIVE' | 'HIDDEN' | 'ARCHIVED',
): Promise<AdminProductItem> {
  return adminRequest<AdminProductItem>(
    `/api/v1/admin/products/${encodeURIComponent(id)}/status`,
    {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    },
  );
}

export async function addAdminProductVariant(
  productId: string,
  payload: {
    sku: string;
    attribute_value_ids?: string[];
    price_override?: number | null;
    compare_at_price_override?: number | null;
    weight_grams?: number;
    is_default?: boolean;
    is_active?: boolean;
  },
): Promise<AdminProductVariant> {
  return adminRequest<AdminProductVariant>(
    `/api/v1/admin/products/${encodeURIComponent(productId)}/variants`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
}

export async function updateAdminProductVariant(
  productId: string,
  variantId: string,
  payload: {
    sku?: string;
    price_override?: number | null;
    compare_at_price_override?: number | null;
    weight_grams?: number;
    is_default?: boolean;
    is_active?: boolean;
  },
): Promise<AdminProductVariant> {
  return adminRequest<AdminProductVariant>(
    `/api/v1/admin/products/${encodeURIComponent(productId)}/variants/${encodeURIComponent(variantId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    },
  );
}

export async function uploadAdminProductImage(
  productId: string,
  file: File,
  options: { is_primary?: boolean; alt_text?: string } = {},
): Promise<AdminProductImage> {
  const signed = await adminRequest<SignedUploadParams>(
    `/api/v1/admin/products/${encodeURIComponent(productId)}/media/upload-signature`,
    {
      method: 'POST',
      body: JSON.stringify({
        mime_type: file.type,
        file_size_bytes: file.size,
      }),
    },
  );

  let objectKey = signed.public_id;
  let imageUrl = `https://res.cloudinary.com/${signed.cloud_name}/image/upload/${signed.public_id}`;

  if (signed.provider !== 'mock') {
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
        uploaded?.error?.message ?? 'Không thể tải ảnh sản phẩm lên Cloudinary.',
      );
    }
    objectKey = uploaded.public_id;
    imageUrl = uploaded.secure_url;
  }

  return adminRequest<AdminProductImage>(
    `/api/v1/admin/products/${encodeURIComponent(productId)}/media`,
    {
      method: 'POST',
      body: JSON.stringify({
        object_key: objectKey,
        image_url: imageUrl,
        is_primary: options.is_primary ?? false,
        alt_text: options.alt_text ?? file.name,
        mime_type: file.type,
        file_size_bytes: file.size,
      }),
    },
  );
}

export async function deleteAdminProductImage(
  productId: string,
  mediaId: string,
): Promise<{ deleted: true }> {
  return adminRequest(
    `/api/v1/admin/products/${encodeURIComponent(productId)}/media/${encodeURIComponent(mediaId)}`,
    { method: 'DELETE' },
  );
}

// ---------- CATALOG: CATEGORIES, BRANDS, ATTRIBUTES, SIZE GUIDES ----------

export async function fetchAdminCategories(): Promise<AdminCategoryNode[]> {
  return adminRequest<AdminCategoryNode[]>('/api/v1/admin/categories');
}

export async function createAdminCategory(payload: {
  name: string;
  slug?: string;
  parent_id?: string | null;
  description?: string | null;
  sort_order?: number;
  is_active?: boolean;
}): Promise<AdminCategoryNode> {
  return adminRequest<AdminCategoryNode>('/api/v1/admin/categories', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updateAdminCategory(
  id: string,
  payload: {
    name?: string;
    slug?: string;
    parent_id?: string | null;
    description?: string | null;
    sort_order?: number;
    is_active?: boolean;
  },
): Promise<AdminCategoryNode> {
  return adminRequest<AdminCategoryNode>(
    `/api/v1/admin/categories/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    },
  );
}

export async function deleteAdminCategory(id: string): Promise<{ deleted: true }> {
  return adminRequest(`/api/v1/admin/categories/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function fetchAdminBrands(): Promise<AdminBrandItem[]> {
  return adminRequest<AdminBrandItem[]>('/api/v1/admin/brands');
}

export async function createAdminBrand(payload: {
  name: string;
  slug?: string;
  is_active?: boolean;
}): Promise<AdminBrandItem> {
  return adminRequest<AdminBrandItem>('/api/v1/admin/brands', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updateAdminBrand(
  id: string,
  payload: { name?: string; is_active?: boolean },
): Promise<AdminBrandItem> {
  return adminRequest<AdminBrandItem>(
    `/api/v1/admin/brands/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    },
  );
}

export async function fetchAdminAttributes(): Promise<AdminAttributeItem[]> {
  return adminRequest<AdminAttributeItem[]>('/api/v1/admin/attributes');
}

export async function createAdminAttribute(payload: {
  code: string;
  name: string;
  display_type?: 'COLOR_SWATCH' | 'TEXT_PILL';
  is_filterable?: boolean;
}): Promise<AdminAttributeItem> {
  return adminRequest<AdminAttributeItem>('/api/v1/admin/attributes', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function createAdminAttributeValue(
  attributeId: string,
  payload: {
    value: string;
    code?: string;
    hex_color?: string | null;
    sort_order?: number;
  },
): Promise<AdminAttributeValue> {
  return adminRequest<AdminAttributeValue>(
    `/api/v1/admin/attributes/${encodeURIComponent(attributeId)}/values`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
}

export async function fetchAdminSizeGuides(): Promise<AdminSizeGuideItem[]> {
  return adminRequest<AdminSizeGuideItem[]>('/api/v1/admin/size-guides');
}

export async function createAdminSizeGuide(payload: {
  name: string;
  notes?: string | null;
  chart_data?: Record<string, unknown>;
}): Promise<AdminSizeGuideItem> {
  return adminRequest<AdminSizeGuideItem>('/api/v1/admin/size-guides', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function formatVnd(amount: number): string {
  return `${new Intl.NumberFormat('vi-VN').format(amount)}₫`;
}
