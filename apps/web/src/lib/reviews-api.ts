import {
  AuthApiError,
  getAccessToken,
  refreshSessionRequest,
  type ApiErrorPayload,
} from './auth-api';

const API_BASE = '/api/v1';

export interface ReviewImageData {
  id: string;
  object_key: string;
  image_url: string;
  sort_order: number;
}

export interface ReviewData {
  id: string;
  product_id: string;
  variant_id: string;
  order_id: string;
  reviewer_name: string;
  is_anonymous: boolean;
  verified_buyer: boolean;
  variant_snapshot: string;
  rating: number;
  comment: string | null;
  has_images: boolean;
  images: ReviewImageData[];
  edit_count: number;
  edited_at: string | null;
  can_edit?: boolean;
  status: 'VISIBLE' | 'HIDDEN' | 'DELETED';
  shop_reply: string | null;
  replied_at: string | null;
  analysis_status: 'PENDING_AI' | 'SKIPPED' | 'ANALYZED';
  created_at: string;
  updated_at: string;
}

export interface ProductReviewsResponse {
  summary: {
    avg_rating: number;
    review_count: number;
    distribution: Record<string, number>;
  };
  items: ReviewData[];
  meta: {
    page: number;
    limit: number;
    total_items: number;
    total_pages: number;
    has_next: boolean;
    has_prev: boolean;
  };
}

export interface ReviewMediaUploadPayload {
  object_key: string;
  image_url: string;
}

interface SignedUploadResponse {
  provider: 'cloudinary' | 'mock';
  upload_url: string;
  cloud_name: string;
  api_key: string;
  timestamp: number;
  signature: string;
  folder: string;
  public_id: string;
}

async function authFetchJson<T>(
  path: string,
  init: RequestInit = {},
  retryOn401 = true,
): Promise<T> {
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
      return authFetchJson<T>(path, init, false);
    } catch {
      throw new AuthApiError(401, 'AUTH_TOKEN_EXPIRED', 'Vui lòng đăng nhập lại.');
    }
  }

  const body = (await res.json().catch(() => null)) as
    | { success: true; data: T; meta?: unknown }
    | { success: false; error?: ApiErrorPayload }
    | null;

  if (!res.ok || !body || !body.success) {
    const err = body && !body.success ? body.error : undefined;
    throw new AuthApiError(
      res.status,
      err?.code ?? 'REQUEST_FAILED',
      err?.message ?? 'Không thể xử lý yêu cầu đánh giá.',
    );
  }

  return body.data;
}

export async function fetchProductReviews(
  slug: string,
  params: {
    page?: number;
    limit?: number;
    rating?: number;
    has_images?: boolean;
    sort?: 'newest' | 'rating_desc' | 'rating_asc';
  } = {},
): Promise<ProductReviewsResponse> {
  const qs = new URLSearchParams();
  if (params.page) qs.set('page', String(params.page));
  if (params.limit) qs.set('limit', String(params.limit));
  if (params.rating) qs.set('rating', String(params.rating));
  if (params.has_images) qs.set('has_images', 'true');
  if (params.sort) qs.set('sort', params.sort);
  const query = qs.toString();

  const res = await fetch(
    `${API_BASE}/products/${encodeURIComponent(slug)}/reviews${query ? `?${query}` : ''}`,
    { cache: 'no-store' },
  );
  const body = (await res.json().catch(() => null)) as
    | {
        success: true;
        data: {
          summary: ProductReviewsResponse['summary'];
          items: ReviewData[];
        };
        meta: ProductReviewsResponse['meta'];
      }
    | { success: false; error?: ApiErrorPayload }
    | null;

  if (!res.ok || !body || !body.success) {
    return {
      summary: {
        avg_rating: 0,
        review_count: 0,
        distribution: { '5': 0, '4': 0, '3': 0, '2': 0, '1': 0 },
      },
      items: [],
      meta: {
        page: 1,
        limit: 10,
        total_items: 0,
        total_pages: 1,
        has_next: false,
        has_prev: false,
      },
    };
  }

  return {
    summary: body.data.summary,
    items: body.data.items,
    meta: body.meta,
  };
}

export async function fetchMyReviews(orderId?: string): Promise<ReviewData[]> {
  const qs = orderId ? `?order_id=${encodeURIComponent(orderId)}` : '';
  return authFetchJson<ReviewData[]>(`/reviews/my${qs}`);
}

export async function createReviewRequest(payload: {
  order_id: string;
  sku_id: string;
  rating: number;
  comment?: string;
  media?: ReviewMediaUploadPayload[];
  is_anonymous?: boolean;
}): Promise<ReviewData> {
  return authFetchJson<ReviewData>('/reviews', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updateReviewRequest(
  reviewId: string,
  payload: {
    rating?: number;
    comment?: string;
    media?: ReviewMediaUploadPayload[];
    is_anonymous?: boolean;
  },
): Promise<ReviewData> {
  return authFetchJson<ReviewData>(`/reviews/${encodeURIComponent(reviewId)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export async function uploadReviewImageFile(
  file: File,
): Promise<ReviewMediaUploadPayload> {
  const allowed = ['image/jpeg', 'image/png', 'image/webp'];
  if (!allowed.includes(file.type)) {
    throw new AuthApiError(
      400,
      'VALIDATION_ERROR',
      'Ảnh đánh giá phải có định dạng JPG, PNG hoặc WebP.',
    );
  }
  if (file.size <= 0 || file.size > 5 * 1024 * 1024) {
    throw new AuthApiError(
      400,
      'VALIDATION_ERROR',
      'Dung lượng mỗi ảnh đánh giá tối đa 5MB.',
    );
  }

  const ext =
    file.type === 'image/png'
      ? 'png'
      : file.type === 'image/webp'
        ? 'webp'
        : 'jpg';

  const signed = await authFetchJson<SignedUploadResponse>(
    '/reviews/upload-signature',
    {
      method: 'POST',
      body: JSON.stringify({
        mime_type: file.type,
        file_size_bytes: file.size,
      }),
    },
  );

  if (signed.provider === 'mock') {
    return {
      object_key: signed.public_id,
      image_url: `https://res.cloudinary.com/${signed.cloud_name}/image/upload/${signed.public_id}.${ext}`,
    };
  }

  const form = new FormData();
  form.append('file', file);
  form.append('api_key', signed.api_key);
  form.append('timestamp', String(signed.timestamp));
  form.append('signature', signed.signature);
  form.append('folder', signed.folder);
  form.append('public_id', signed.public_id);
  form.append('allowed_formats', 'jpg,jpeg,png,webp');

  const uploadRes = await fetch(signed.upload_url, {
    method: 'POST',
    body: form,
  });
  const uploadJson = (await uploadRes.json().catch(() => null)) as {
    public_id?: string;
    secure_url?: string;
    error?: { message?: string };
  } | null;

  if (!uploadRes.ok || !uploadJson?.secure_url || !uploadJson?.public_id) {
    throw new AuthApiError(
      502,
      'UPLOAD_FAILED',
      uploadJson?.error?.message ?? 'Không thể tải ảnh đánh giá lên Cloudinary.',
    );
  }

  return {
    object_key: uploadJson.public_id,
    image_url: uploadJson.secure_url,
  };
}
