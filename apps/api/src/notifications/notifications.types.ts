export const ORDER_CANCELLED_JOB_TYPE = 'order.cancelled';
export const PAYMENT_FAILED_JOB_TYPE = 'payment.failed';
export const PAYMENT_REFUNDED_JOB_TYPE = 'payment.refunded';
export const RETURN_APPROVED_JOB_TYPE = 'return.approved';
export const RETURN_REJECTED_JOB_TYPE = 'return.rejected';

export const NOTIFICATION_EVENT_JOB_TYPES = [
  'order.created',
  ORDER_CANCELLED_JOB_TYPE,
  'payment.succeeded',
  PAYMENT_FAILED_JOB_TYPE,
  PAYMENT_REFUNDED_JOB_TYPE,
  'shipment.picked_up',
  'shipment.out_for_delivery',
  'shipment.delivered',
  'shipment.delivery_failed',
  RETURN_APPROVED_JOB_TYPE,
  RETURN_REJECTED_JOB_TYPE,
  'review.shop_replied',
  'inventory.low_stock_alert',
] as const;

export type NotificationEventCode = (typeof NOTIFICATION_EVENT_JOB_TYPES)[number];
export type NotificationPriority = 'HIGH' | 'NORMAL' | 'LOW';

export interface NotificationResponse {
  id: string;
  event_code: string;
  title: string;
  body: string;
  action_url: string | null;
  metadata: unknown;
  is_read: boolean;
  read_at: string | null;
  created_at: string;
}

export interface NotificationPreferenceResponse {
  email_enabled: boolean;
  in_app_enabled: boolean;
  order_updates: boolean;
  review_replies: boolean;
  updated_at: string;
}

export function formatUnreadBadge(count: number): string {
  if (count <= 0) return '0';
  if (count > 99) return '99+';
  return String(count);
}
