import {
  AuthApiError,
  getAccessToken,
  refreshSessionRequest,
  type ApiErrorPayload,
} from './auth-api';

export type OrderStatus =
  | 'PENDING_PAYMENT'
  | 'PENDING_CONFIRMATION'
  | 'CONFIRMED'
  | 'PACKING'
  | 'DELIVERED'
  | 'COMPLETED'
  | 'CANCELLED';

export type PaymentStatus =
  | 'UNPAID'
  | 'PENDING'
  | 'PAID'
  | 'FAILED'
  | 'EXPIRED'
  | 'REFUND_PENDING'
  | 'PARTIALLY_REFUNDED'
  | 'REFUNDED';

export type ShipmentStatus =
  | 'NOT_CREATED'
  | 'READY_TO_PICK'
  | 'PICKING'
  | 'PICKED_UP'
  | 'IN_TRANSIT'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'DELIVERY_FAILED'
  | 'RETURNING'
  | 'RETURNED'
  | 'CANCELLED';

export type ReturnStatus =
  | 'NONE'
  | 'REQUESTED'
  | 'APPROVED'
  | 'REJECTED'
  | 'RETURN_SHIPPING'
  | 'ITEM_RECEIVED'
  | 'REFUND_PENDING'
  | 'REFUNDED'
  | 'CANCELLED_BY_CUSTOMER';

export interface OrderItemData {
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

export interface OrderAddressSnapshot {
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

export interface OrderCouponSnapshot {
  coupon_id: string;
  code: string;
  discount_type: string;
  applied_discount_amount: number;
}

export interface OrderData {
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
  shipping_address_snapshot: OrderAddressSnapshot;
  coupon_snapshots: OrderCouponSnapshot[];
  customer_note: string | null;
  cancel_reason: string | null;
  payment_expires_at: string | null;
  created_at: string;
  updated_at: string;
  items: OrderItemData[];
}

export interface CreateOrderPayload {
  address_id: string;
  payment_method: 'COD' | 'ZALOPAY';
  items?: Array<{ sku_id: string; quantity: number }>;
  coupon_codes?: string[];
  expected_total?: number;
  customer_note?: string;
}

export const ORDER_COD_MAX_AMOUNT = 5_000_000;
export const CHECKOUT_FREESHIP_THRESHOLD = 3_000_000;

export function estimateFallbackShippingFee(
  subtotal: number,
  provinceId?: number | null,
): number {
  if (subtotal >= CHECKOUT_FREESHIP_THRESHOLD) return 0;
  if (provinceId === 202 || provinceId === 201) return 30_000;
  return 35_000;
}

export function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

async function parseOrderResponse<T>(res: Response): Promise<T> {
  const body = (await res.json().catch(() => null)) as {
    success?: boolean;
    data?: T;
    error?: ApiErrorPayload;
  } | null;

  if (!res.ok || !body?.success) {
    throw new AuthApiError(
      res.status,
      body?.error?.code ?? 'INTERNAL_SERVER_ERROR',
      body?.error?.message ?? 'Không thể xử lý yêu cầu đặt hàng.',
      body?.error?.details,
    );
  }
  return body.data as T;
}

async function authenticatedOrderFetch<T>(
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
  return parseOrderResponse<T>(res);
}

export async function createOrderRequest(
  payload: CreateOrderPayload,
  idempotencyKey: string,
): Promise<OrderData> {
  return authenticatedOrderFetch<OrderData>('/api/v1/orders', {
    method: 'POST',
    headers: {
      'Idempotency-Key': idempotencyKey,
    },
    body: JSON.stringify(payload),
  });
}

export async function fetchMyOrdersRequest(page = 1, limit = 10): Promise<OrderData[]> {
  return authenticatedOrderFetch<OrderData[]>(
    `/api/v1/orders?page=${page}&limit=${limit}`,
    { method: 'GET' },
  );
}

export async function fetchOrderDetailRequest(orderCode: string): Promise<OrderData> {
  return authenticatedOrderFetch<OrderData>(
    `/api/v1/orders/${encodeURIComponent(orderCode)}`,
    { method: 'GET' },
  );
}
