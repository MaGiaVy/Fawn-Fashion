import {
  adminFetchRaw,
  adminPaginatedRequest,
  adminRequest,
  type PaginatedResult,
} from './admin-api';
import { AuthApiError } from './auth-api';

// ---------- DASHBOARD & REPORTS ----------

export type DashboardRange = '7d' | '30d' | '90d' | '12m';

export interface DashboardSummaryData {
  period: {
    range: DashboardRange;
    from: string;
    to: string;
    timezone: string;
    granularity: 'day' | 'month';
  };
  sales: {
    gross_revenue: number;
    net_revenue: number;
    total_refunded: number;
    product_discount_total: number;
    shipping_fee_total: number;
    avg_order_value: number;
    paid_orders_count: number;
    daily_series: Array<{ bucket: string; revenue: number; orders: number }>;
    payment_methods: Array<{ method: string; orders: number; amount: number }>;
  } | null;
  orders: {
    total: number;
    pending_payment: number;
    pending_confirmation: number;
    confirmed: number;
    packing: number;
    delivered: number;
    completed: number;
    cancelled: number;
    pending_returns: number;
    payment_status_breakdown: Array<{ status: string; count: number }>;
    daily_series: Array<{ bucket: string; orders: number }>;
  } | null;
  top_products: Array<{
    variant_id: string;
    sku: string;
    product_id: string;
    product_name: string;
    variant_label: string;
    units_sold: number;
    revenue: number;
  }>;
  inventory: {
    total_skus: number;
    total_on_hand: number;
    total_reserved: number;
    total_available: number;
    low_stock_sku_count: number;
    out_of_stock_sku_count: number;
    low_stock_alerts: Array<{
      inventory_item_id: string;
      sku_id: string;
      sku: string;
      product_name: string;
      variant_label: string;
      on_hand_qty: number;
      reserved_qty: number;
      available_qty: number;
      low_stock_threshold: number;
      stock_status: 'LOW_STOCK' | 'OUT_OF_STOCK';
    }>;
  } | null;
}

export async function fetchAdminDashboardSummary(
  range: DashboardRange = '30d',
): Promise<DashboardSummaryData> {
  return adminRequest<DashboardSummaryData>(
    `/api/v1/admin/dashboard/summary?range=${encodeURIComponent(range)}`,
  );
}

export async function exportAdminRevenueCsv(
  range: DashboardRange = '30d',
): Promise<string> {
  const res = await adminFetchRaw(
    `/api/v1/admin/reports/revenue?range=${encodeURIComponent(range)}&export=csv`,
    { method: 'GET' },
  );
  if (!res.ok) {
    throw new AuthApiError(
      res.status,
      'EXPORT_FAILED',
      'Không thể xuất báo cáo doanh thu CSV.',
    );
  }
  return res.text();
}

// ---------- INVENTORY ----------

export interface AdminInventoryItem {
  id: string;
  warehouse_id: string;
  sku_id: string;
  sku: string;
  variant_label: string;
  is_active: boolean;
  product: {
    id: string;
    name: string;
    slug: string;
    styleCode?: string;
    style_code?: string;
  };
  on_hand_qty: number;
  reserved_qty: number;
  available_qty: number;
  sold_qty: number;
  low_stock_threshold: number;
  stock_status: 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK';
  version: number;
  updated_at: string;
}

export interface AdminInventoryTransaction {
  id: string;
  warehouse_id: string;
  sku_id: string;
  sku: string;
  variant_label: string;
  type: string;
  qty_change: number;
  on_hand_before: number;
  on_hand_after: number;
  reserved_before: number;
  reserved_after: number;
  reference_type: string | null;
  reference_id: string | null;
  reference_code: string | null;
  reason_code: string | null;
  note: string | null;
  actor: { id: string; email: string; full_name: string } | null;
  created_at: string;
}

export async function fetchAdminInventory(params: {
  sku?: string;
  stock_status?: string;
  page?: number;
  limit?: number;
}): Promise<PaginatedResult<AdminInventoryItem>> {
  const qs = new URLSearchParams();
  if (params.sku) qs.set('sku', params.sku);
  if (params.stock_status) qs.set('stock_status', params.stock_status);
  if (params.page) qs.set('page', String(params.page));
  if (params.limit) qs.set('limit', String(params.limit));
  return adminPaginatedRequest<AdminInventoryItem>(
    `/api/v1/admin/inventory?${qs.toString()}`,
  );
}

