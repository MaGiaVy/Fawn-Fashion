import { getAccessToken, refreshSessionRequest, type ApiErrorPayload } from './auth-api';

export interface CartLine {
  id: string;
  product_id: string;
  product_name: string;
  product_slug: string;
  sku_id: string;
  sku: string;
  variant_label: string;
  thumbnail_url: string | null;
  quantity: number;
  available_qty: number;
  unit_price_at_added: number;
  current_price: number;
  compare_at_price: number | null;
  line_total: number;
  is_selected: boolean;
  line_status: 'AVAILABLE' | 'OUT_OF_STOCK' | 'INSUFFICIENT_STOCK' | 'UNAVAILABLE';
  price_changed: boolean;
  price_change_note: string | null;
}

export interface CartCoupon {
  code: string;
  type: 'PERCENTAGE' | 'FIXED_AMOUNT' | 'FREE_SHIPPING';
  discount_value?: number;
  max_discount_amount?: number | null;
  discount_amount: number;
  min_order_amount: number;
  is_valid: boolean;
  invalid_reason?: string;
}

export interface CartSummary {
  selected_items_count: number;
  selected_total_qty: number;
  subtotal: number;
  product_discount: number;
  shipping_discount: number;
  estimated_total: number;
  has_blocking_issues: boolean;
  has_price_changes: boolean;
}

export interface CartData {
  cart_id: string | null;
  anonymous_session_id: string | null;
  items: CartLine[];
  applied_coupons: CartCoupon[];
  coupon_messages: string[];
  summary: CartSummary;
}

export interface PublicAvailableCoupon {
  id: string;
  code: string;
  name: string;
  description: string | null;
  discount_type: 'PERCENTAGE' | 'FIXED_AMOUNT' | 'FREE_SHIPPING';
  discount_value: number;
  max_discount_amount: number | null;
  min_order_amount: number;
  scope_type: 'ALL_SHOP' | 'SPECIFIC_CATEGORIES' | 'SPECIFIC_PRODUCTS';
  max_uses_per_customer: number;
  is_eligible: boolean;
  remaining_to_min_order: number;
  starts_at: string;
  ends_at: string;
}

export interface ApiError extends Error {
  status: number;
  code: string;
  details?: Array<Record<string, unknown>>;
}

async function parseJson<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = (body as { error?: ApiErrorPayload }).error;
    const e = new Error(err?.message ?? 'Đã có lỗi xảy ra.') as ApiError;
    e.status = res.status;
    e.code = err?.code ?? 'UNKNOWN_ERROR';
    e.details = err?.details;
    throw e;
  }
  return (body as { data: T }).data;
}

async function cartFetch(
  input: string,
  init: RequestInit = {},
  opts: { allowGuestFallback?: boolean; retry?: boolean } = {},
): Promise<Response> {
  const allowGuestFallback = opts.allowGuestFallback ?? false;
  const retry = opts.retry ?? true;
  const token = getAccessToken();

  const buildHeaders = (bearer: string | null) => {
    const headers = new Headers(init.headers ?? {});
    if (bearer) headers.set('Authorization', `Bearer ${bearer}`);
    else headers.delete('Authorization');
    if (init.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    if (!headers.has('X-Requested-With')) {
      headers.set('X-Requested-With', 'XMLHttpRequest');
    }
    return headers;
  };

  const res = await fetch(input, {
    ...init,
    headers: buildHeaders(token),
    credentials: 'include',
  });

  if (res.status === 401 && retry) {
    try {
      await refreshSessionRequest();
      const refreshedToken = getAccessToken();
      if (refreshedToken) {
        return cartFetch(input, init, { allowGuestFallback, retry: false });
      }
    } catch {
      // No valid refresh session; fall back to guest request if endpoint supports optional auth
    }
    if (allowGuestFallback) {
      return fetch(input, {
        ...init,
        headers: buildHeaders(null),
        credentials: 'include',
      });
    }
  }

  return res;
}

export async function fetchCart(): Promise<CartData> {
  const res = await cartFetch('/api/v1/cart', { method: 'GET' }, { allowGuestFallback: true });
  return parseJson<CartData>(res);
}

export async function addCartItem(input: { sku_id: string; quantity: number }): Promise<CartData> {
  const res = await cartFetch(
    '/api/v1/cart/items',
    { method: 'POST', body: JSON.stringify(input) },
    { allowGuestFallback: true },
  );
  return parseJson<CartData>(res);
}

export async function updateCartItem(
  itemId: string,
  input: { quantity?: number; is_selected?: boolean },
): Promise<CartData> {
  const res = await cartFetch(
    `/api/v1/cart/items/${encodeURIComponent(itemId)}`,
    { method: 'PATCH', body: JSON.stringify(input) },
    { allowGuestFallback: true },
  );
  return parseJson<CartData>(res);
}

export async function changeCartItemVariant(
  itemId: string,
  targetSkuId: string,
): Promise<CartData> {
  const res = await cartFetch(
    `/api/v1/cart/items/${encodeURIComponent(itemId)}/variant`,
    { method: 'PATCH', body: JSON.stringify({ target_sku_id: targetSkuId }) },
    { allowGuestFallback: true },
  );
  return parseJson<CartData>(res);
}

export async function removeCartItemApi(itemId: string): Promise<CartData> {
  const res = await cartFetch(
    `/api/v1/cart/items/${encodeURIComponent(itemId)}`,
    { method: 'DELETE' },
    { allowGuestFallback: true },
  );
  return parseJson<CartData>(res);
}

export async function bulkRemoveCartItems(input: {
  ids?: string[];
  invalid_only?: boolean;
}): Promise<CartData> {
  const params = new URLSearchParams();
  if (input.ids?.length) params.set('ids', input.ids.join(','));
  if (input.invalid_only) params.set('invalid_only', 'true');
  const qs = params.toString();
  const res = await cartFetch(
    `/api/v1/cart/items${qs ? `?${qs}` : ''}`,
    { method: 'DELETE' },
    { allowGuestFallback: true },
  );
  return parseJson<CartData>(res);
}

export async function applyCoupon(code: string): Promise<CartData> {
  const res = await cartFetch('/api/v1/cart/apply-coupon', {
    method: 'POST',
    body: JSON.stringify({ code }),
  });
  return parseJson<CartData>(res);
}

export async function removeCoupon(code?: string): Promise<CartData> {
  const qs = code ? `?code=${encodeURIComponent(code)}` : '';
  const res = await cartFetch(`/api/v1/cart/coupon${qs}`, { method: 'DELETE' });
  return parseJson<CartData>(res);
}

export async function validateCart(): Promise<CartData> {
  const res = await cartFetch('/api/v1/cart/validate', { method: 'POST' });
  return parseJson<CartData>(res);
}

export async function fetchAvailableCoupons(
  subtotal?: number,
): Promise<PublicAvailableCoupon[]> {
  const qs =
    typeof subtotal === 'number' && subtotal > 0
      ? `?subtotal=${Math.floor(subtotal)}`
      : '';
  const res = await cartFetch(
    `/api/v1/coupons/available${qs}`,
    { method: 'GET' },
    { allowGuestFallback: true },
  );
  const data = await parseJson<{ items: PublicAvailableCoupon[] }>(res);
  return data.items;
}
