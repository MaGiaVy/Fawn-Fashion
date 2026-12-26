import {
  AuthApiError,
  getAccessToken,
  refreshSessionRequest,
  type ApiErrorPayload,
} from './auth-api';
import type { OrderStatus, PaymentStatus, ShipmentStatus } from './orders-api';

export interface ShippingFeeQuoteData {
  carrier: string;
  service_name: string;
  total_weight_gram: number;
  shipping_fee: number;
  fee_source: 'GHN_LIVE' | 'GHN_MOCK' | 'FALLBACK';
  expected_delivery_date: string;
  address_mode: string;
  fallback_reason?: string | null;
}

export interface ShipmentTrackingEventData {
  id: string;
  carrier_status: string;
  mapped_status: string;
  description: string | null;
  location: string | null;
  occurred_at: string;
  created_at: string;
}

export interface ShipmentSummaryData {
  id: string;
  order_id: string;
  carrier: string;
  tracking_code: string;
  status: ShipmentStatus;
  weight_grams: number;
  cod_amount: number;
  actual_carrier_fee: number;
  required_note: string;
  delivery_attempt_count: number;
  carrier_incident_flag: boolean;
  expected_delivery_at: string | null;
  picked_up_at: string | null;
  delivered_at: string | null;
  last_synced_at: string;
}

export interface OrderTrackingData {
  order_id: string;
  order_code: string;
  order_status: OrderStatus;
  payment_status: PaymentStatus;
  shipment_status: ShipmentStatus;
  shipment: ShipmentSummaryData | null;
  events: ShipmentTrackingEventData[];
}

async function parseShippingResponse<T>(res: Response): Promise<T> {
  const body = (await res.json().catch(() => null)) as {
    success?: boolean;
    data?: T;
    error?: ApiErrorPayload;
  } | null;

  if (!res.ok || !body?.success) {
    throw new AuthApiError(
      res.status,
      body?.error?.code ?? 'INTERNAL_SERVER_ERROR',
      body?.error?.message ?? 'Không thể tải thông tin vận chuyển.',
      body?.error?.details,
    );
  }
  return body.data as T;
}

async function authenticatedShippingFetch<T>(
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
  return parseShippingResponse<T>(res);
}

export async function calculateShippingFeeRequest(payload: {
  address_id?: string;
  province_id?: number;
  district_id?: number;
  ward_code?: string;
  items: Array<{ sku_id: string; quantity: number }>;
}): Promise<ShippingFeeQuoteData> {
  return authenticatedShippingFetch<ShippingFeeQuoteData>(
    '/api/v1/shipping/fee',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
}

export async function fetchOrderTrackingRequest(
  orderCode: string,
): Promise<OrderTrackingData> {
  return authenticatedShippingFetch<OrderTrackingData>(
    `/api/v1/orders/${encodeURIComponent(orderCode)}/tracking`,
    { method: 'GET' },
  );
}