export async function fetchAdminLowStock(params: {
  page?: number;
  limit?: number;
}): Promise<PaginatedResult<AdminInventoryItem>> {
  const qs = new URLSearchParams();
  if (params.page) qs.set('page', String(params.page));
  if (params.limit) qs.set('limit', String(params.limit));
  return adminPaginatedRequest<AdminInventoryItem>(
    `/api/v1/admin/inventory/low-stock?${qs.toString()}`,
  );
}

export async function postAdminStockIn(payload: {
  reference_code?: string;
  note?: string;
  items: Array<{ sku_id: string; qty: number; expected_version: number }>;
}): Promise<unknown> {
  return adminRequest('/api/v1/admin/inventory/stock-in', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function postAdminStockAdjustment(payload: {
  sku_id: string;
  delta_qty: number;
  reason_code: 'DAMAGED' | 'LOST' | 'FOUND' | 'SAMPLE_GIFT' | 'DATA_CORRECTION';
  note: string;
  expected_version: number;
}): Promise<unknown> {
  return adminRequest('/api/v1/admin/inventory/adjustments', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function patchAdminStockThreshold(
  inventoryItemId: string,
  payload: { low_stock_threshold: number; expected_version: number },
): Promise<unknown> {
  return adminRequest(
    `/api/v1/admin/inventory/${encodeURIComponent(inventoryItemId)}/threshold`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    },
  );
}

export async function fetchAdminInventoryTransactions(params: {
  type?: string;
  sku_id?: string;
  page?: number;
  limit?: number;
}): Promise<PaginatedResult<AdminInventoryTransaction>> {
  const qs = new URLSearchParams();
  if (params.type) qs.set('type', params.type);
  if (params.sku_id) qs.set('sku_id', params.sku_id);
  if (params.page) qs.set('page', String(params.page));
  if (params.limit) qs.set('limit', String(params.limit));
  return adminPaginatedRequest<AdminInventoryTransaction>(
    `/api/v1/admin/inventory/transactions?${qs.toString()}`,
  );
}

export async function runAdminDueJobs(batchLimit = 100): Promise<{
  expired_orders_swept: number;
  expired_reservations_released: number;
  released_qty_total: number;
  queued_jobs_processed: number;
}> {
  return adminRequest('/api/v1/admin/jobs/run-due', {
    method: 'POST',
    body: JSON.stringify({ batch_limit: batchLimit }),
  });
}

// ---------- ORDERS & SHIPMENTS ----------

export interface AdminOrderItem {
  id: string;
  product_id: string;
  variant_id: string;
  product_name_snapshot: string;
  variant_label_snapshot: string;
  sku_snapshot: string;
  image_url_snapshot: string;
  unit_price_snapshot: number;
  quantity: number;
  line_subtotal: number;
  allocated_discount: number;
  line_total: number;
}

export interface AdminOrder {
  id: string;
  order_code: string;
  user_id: string;
  order_status:
    | 'PENDING_PAYMENT'
    | 'PENDING_CONFIRMATION'
    | 'CONFIRMED'
    | 'PACKING'
    | 'DELIVERED'
    | 'COMPLETED'
    | 'CANCELLED';
  payment_status: string;
  shipment_status: string;
  return_status: string;
  payment_method: string;
  subtotal_amount: number;
  product_discount_amount: number;
  shipping_fee: number;
  shipping_discount_amount: number;
  grand_total: number;
  shipping_address_snapshot: {
    recipient_name: string;
    recipient_phone: string;
    province_name: string;
    district_name: string | null;
    ward_name: string;
    street_address: string;
  };
  customer_note: string | null;
  cancel_reason: string | null;
  created_at: string;
  items: AdminOrderItem[];
}

export interface AdminShipment {
  id: string;
  order_id: string;
  order_code?: string;
  carrier: string;
  tracking_code: string;
  status: string;
  weight_grams: number;
  cod_amount: number;
  actual_carrier_fee: number;
  pending_warehouse_restock: boolean;
  restocked_at: string | null;
  last_synced_at: string;
  created_at: string;
}

export async function fetchAdminOrders(params: {
  order_status?: string;
  payment_status?: string;
  shipment_status?: string;
  return_status?: string;
  q?: string;
  page?: number;
  limit?: number;
}): Promise<PaginatedResult<AdminOrder>> {
  const qs = new URLSearchParams();
  if (params.order_status) qs.set('order_status', params.order_status);
  if (params.payment_status) qs.set('payment_status', params.payment_status);
  if (params.shipment_status) qs.set('shipment_status', params.shipment_status);
  if (params.return_status) qs.set('return_status', params.return_status);
  if (params.q) qs.set('q', params.q);
  if (params.page) qs.set('page', String(params.page));
  if (params.limit) qs.set('limit', String(params.limit));
  return adminPaginatedRequest<AdminOrder>(
    `/api/v1/admin/orders?${qs.toString()}`,
  );
}

export async function fetchAdminOrderById(id: string): Promise<AdminOrder> {
  return adminRequest<AdminOrder>(
    `/api/v1/admin/orders/${encodeURIComponent(id)}`,
  );
}

export async function confirmAdminOrder(id: string): Promise<AdminOrder> {
  return adminRequest<AdminOrder>(
    `/api/v1/admin/orders/${encodeURIComponent(id)}/confirm`,
    { method: 'POST' },
  );
}

export async function packAdminOrder(id: string): Promise<AdminOrder> {
  return adminRequest<AdminOrder>(
    `/api/v1/admin/orders/${encodeURIComponent(id)}/pack`,
    { method: 'POST' },
  );
}

export async function cancelAdminOrder(
  id: string,
  reason: string,
): Promise<AdminOrder> {
  return adminRequest<AdminOrder>(
    `/api/v1/admin/orders/${encodeURIComponent(id)}/cancel`,
    {
      method: 'POST',
      body: JSON.stringify({ reason }),
    },
  );
}

export async function fetchAdminShipments(params: {
  status?: string;
  tracking_code?: string;
  pending_restock?: boolean;
  page?: number;
  limit?: number;
}): Promise<PaginatedResult<AdminShipment>> {
  const qs = new URLSearchParams();
  if (params.status) qs.set('status', params.status);
  if (params.tracking_code) qs.set('tracking_code', params.tracking_code);
  if (params.pending_restock !== undefined) {
    qs.set('pending_restock', String(params.pending_restock));
  }
  if (params.page) qs.set('page', String(params.page));
  if (params.limit) qs.set('limit', String(params.limit));
  return adminPaginatedRequest<AdminShipment>(
    `/api/v1/admin/shipments?${qs.toString()}`,
  );
}

export async function createAdminShipment(payload: {
  order_id: string;
  weight_gram?: number;
  required_note?: string;
}): Promise<AdminShipment> {
  return adminRequest<AdminShipment>('/api/v1/admin/shipments', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function syncAdminShipmentGhn(
  shipmentId: string,
  note?: string,
): Promise<AdminShipment> {
  return adminRequest<AdminShipment>(
    `/api/v1/admin/shipments/${encodeURIComponent(shipmentId)}/sync-ghn`,
    {
      method: 'POST',
      body: JSON.stringify({ note }),
    },
  );
}

export async function restockReturnedShipment(
  shipmentId: string,
  payload: {
    items: Array<{ sku_id: string; restock_qty: number; damaged_qty: number }>;
    note?: string;
  },
): Promise<AdminShipment> {
  return adminRequest<AdminShipment>(
    `/api/v1/admin/shipments/${encodeURIComponent(shipmentId)}/restock-returned`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
}

// ---------- RETURNS & PAYMENTS ----------

export interface AdminReturnRequestItem {
  id: string;
  order_item_id: string;
  product_name_snapshot?: string;
  variant_label_snapshot?: string;
  sku_snapshot?: string;
  return_qty: number;
  refund_amount: number;
  inspection_result: string | null;
  restocked_qty: number;
  damaged_qty: number;
}

export interface AdminReturnRequest {
  id: string;
  return_code: string;
  order_id: string;
  order_code?: string;
  status: string;
  reason_code: string;
  description: string;
  calculated_refund_amount: number;
  carrier_name: string | null;
  tracking_code: string | null;
  rejection_reason: string | null;
  created_at: string;
  items: AdminReturnRequestItem[];
}

export interface AdminPayment {
  id: string;
  order_id: string;
  order_code: string;
  order_status: string;
  method: string;
  status: string;
  amount: number;
  total_refunded_amount: number;
  cod_collected: boolean;
  reconciliation_status: string;
  reconciliation_note: string | null;
  paid_at: string | null;
  created_at: string;
}

export async function fetchAdminReturns(params: {
  status?: string;
  page?: number;
  limit?: number;
}): Promise<PaginatedResult<AdminReturnRequest>> {
  const qs = new URLSearchParams();
  if (params.status) qs.set('status', params.status);
  if (params.page) qs.set('page', String(params.page));
  if (params.limit) qs.set('limit', String(params.limit));
  return adminPaginatedRequest<AdminReturnRequest>(
    `/api/v1/admin/returns?${qs.toString()}`,
  );
}

export async function approveAdminReturn(id: string): Promise<AdminReturnRequest> {
  return adminRequest<AdminReturnRequest>(
    `/api/v1/admin/returns/${encodeURIComponent(id)}/approve`,
    { method: 'POST' },
  );
}

export async function rejectAdminReturn(
  id: string,
  rejectionReason: string,
): Promise<AdminReturnRequest> {
  return adminRequest<AdminReturnRequest>(
    `/api/v1/admin/returns/${encodeURIComponent(id)}/reject`,
    {
      method: 'POST',
      body: JSON.stringify({ rejection_reason: rejectionReason }),
    },
  );
}

export async function receiveInspectAdminReturn(
  id: string,
  payload: {
    items: Array<{
      return_item_id: string;
      resellable_qty: number;
      damaged_qty: number;
      inspection_note?: string;
    }>;
    note?: string;
  },
): Promise<AdminReturnRequest> {
  return adminRequest<AdminReturnRequest>(
    `/api/v1/admin/returns/${encodeURIComponent(id)}/receive-inspect`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
}

export async function fetchAdminPayments(params: {
  method?: string;
  status?: string;
  reconciliation_status?: string;
  page?: number;
  limit?: number;
}): Promise<PaginatedResult<AdminPayment>> {
  const qs = new URLSearchParams();
  if (params.method) qs.set('method', params.method);
  if (params.status) qs.set('status', params.status);
  if (params.reconciliation_status) {
    qs.set('reconciliation_status', params.reconciliation_status);
  }
  if (params.page) qs.set('page', String(params.page));
  if (params.limit) qs.set('limit', String(params.limit));
  return adminPaginatedRequest<AdminPayment>(
    `/api/v1/admin/payments?${qs.toString()}`,
  );
}

export async function reconcileZaloPayPayment(
  paymentId: string,
  note?: string,
): Promise<AdminPayment> {
  return adminRequest<AdminPayment>(
    `/api/v1/admin/payments/${encodeURIComponent(paymentId)}/reconcile-zalopay`,
    {
      method: 'POST',
      body: JSON.stringify({ note }),
    },
  );
}

export async function confirmCodPayment(
  paymentId: string,
  note?: string,
): Promise<AdminPayment> {
  return adminRequest<AdminPayment>(
    `/api/v1/admin/payments/${encodeURIComponent(paymentId)}/confirm-cod`,
    {
      method: 'POST',
      body: JSON.stringify({ note }),
    },
  );
}

export async function createAdminRefund(
  payload: {
    payment_id: string;
    return_request_id?: string;
    refund_amount: number;
    channel: 'ZALOPAY_API' | 'MANUAL_BANK_TRANSFER';
    reason: string;
    bank_transfer_ref?: string;
  },
  idempotencyKey: string,
): Promise<unknown> {
  return adminRequest('/api/v1/admin/refunds', {
    method: 'POST',
    headers: {
      'Idempotency-Key': idempotencyKey,
    },
    body: JSON.stringify(payload),
  });
}

// ---------- COUPONS ----------

export interface AdminCoupon {
  id: string;
  code: string;
  name: string;
  description: string | null;
  discount_type: 'PERCENTAGE' | 'FIXED_AMOUNT' | 'FREE_SHIPPING';
  discount_value: number;
  max_discount_amount: number | null;
  min_order_amount: number;
  scope_type: 'ALL_SHOP' | 'SPECIFIC_CATEGORIES' | 'SPECIFIC_PRODUCTS';
  max_uses: number | null;
  used_count: number;
  max_uses_per_customer: number;
  is_public: boolean;
  status: string;
  starts_at: string;
  ends_at: string;
}

export async function fetchAdminCoupons(params: {
  status?: string;
  type?: string;
  q?: string;
  page?: number;
  limit?: number;
}): Promise<PaginatedResult<AdminCoupon>> {
  const qs = new URLSearchParams();
  if (params.status) qs.set('status', params.status);
  if (params.type) qs.set('type', params.type);
  if (params.q) qs.set('q', params.q);
  if (params.page) qs.set('page', String(params.page));
  if (params.limit) qs.set('limit', String(params.limit));
  return adminPaginatedRequest<AdminCoupon>(
    `/api/v1/admin/coupons?${qs.toString()}`,
  );
}

export async function createAdminCoupon(payload: {
  code: string;
  name: string;
  description?: string;
  discount_type: 'PERCENTAGE' | 'FIXED_AMOUNT' | 'FREE_SHIPPING';
  discount_value: number;
  max_discount_amount?: number | null;
  min_order_amount?: number;
  max_uses?: number | null;
  max_uses_per_customer?: number;
  is_public?: boolean;
  status?: 'DRAFT' | 'SCHEDULED' | 'ACTIVE';
  starts_at: string;
  ends_at: string;
}): Promise<AdminCoupon> {
  return adminRequest<AdminCoupon>('/api/v1/admin/coupons', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updateAdminCouponStatus(
  id: string,
  status: 'DRAFT' | 'SCHEDULED' | 'ACTIVE' | 'PAUSED' | 'CANCELLED',
): Promise<AdminCoupon> {
  return adminRequest<AdminCoupon>(
    `/api/v1/admin/coupons/${encodeURIComponent(id)}/status`,
    {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    },
  );
}

// ---------- REVIEWS & NOTIFICATIONS ----------

export interface AdminReview {
  id: string;
  product_id: string;
  order_id: string;
  reviewer_name: string;
  variant_snapshot: string;
  rating: number;
  comment: string | null;
  status: 'VISIBLE' | 'HIDDEN' | 'DELETED';
  moderation_reason?: string | null;
  shop_reply: string | null;
  replied_at: string | null;
  created_at: string;
}

export interface AdminDeliveryLog {
  id: string;
  recipient_id: string | null;
  recipient_email: string | null;
  channel: string;
  event_code: string;
  status: string;
  attempt_count: number;
  error_message: string | null;
  sent_at: string | null;
  created_at: string;
}

export async function fetchAdminReviews(params: {
  status?: string;
  rating?: number;
  page?: number;
  limit?: number;
}): Promise<PaginatedResult<AdminReview>> {
  const qs = new URLSearchParams();
  if (params.status) qs.set('status', params.status);
  if (params.rating) qs.set('rating', String(params.rating));
  if (params.page) qs.set('page', String(params.page));
  if (params.limit) qs.set('limit', String(params.limit));
  return adminPaginatedRequest<AdminReview>(
    `/api/v1/admin/reviews?${qs.toString()}`,
  );
}

export async function moderateAdminReview(
  id: string,
  payload: { status: 'VISIBLE' | 'HIDDEN'; moderation_reason?: string },
): Promise<AdminReview> {
  return adminRequest<AdminReview>(
    `/api/v1/admin/reviews/${encodeURIComponent(id)}/moderate`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    },
  );
}

export async function replyAdminReview(
  id: string,
  replyContent: string,
): Promise<AdminReview> {
  return adminRequest<AdminReview>(
    `/api/v1/admin/reviews/${encodeURIComponent(id)}/reply`,
    {
      method: 'POST',
      body: JSON.stringify({ reply_content: replyContent }),
    },
  );
}

export async function deleteAdminReview(
  id: string,
  moderationReason: string,
): Promise<AdminReview> {
  return adminRequest<AdminReview>(
    `/api/v1/admin/reviews/${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
      body: JSON.stringify({ moderation_reason: moderationReason }),
    },
  );
}

export async function fetchAdminDeliveryLogs(params: {
  delivery_status?: string;
  recipient_email?: string;
  page?: number;
  limit?: number;
}): Promise<PaginatedResult<AdminDeliveryLog>> {
  const qs = new URLSearchParams();
  if (params.delivery_status) qs.set('delivery_status', params.delivery_status);
  if (params.recipient_email) qs.set('recipient_email', params.recipient_email);
  if (params.page) qs.set('page', String(params.page));
  if (params.limit) qs.set('limit', String(params.limit));
  return adminPaginatedRequest<AdminDeliveryLog>(
    `/api/v1/admin/notifications/delivery-logs?${qs.toString()}`,
  );
}

export async function retryAdminNotificationDlq(
  logId: string,
): Promise<unknown> {
  return adminRequest(
    `/api/v1/admin/notifications/dlq/${encodeURIComponent(logId)}/retry`,
    { method: 'POST' },
  );
}

export function generateClientUuidV4(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}
