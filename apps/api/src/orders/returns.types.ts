import { randomBytes } from 'node:crypto';
import type { ReturnStatus } from '@prisma/client';

export const RETURN_WINDOW_DAYS = 7;
export const RETURN_WINDOW_MS = RETURN_WINDOW_DAYS * 24 * 60 * 60 * 1000;
export const RETURN_SHIP_BACK_DAYS = 7;
export const RETURN_SHIP_BACK_MS = RETURN_SHIP_BACK_DAYS * 24 * 60 * 60 * 1000;

export const RETURN_REASON_CODES = [
  'WRONG_SIZE_COLOR',
  'DEFECTIVE_PRODUCT',
  'NOT_AS_DESCRIBED',
  'CHANGE_OF_MIND',
  'WRONG_SIZE',
  'DEFECTIVE',
  'WRONG_ITEM',
  'OTHER',
] as const;

export type ReturnReasonCode = (typeof RETURN_REASON_CODES)[number];

const CROCKFORD_BASE32 = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';

/**
 * Generates an opaque return code `RET-YYYYMMDD-XXXXXX` using Asia/Ho_Chi_Minh date.
 */
export function generateReturnCode(now: Date = new Date()): string {
  const vnTime = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  const yyyy = vnTime.getUTCFullYear();
  const mm = String(vnTime.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(vnTime.getUTCDate()).padStart(2, '0');

  const bytes = randomBytes(6);
  let suffix = '';
  for (let i = 0; i < 6; i += 1) {
    suffix += CROCKFORD_BASE32[bytes[i] % CROCKFORD_BASE32.length];
  }
  return `RET-${yyyy}${mm}${dd}-${suffix}`;
}

/**
 * Pure BigInt pro-rata refund calculation for a single order_item (BR-ORD-12, EC-ORD-07).
 * Uses `lineTotal = lineSubtotal - allocatedDiscount` so refunded amount:
 * - Always respects `allocated_discount` pro-rata per unit
 * - Never exceeds `lineTotal` (zero floating-point drift, floor division on partial returns)
 * - Equals exact `lineTotal` when returning the full `orderedQty`
 */
export function calculateReturnLineRefundAmount(params: {
  lineTotal: bigint;
  orderedQty: number;
  returnQty: number;
}): bigint {
  if (params.orderedQty <= 0 || params.returnQty <= 0) {
    return 0n;
  }
  const boundedQty =
    params.returnQty > params.orderedQty ? params.orderedQty : params.returnQty;
  if (params.lineTotal <= 0n) {
    return 0n;
  }
  if (boundedQty === params.orderedQty) {
    return params.lineTotal;
  }
  const proRata =
    (params.lineTotal * BigInt(boundedQty)) / BigInt(params.orderedQty);
  return proRata > params.lineTotal ? params.lineTotal : proRata;
}

/**
 * Checks whether `now` is within the 7-day return window from `deliveredAt` (inclusive).
 */
export function isWithinReturnWindow(
  deliveredAt: Date | null | undefined,
  now: Date = new Date(),
  windowMs: number = RETURN_WINDOW_MS,
): boolean {
  if (!deliveredAt) return false;
  const elapsed = now.getTime() - deliveredAt.getTime();
  return elapsed >= 0 && elapsed <= windowMs;
}

export interface RefundBankInfo {
  bank_name: string;
  account_number: string;
  account_holder: string;
}

export interface ReturnEvidenceMediaInput {
  public_id?: string;
  object_key?: string;
  secure_url?: string;
  url?: string;
  mime_type?: string;
  file_size_bytes?: number;
}

export interface ReturnRequestItemResponse {
  id: string;
  order_item_id: string;
  product_name_snapshot?: string;
  variant_label_snapshot?: string;
  sku_snapshot?: string;
  image_url_snapshot?: string;
  ordered_qty?: number;
  return_qty: number;
  refund_amount: number;
  inspection_result: string | null;
  restocked_qty: number;
  damaged_qty: number;
  inspection_note: string | null;
}

export interface ReturnRequestResponse {
  id: string;
  return_code: string;
  order_id: string;
  order_code?: string;
  user_id: string;
  status: ReturnStatus;
  reason_code: string;
  description: string;
  evidence_urls: string[];
  refund_bank_info: RefundBankInfo | null;
  calculated_refund_amount: number;
  carrier_name: string | null;
  tracking_code: string | null;
  rejection_reason: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  return_ship_deadline: string | null;
  received_by: string | null;
  received_at: string | null;
  created_at: string;
  updated_at: string;
  items: ReturnRequestItemResponse[];
}
