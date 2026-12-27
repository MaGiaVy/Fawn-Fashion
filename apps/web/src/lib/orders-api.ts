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

export interface OrderStatusHistoryItem {
  id: string;
  axis: string;
  from_status: string | null;
  to_status: string;
  actor_type: string;
  actor_id: string | null;
  reason: string | null;
  created_at: string;
}

export interface OrderReturnSummary {
  id: string;
  return_code: string;
  status: ReturnStatus;
  reason_code: string;
  calculated_refund_amount: number;
  created_at: string;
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
  confirmed_at?: string | null;
  delivered_at?: string | null;
  completed_at?: string | null;
  cancelled_at?: string | null;
  created_at: string;
  updated_at: string;
  items: OrderItemData[];
  status_history?: OrderStatusHistoryItem[];
  return_request?: OrderReturnSummary | null;
}

export type ReturnReasonCode =
  | 'WRONG_SIZE_COLOR'
  | 'DEFECTIVE_PRODUCT'
  | 'NOT_AS_DESCRIBED'
  | 'CHANGE_OF_MIND';

export interface RefundBankInfo {
  bank_name: string;
  account_number: string;
  account_holder: string;
}

export interface ReturnEvidenceMediaPayload {
  public_id: string;
  object_key: string;
  secure_url: string;
  mime_type: string;
  file_size_bytes: number;
}

export interface CreateReturnRequestPayload {
  items: Array<{ order_item_id: string; quantity: number }>;
  reason_code: ReturnReasonCode;
  description: string;
  evidence_media: ReturnEvidenceMediaPayload[];
  bank_info?: RefundBankInfo;
}

export interface ReturnRequestItemData {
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

export interface ReturnRequestData {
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
  items: ReturnRequestItemData[];
}

export interface OrdersPaginationMeta {
  page: number;
  limit: number;
  total_items: number;
  total_pages: number;
  has_next: boolean;
  has_prev: boolean;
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

export async function fetchMyOrdersRequest(
  page = 1,
  limit = 10,
  filters?: { status?: OrderStatus; q?: string },
): Promise<OrderData[]> {
  const params = new URLSearchParams({
    page: String(page),
    limit: String(limit),
  });
  if (filters?.status) params.set('status', filters.status);
  if (filters?.q?.trim()) params.set('q', filters.q.trim());
  return authenticatedOrderFetch<OrderData[]>(
    `/api/v1/orders?${params.toString()}`,
    { method: 'GET' },
  );
}

export async function fetchOrderDetailRequest(orderCode: string): Promise<OrderData> {
  return authenticatedOrderFetch<OrderData>(
    `/api/v1/orders/${encodeURIComponent(orderCode)}`,
    { method: 'GET' },
  );
}

export async function cancelOrderRequest(
  orderCode: string,
  reason: string,
): Promise<OrderData> {
  return authenticatedOrderFetch<OrderData>(
    `/api/v1/orders/${encodeURIComponent(orderCode)}/cancel`,
    {
      method: 'POST',
      body: JSON.stringify({ reason }),
    },
  );
}

export async function confirmOrderReceivedRequest(
  orderCode: string,
): Promise<OrderData> {
  return authenticatedOrderFetch<OrderData>(
    `/api/v1/orders/${encodeURIComponent(orderCode)}/confirm-received`,
    { method: 'POST' },
  );
}

export async function createReturnRequest(
  orderCode: string,
  payload: CreateReturnRequestPayload,
): Promise<ReturnRequestData> {
  return authenticatedOrderFetch<ReturnRequestData>(
    `/api/v1/orders/${encodeURIComponent(orderCode)}/returns`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
}

export async function fetchMyReturnsRequest(
  page = 1,
  limit = 20,
): Promise<ReturnRequestData[]> {
  return authenticatedOrderFetch<ReturnRequestData[]>(
    `/api/v1/returns?page=${page}&limit=${limit}`,
    { method: 'GET' },
  );
}

export async function fetchReturnDetailRequest(
  returnId: string,
): Promise<ReturnRequestData> {
  return authenticatedOrderFetch<ReturnRequestData>(
    `/api/v1/returns/${encodeURIComponent(returnId)}`,
    { method: 'GET' },
  );
}

export async function updateReturnTrackingRequest(
  returnId: string,
  payload: { carrier_name: string; tracking_code: string },
): Promise<ReturnRequestData> {
  return authenticatedOrderFetch<ReturnRequestData>(
    `/api/v1/returns/${encodeURIComponent(returnId)}/tracking`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    },
  );
}

export async function cancelReturnRequest(
  returnId: string,
): Promise<ReturnRequestData> {
  return authenticatedOrderFetch<ReturnRequestData>(
    `/api/v1/returns/${encodeURIComponent(returnId)}/cancel`,
    { method: 'POST' },
  );
}

interface SignedReturnUploadParams {
  provider: 'cloudinary' | 'mock';
  upload_url: string;
  cloud_name: string;
  api_key: string;
  timestamp: number;
  signature: string;
  folder: string;
  public_id: string;
  allowed_formats: string[];
  max_file_size_bytes: number;
}

export async function uploadReturnEvidenceFile(
  file: File,
): Promise<ReturnEvidenceMediaPayload> {
  const signed = await authenticatedOrderFetch<SignedReturnUploadParams>(
    '/api/v1/uploads/signature',
    {
      method: 'POST',
      body: JSON.stringify({
        folder: 'returns',
        mime_type: file.type,
        file_size_bytes: file.size,
      }),
    },
  );

  if (signed.provider === 'mock') {
    const mockUrl = `https://res.cloudinary.com/${signed.cloud_name}/image/upload/${signed.public_id}`;
    return {
      public_id: signed.public_id,
      object_key: signed.public_id,
      secure_url: mockUrl,
      mime_type: file.type,
      file_size_bytes: file.size,
    };
  }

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
      uploaded?.error?.message ?? 'Không thể tải ảnh minh chứng lên Cloudinary.',
    );
  }

