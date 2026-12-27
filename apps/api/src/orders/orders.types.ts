import { createHash, randomBytes } from 'node:crypto';
import type {
  OrderStatus,
  PaymentStatus,
  ReturnStatus,
  ShipmentStatus,
} from '@prisma/client';

export type OrderPaymentMethod = 'COD' | 'ZALOPAY' | 'ZERO_AMOUNT';
export type ShippingFeeSource = 'CARRIER' | 'FALLBACK';
export type OrderStatusAxis = 'ORDER' | 'PAYMENT' | 'SHIPPING' | 'RETURN';
export type OrderActorType = 'CUSTOMER' | 'STAFF' | 'SYSTEM' | 'WEBHOOK';

export const ORDER_COD_MAX_AMOUNT_VND = 5_000_000n;
export const FREESHIP_THRESHOLD_VND = 3_000_000n;
export const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
export const ORDER_CREATED_JOB_TYPE = 'order.created';

const CROCKFORD_BASE32 = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

/**
 * Generates an opaque order code `ORD-YYYYMMDD-XXXXXX` using Asia/Ho_Chi_Minh date
 * and 6 random Crockford Base32 characters (security_spec.md §3.3).
 */
export function generateOrderCode(now: Date = new Date()): string {
  const vnTime = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  const yyyy = vnTime.getUTCFullYear();
  const mm = String(vnTime.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(vnTime.getUTCDate()).padStart(2, '0');

  const bytes = randomBytes(6);
  let suffix = '';
  for (let i = 0; i < 6; i += 1) {
    suffix += CROCKFORD_BASE32[bytes[i] % CROCKFORD_BASE32.length];
  }
  return `ORD-${yyyy}${mm}${dd}-${suffix}`;
}

/**
 * Fallback shipping fee calculator (pure BigInt VND).
 * shortcut: fallback flat-rate shipping fee until ShippingCarrierAdapter (#10) lands
 */
export function calculateFallbackShippingFee(
  subtotal: bigint,
  provinceId: number,
): { shippingFee: bigint; source: ShippingFeeSource } {
  if (subtotal >= FREESHIP_THRESHOLD_VND) {
    return { shippingFee: 0n, source: 'FALLBACK' };
  }
  // Major hubs (TP.HCM = 202, Ha Noi = 201): 30.000đ; other provinces: 35.000đ
  const fee = provinceId === 202 || provinceId === 201 ? 30_000n : 35_000n;
  return { shippingFee: fee, source: 'FALLBACK' };
}

/**
 * Exact BigInt pro-rata allocation of order-level product discount across lines.
 * Guarantees sum(allocated) === totalProductDiscount with zero floating-point drift.
 */
export function allocateProRataDiscounts(
  lineSubtotals: bigint[],
  totalProductDiscount: bigint,
): bigint[] {
  if (lineSubtotals.length === 0) return [];
  if (totalProductDiscount <= 0n) {
    return lineSubtotals.map(() => 0n);
  }

  const subtotal = lineSubtotals.reduce((acc, v) => acc + v, 0n);
  if (subtotal <= 0n) {
    return lineSubtotals.map(() => 0n);
  }

  const cappedTotal =
    totalProductDiscount > subtotal ? subtotal : totalProductDiscount;
  const allocated: bigint[] = new Array<bigint>(lineSubtotals.length).fill(0n);
  let assigned = 0n;

  for (let i = 0; i < lineSubtotals.length - 1; i += 1) {
    const share = (cappedTotal * lineSubtotals[i]) / subtotal;
    const bounded = share > lineSubtotals[i] ? lineSubtotals[i] : share;
    allocated[i] = bounded;
    assigned += bounded;
  }

  const lastIdx = lineSubtotals.length - 1;
  const remainder = cappedTotal - assigned;
  allocated[lastIdx] =
    remainder > lineSubtotals[lastIdx]
      ? lineSubtotals[lastIdx]
      : remainder < 0n
        ? 0n
        : remainder;

  return allocated;
}

/** Strip HTML tags from user-supplied notes (security_spec.md §1.7). */
export function sanitizePlainText(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const stripped = raw.replace(/<[^>]*>/g, '').trim();
  return stripped.length > 0 ? stripped : null;
}

/** Deterministic SHA-256 hash of normalized checkout payload for Idempotency-Key verification. */
export function hashIdempotencyPayload(payload: unknown): string {
  const canonical = canonicalJson(payload);
  return createHash('sha256').update(canonical).digest('hex');
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalJson(v)).join(',')}]`;
  }
  const keys = Object.keys(value as Record<string, unknown>).sort();
  return `{${keys
    .map(
      (k) =>
        `${JSON.stringify(k)}:${canonicalJson((value as Record<string, unknown>)[k])}`,
    )
    .join(',')}}`;
}

export interface ShippingAddressSnapshot {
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
  address_mode: string;
}

export interface CouponSnapshot {
  coupon_id: string;
  code: string;
  discount_type: string;
  discount_value: number;
  max_discount_amount: number | null;
  applied_discount_amount: number;
}

export interface OrderItemResponse {
  id: string;
  product_id: string;
  variant_id: string;
  product_name_snapshot: string;
  variant_label_snapshot: string;
  sku_snapshot: string;
  image_url_snapshot: string;
  original_price_snapshot: number | null;
  unit_price_snapshot: number;
  weight_grams_snapshot: number;
  quantity: number;
  line_subtotal: number;
  allocated_discount: number;
  line_total: number;
}

export interface OrderStatusHistoryResponse {
  id: string;
  axis: string;
  from_status: string | null;
  to_status: string;
  actor_type: string;
  actor_id: string | null;
  reason: string | null;
  created_at: string;
}

export interface OrderReturnSummaryResponse {
  id: string;
  return_code: string;
  status: ReturnStatus;
  reason_code: string;
  calculated_refund_amount: number;
  created_at: string;
}

export interface OrderResponse {
  id: string;
  order_code: string;
  user_id: string;
  warehouse_id: string;
  order_status: OrderStatus;
  payment_status: PaymentStatus;
  shipment_status: ShipmentStatus;
  return_status: ReturnStatus;
  payment_method: string;
  subtotal_amount: number;
  product_discount_amount: number;
  shipping_fee: number;
  shipping_discount_amount: number;
  shipping_fee_source: string;
  grand_total: number;
  shipping_address_snapshot: ShippingAddressSnapshot;
  coupon_snapshots: CouponSnapshot[];
  customer_note: string | null;
  cancel_reason: string | null;
  payment_expires_at: string | null;
  confirmed_at: string | null;
  delivered_at: string | null;
  completed_at: string | null;
  cancelled_at: string | null;
  created_at: string;
  updated_at: string;
  items: OrderItemResponse[];
  status_history?: OrderStatusHistoryResponse[];
  return_request?: OrderReturnSummaryResponse | null;
}
