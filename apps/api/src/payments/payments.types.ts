import { createHmac, timingSafeEqual } from 'node:crypto';
import type {
  OrderStatus,
  PaymentStatus,
  RefundStatus,
  ReturnStatus,
  ShipmentStatus,
} from '@prisma/client';
import { redactObject } from '../common/log-redaction';

export const MAX_PAYMENT_ATTEMPTS = 3;
export const MIN_RETRY_REMAINING_MS = 60_000;
export const RETRY_COOLDOWN_MS = 30_000;
export const ACTIVE_QUERY_MIN_AGE_MS = 3 * 60 * 1000;
export const MIN_PAYMENT_AMOUNT_VND = 1_000n;

export const PAYMENT_SUCCEEDED_JOB_TYPE = 'payment.succeeded';
export const PAYMENT_RECONCILE_JOB_TYPE = 'payment.reconcile';

export type PaymentSource =
  | 'WEBHOOK'
  | 'ACTIVE_QUERY'
  | 'ADMIN_MANUAL'
  | 'SCHEDULER_EXPIRE'
  | 'MANUAL_RECONCILE'
  | 'WEBHOOK_SIMULATION';

export type ReconciliationStatus = 'UNRECONCILED' | 'MATCHED' | 'DISCREPANCY';

export function isProductionEnvironment(): boolean {
  const appEnv = (process.env.APP_ENV ?? '').trim().toLowerCase();
  const nodeEnv = (process.env.NODE_ENV ?? '').trim().toLowerCase();
  return appEnv === 'production' || nodeEnv === 'production';
}

export function isWebhookSimulationEnabled(): boolean {
  return (
    !isProductionEnvironment() &&
    (process.env.ENABLE_WEBHOOK_SIMULATION ?? '').trim().toLowerCase() === 'true'
  );
}

/**
 * Boot-time security assertion (security_spec.md §5.3 & §8):
 * 1. Refuses to start if ENABLE_WEBHOOK_SIMULATION=true in production.
 * 2. Refuses to start if ZaloPay live/sandbox mode is selected (or in production)
 *    without ZALOPAY_APP_ID, ZALOPAY_KEY1, and ZALOPAY_KEY2.
 */
export function assertPaymentSecurityConfig(): void {
  const isProd = isProductionEnvironment();
  const simEnabled =
    (process.env.ENABLE_WEBHOOK_SIMULATION ?? '').trim().toLowerCase() === 'true';

  if (isProd && simEnabled) {
    throw new Error(
      'SECURITY BOOT GUARD: ENABLE_WEBHOOK_SIMULATION must NEVER be enabled in production.',
    );
  }

  if (simEnabled && !process.env.WEBHOOK_SIMULATION_SECRET?.trim()) {
    throw new Error(
      'SECURITY BOOT GUARD: WEBHOOK_SIMULATION_SECRET is required when ENABLE_WEBHOOK_SIMULATION=true.',
    );
  }

  const provider = (process.env.PAYMENT_PROVIDER ?? '').trim().toLowerCase();
  if (isProd && provider === 'mock') {
    throw new Error(
      'SECURITY BOOT GUARD: PAYMENT_PROVIDER=mock is strictly forbidden in production.',
    );
  }

  const requiresRealZaloPay = provider === 'zalopay' || isProd;

  if (requiresRealZaloPay) {
    const appId = process.env.ZALOPAY_APP_ID?.trim();
    const key1 = process.env.ZALOPAY_KEY1?.trim();
    const key2 = process.env.ZALOPAY_KEY2?.trim();
    if (!appId || !key1 || !key2) {
      throw new Error(
        'SECURITY BOOT GUARD: ZALOPAY_APP_ID, ZALOPAY_KEY1, and ZALOPAY_KEY2 are required when PAYMENT_PROVIDER=zalopay or in production.',
      );
    }
  }

  if (isProd) {
    const endpoint = process.env.ZALOPAY_ENDPOINT?.trim();
    if (endpoint) {
      let parsedEndpoint: URL;
      try {
        parsedEndpoint = new URL(endpoint);
      } catch {
        throw new Error(
          'SECURITY BOOT GUARD: ZALOPAY_ENDPOINT must be a valid URL in production.',
        );
      }
      if (
        parsedEndpoint.protocol !== 'https:' ||
        /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])$/i.test(parsedEndpoint.hostname)
      ) {
        throw new Error(
          'SECURITY BOOT GUARD: ZALOPAY_ENDPOINT must be a public https:// URL (not localhost) in production.',
        );
      }
    }

    const callbackUrl = process.env.ZALOPAY_CALLBACK_URL?.trim();
    const returnUrl = process.env.ZALOPAY_RETURN_URL?.trim();
    for (const [name, raw] of [
      ['ZALOPAY_CALLBACK_URL', callbackUrl],
      ['ZALOPAY_RETURN_URL', returnUrl],
    ] as const) {
      if (!raw) {
        throw new Error(
          `SECURITY BOOT GUARD: ${name} is required in production.`,
        );
      }
      let parsed: URL;
      try {
        parsed = new URL(raw);
      } catch {
        throw new Error(
          `SECURITY BOOT GUARD: ${name} must be a valid URL in production.`,
        );
      }
      if (
        parsed.protocol !== 'https:' ||
        /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])$/i.test(parsed.hostname)
      ) {
        throw new Error(
          `SECURITY BOOT GUARD: ${name} must be a public https:// URL (not localhost) in production.`,
        );
      }
    }
  }
}

