import type { Request, Response } from 'express';

export type CartLineStatus =
  | 'AVAILABLE'
  | 'OUT_OF_STOCK'
  | 'INSUFFICIENT_STOCK'
  | 'UNAVAILABLE';

export interface CartIdentity {
  userId?: string | null;
  anonymousSessionId?: string | null;
}

export interface CartLineView {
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
  line_status: CartLineStatus;
  price_changed: boolean;
  price_change_note: string | null;
}

export interface CartCouponView {
  code: string;
  type: 'PERCENTAGE' | 'FIXED_AMOUNT' | 'FREE_SHIPPING';
  discount_amount: number;
  min_order_amount: number;
  is_valid: boolean;
  invalid_reason?: string;
}

export interface CartSummaryView {
  selected_items_count: number;
  selected_total_qty: number;
  subtotal: number;
  product_discount: number;
  shipping_discount: number;
  estimated_total: number;
  has_blocking_issues: boolean;
  has_price_changes: boolean;
}

export interface CartView {
  cart_id: string | null;
  anonymous_session_id: string | null;
  items: CartLineView[];
  applied_coupons: CartCouponView[];
  coupon_messages: string[];
  summary: CartSummaryView;
}

export type CartMergeWarningCode =
  | 'QTY_CAPPED_TO_STOCK'
  | 'QTY_CAPPED_TO_MAX'
  | 'OUT_OF_STOCK'
  | 'SKU_UNAVAILABLE'
  | 'CART_LINE_LIMIT_REACHED';

export interface CartMergeWarning {
  sku: string;
  code: CartMergeWarningCode;
  message: string;
}

export interface MergeCartResult {
  merged: boolean;
  merged_items_count: number;
  cart: CartView;
  warnings: CartMergeWarning[];
}

export const ANON_CART_COOKIE = 'anonymous_session_id';
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

export function getGuestCartTtlDays(): number {
  const n = Number(process.env.GUEST_CART_TTL_DAYS ?? 14);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 14;
}

export function extractAnonymousSessionId(req: Request): {
  anonId: string | null;
  hadInvalidCookie: boolean;
} {
  const cookies = (req as Request & { cookies?: Record<string, unknown> }).cookies;
  const fromCookie = cookies?.[ANON_CART_COOKIE];
  if (typeof fromCookie === 'string' && fromCookie.length > 0) {
    if (isValidUuid(fromCookie)) {
      return { anonId: fromCookie.trim().toLowerCase(), hadInvalidCookie: false };
    }
    return { anonId: null, hadInvalidCookie: true };
  }

  const header = req.headers['x-anonymous-session-id'];
  if (typeof header === 'string' && header.length > 0) {
    if (isValidUuid(header)) {
      return { anonId: header.trim().toLowerCase(), hadInvalidCookie: false };
    }
  }
  return { anonId: null, hadInvalidCookie: false };
}

export function setAnonymousSessionCookie(res: Response, value: string): void {
  const isProd = process.env.NODE_ENV === 'production';
  const maxAgeMs = getGuestCartTtlDays() * 24 * 60 * 60 * 1000;
  res.cookie(ANON_CART_COOKIE, value, {
    httpOnly: true,
    secure: isProd,
    sameSite: 'lax',
    path: '/',
    maxAge: maxAgeMs,
  });
}

export function clearAnonymousSessionCookie(res: Response): void {
  const isProd = process.env.NODE_ENV === 'production';
  res.clearCookie(ANON_CART_COOKIE, {
    httpOnly: true,
    secure: isProd,
    sameSite: 'lax',
    path: '/',
  });
}
