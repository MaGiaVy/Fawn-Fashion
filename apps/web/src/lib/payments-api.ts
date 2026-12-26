import {
  AuthApiError,
  getAccessToken,
  refreshSessionRequest,
  type ApiErrorPayload,
} from './auth-api';
import type {
  OrderStatus,
  PaymentStatus,
  ReturnStatus,
  ShipmentStatus,
} from './orders-api';

export interface PaymentAttemptData {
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

export interface PaymentIntentData {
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

export interface PaymentStatusData {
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
  latest_attempt: PaymentAttemptData | null;
}

async function parsePaymentResponse<T>(res: Response): Promise<T> {
  const body = (await res.json().catch(() => null)) as {
    success?: boolean;
    data?: T;
    error?: ApiErrorPayload;
  } | null;

  if (!res.ok || !body?.success) {
    throw new AuthApiError(
      res.status,
      body?.error?.code ?? 'INTERNAL_SERVER_ERROR',
      body?.error?.message ?? 'Không thể xử lý yêu cầu thanh toán.',
      body?.error?.details,
    );
  }
  return body.data as T;
}

async function authenticatedPaymentFetch<T>(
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
    const refreshed = await refreshSessionRequest();
    res = await send(refreshed.access_token);
  }
  return parsePaymentResponse<T>(res);
}

export async function initPaymentRequest(
  payload: {
    order_code: string;
    payment_method: 'ZALOPAY' | 'COD';
    return_url?: string;
  },
  idempotencyKey: string,
): Promise<PaymentIntentData> {
  return authenticatedPaymentFetch<PaymentIntentData>('/api/v1/payments/init', {
    method: 'POST',
    headers: {
      'Idempotency-Key': idempotencyKey,
    },
    body: JSON.stringify(payload),
  });
}

export async function fetchPaymentStatusRequest(
  orderCode: string,
  sync = false,
): Promise<PaymentStatusData> {
  const suffix = sync ? '?sync=true' : '';
  return authenticatedPaymentFetch<PaymentStatusData>(
    `/api/v1/orders/${encodeURIComponent(orderCode)}/payment-status${suffix}`,
    { method: 'GET' },
  );
}

export async function retryPaymentRequest(
  orderCode: string,
  idempotencyKey: string,
  returnUrl?: string,
): Promise<PaymentIntentData> {
  return authenticatedPaymentFetch<PaymentIntentData>(
    `/api/v1/orders/${encodeURIComponent(orderCode)}/payments/retry`,
    {
      method: 'POST',
      headers: {
        'Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify(returnUrl ? { return_url: returnUrl } : {}),
    },
  );
}