  return {
    public_id: uploaded.public_id,
    object_key: uploaded.public_id,
    secure_url: uploaded.secure_url,
    mime_type: file.type,
    file_size_bytes: file.size,
  };
}

/**
 * Pure integer pro-rata refund estimator matching backend `calculateReturnLineRefundAmount`.
 */
export function estimateProRataLineRefund(
  lineTotal: number,
  orderedQty: number,
  returnQty: number,
): number {
  if (orderedQty <= 0 || returnQty <= 0 || lineTotal <= 0) return 0;
  const bounded = Math.min(returnQty, orderedQty);
  if (bounded === orderedQty) return lineTotal;
  return Math.floor((lineTotal * bounded) / orderedQty);
}

export const ORDER_STATUS_LABELS_VI: Record<OrderStatus, string> = {
  PENDING_PAYMENT: 'Chờ thanh toán',
  PENDING_CONFIRMATION: 'Chờ xác nhận',
  CONFIRMED: 'Đã xác nhận',
  PACKING: 'Đang đóng gói',
  DELIVERED: 'Đã giao hàng',
  COMPLETED: 'Hoàn tất',
  CANCELLED: 'Đã hủy',
};

export const PAYMENT_STATUS_LABELS_VI: Record<PaymentStatus, string> = {
  UNPAID: 'Chưa thanh toán',
  PENDING: 'Đang chờ thanh toán',
  PAID: 'Đã thanh toán',
  FAILED: 'Thanh toán thất bại',
  EXPIRED: 'Hết hạn thanh toán',
  REFUND_PENDING: 'Chờ hoàn tiền',
  PARTIALLY_REFUNDED: 'Hoàn tiền một phần',
  REFUNDED: 'Đã hoàn tiền',
};

export const SHIPMENT_STATUS_LABELS_VI: Record<ShipmentStatus, string> = {
  NOT_CREATED: 'Chưa tạo vận đơn',
  READY_TO_PICK: 'Chờ bàn giao GHN',
  PICKING: 'Bưu tá đang lấy hàng',
  PICKED_UP: 'Đã bàn giao GHN',
  IN_TRANSIT: 'Đang trung chuyển',
  OUT_FOR_DELIVERY: 'Đang giao hàng',
  DELIVERED: 'Giao thành công',
  DELIVERY_FAILED: 'Giao thất bại',
  RETURNING: 'Đang chuyển hoàn',
  RETURNED: 'Đã hoàn về kho',
  CANCELLED: 'Đã hủy vận đơn',
};

export const RETURN_STATUS_LABELS_VI: Record<ReturnStatus, string> = {
  NONE: 'Không có',
  REQUESTED: 'Đã gửi yêu cầu trả',
  APPROVED: 'Đã duyệt trả hàng',
  REJECTED: 'Từ chối trả hàng',
  RETURN_SHIPPING: 'Đang gửi hàng hoàn',
  ITEM_RECEIVED: 'Kho đã nhận hàng hoàn',
  REFUND_PENDING: 'Chờ hoàn tiền trả hàng',
  REFUNDED: 'Đã hoàn tiền trả hàng',
  CANCELLED_BY_CUSTOMER: 'Khách đã hủy yêu cầu',
};

export function canCustomerSelfCancel(order: Pick<OrderData, 'order_status' | 'shipment_status'>): boolean {
  return (
    (order.order_status === 'PENDING_PAYMENT' ||
      order.order_status === 'PENDING_CONFIRMATION' ||
      order.order_status === 'CONFIRMED') &&
    order.shipment_status === 'NOT_CREATED'
  );
}

export function getReturnWindowRemainingMs(
  deliveredAt: string | null | undefined,
  nowMs: number = Date.now(),
): number {
  if (!deliveredAt) return -1;
  const deliveredMs = new Date(deliveredAt).getTime();
  if (Number.isNaN(deliveredMs)) return -1;
  return deliveredMs + 7 * 24 * 60 * 60 * 1000 - nowMs;
}