export function computeHmacSha256Hex(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload, 'utf8').digest('hex');
}

export function timingSafeHexEqual(expectedHex: string, actualHex: string): boolean {
  if (!expectedHex || !actualHex) return false;
  const normalizedExpected = expectedHex.trim().toLowerCase();
  const normalizedActual = actualHex.trim().toLowerCase();
  if (
    normalizedExpected.length !== normalizedActual.length ||
    !/^[0-9a-f]+$/.test(normalizedExpected) ||
    !/^[0-9a-f]+$/.test(normalizedActual)
  ) {
    return false;
  }
  const bufA = Buffer.from(normalizedExpected, 'hex');
  const bufB = Buffer.from(normalizedActual, 'hex');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * ZaloPay `app_trans_id` format: `YYMMDD_<orderSuffix>_<attemptNo>` (<= 40 chars, unique).
 */
export function generateAppTransId(
  orderCode: string,
  attemptNo: number,
  now: Date = new Date(),
): string {
  const vnTime = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  const yy = String(vnTime.getUTCFullYear()).slice(-2);
  const mm = String(vnTime.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(vnTime.getUTCDate()).padStart(2, '0');
  const cleanCode = orderCode.replace(/[^A-Za-z0-9]/g, '').slice(-22);
  return `${yy}${mm}${dd}_${cleanCode}_${attemptNo}`.slice(0, 40);
}

export function generateMerchantRefundId(now: Date = new Date()): string {
  const vnTime = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  const yy = String(vnTime.getUTCFullYear()).slice(-2);
  const mm = String(vnTime.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(vnTime.getUTCDate()).padStart(2, '0');
  const appId = (process.env.ZALOPAY_APP_ID ?? '2554').trim();
  const suffix = String(Math.floor(100000 + Math.random() * 900000));
  return `${yy}${mm}${dd}_${appId}_${suffix}`;
}

/** Recursively redacts secrets, MAC keys, tokens, PII, and card fields before DB/log storage. */
export function redactSensitivePayload(value: unknown, depth = 0): unknown {
  return redactObject(value, depth);
}

export function sanitizeWebhookHeaders(
  headers: Record<string, string | string[] | undefined>,
): Record<string, string> {
  const safe: Record<string, string> = {};
  const allowlist = ['content-type', 'user-agent', 'x-request-id', 'x-forwarded-for'];
  for (const key of allowlist) {
    const raw = headers[key];
    if (typeof raw === 'string' && raw.length > 0) {
      safe[key] = raw.slice(0, 255);
    } else if (Array.isArray(raw) && raw.length > 0) {
      safe[key] = raw.join(', ').slice(0, 255);
    }
  }
  return safe;
}

export interface PaymentAttemptResponse {
  id: string;
  attempt_no: number;
  gateway: string;
  app_trans_id: string;
  gateway_transaction_id: string | null;
  amount: number;
  status: string;
  payment_url: string | null;
  source: string | null;
  completed_at: string | null;
  created_at: string;
}

export interface PaymentIntentResponse {
  payment_id: string;
  order_id: string;
  order_code: string;
  method: string;
  payment_status: PaymentStatus;
  order_status: OrderStatus;
  amount: number;
  currency: string;
  attempt_no: number;
  app_trans_id: string;
  payment_url: string | null;
  qr_code: string | null;
  expires_at: string | null;
  remaining_seconds: number;
}

export interface PaymentStatusResponse {
  payment_id: string;
  order_id: string;
  order_code: string;
  method: string;
  order_status: OrderStatus;
  payment_status: PaymentStatus;
  shipment_status: ShipmentStatus;
  return_status: ReturnStatus;
  amount: number;
  total_refunded_amount: number;
  currency: string;
  late_payment_flag: boolean;
  overpayment_flag: boolean;
  expires_at: string | null;
  remaining_seconds: number;
  paid_at: string | null;
  attempt_count: number;
  max_attempts: number;
  can_retry: boolean;
  retry_disabled_reason: string | null;
  latest_attempt: PaymentAttemptResponse | null;
}

export interface AdminPaymentResponse {
  id: string;
  order_id: string;
  order_code: string;
  order_status: OrderStatus;
  method: string;
  status: PaymentStatus;
  amount: number;
  total_refunded_amount: number;
  currency: string;
  cod_collected: boolean;
  late_payment_flag: boolean;
  overpayment_flag: boolean;
  reconciliation_status: string;
  reconciliation_note: string | null;
  reconciled_by: string | null;
  reconciled_at: string | null;
  expires_at: string | null;
  paid_at: string | null;
  created_at: string;
  updated_at: string;
  transactions: PaymentAttemptResponse[];
}

export interface RefundResponse {
  id: string;
  payment_id: string;
  return_request_id: string | null;
  channel: string;
  amount: number;
  status: RefundStatus;
  reason: string;
  gateway_refund_id: string | null;
  bank_transfer_ref: string | null;
  refund_proof_url: string | null;
  processed_by: string | null;
  refunded_at: string | null;
  created_at: string;
}
