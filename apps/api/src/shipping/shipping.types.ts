import { createHash } from 'node:crypto';
import type { OrderStatus, PaymentStatus, ShipmentStatus } from '@prisma/client';
import { isProductionEnvironment } from '../payments/payments.types';

export const MAX_SHIPPING_WEIGHT_GRAMS = 30_000;
export const MIN_SHIPPING_WEIGHT_GRAMS = 50;
export const DEFAULT_ITEM_WEIGHT_GRAMS = 300;
export const GHN_FEE_TIMEOUT_MS = 5_000;
export const GHN_API_TIMEOUT_MS = 10_000;
export const DEFAULT_REQUIRED_NOTE = 'CHOXEMHANGKHONGTHU';
export const DEFAULT_FALLBACK_INTRA_PROVINCE_FEE_VND = 25_000n;
export const DEFAULT_FALLBACK_INTER_PROVINCE_FEE_VND = 35_000n;
export const SHIPPING_FREESHIP_THRESHOLD_VND = 3_000_000n;
export const SHIPPING_SYNC_JOB_TYPE = 'shipping.sync';
export const SHIPPING_CARRIER_GHN = 'GHN';

export type ShippingFeeQuoteSource = 'GHN_LIVE' | 'GHN_MOCK' | 'FALLBACK';
export type ShipmentLabelFormat = 'A5' | '80x80';

const LOCALHOST_HOST_PATTERN =
  /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?(?:\/|$)/i;

export function getFallbackShippingFees(): {
  intraProvinceVnd: bigint;
  interProvinceVnd: bigint;
} {
  const parsePositiveBigInt = (raw: string | undefined, fallback: bigint): bigint => {
    const parsed = Number(raw);
    if (Number.isInteger(parsed) && parsed >= 0) {
      return BigInt(parsed);
    }
    return fallback;
  };

  return {
    intraProvinceVnd: parsePositiveBigInt(
      process.env.SHIPPING_FALLBACK_INTRA_VND,
      DEFAULT_FALLBACK_INTRA_PROVINCE_FEE_VND,
    ),
    interProvinceVnd: parsePositiveBigInt(
      process.env.SHIPPING_FALLBACK_INTER_VND,
      DEFAULT_FALLBACK_INTER_PROVINCE_FEE_VND,
    ),
  };
}

/**
 * Boot-time security guard for ShippingModule (Issue #10 & security_spec.md §5.3/§8):
 * - Blocks SHIPPING_PROVIDER=mock in production.
 * - Requires GHN_TOKEN and GHN_SHOP_ID in production or when SHIPPING_PROVIDER=ghn.
 * - Blocks localhost/127.0.0.1 GHN_ENDPOINT in production.
 * - Blocks ENABLE_WEBHOOK_SIMULATION=true in production.
 */
export function assertShippingSecurityConfig(): void {
  const isProd = isProductionEnvironment();
  const provider = (process.env.SHIPPING_PROVIDER ?? '').trim().toLowerCase();
  const simEnabled =
    (process.env.ENABLE_WEBHOOK_SIMULATION ?? '').trim().toLowerCase() === 'true';

  if (isProd && simEnabled) {
    throw new Error(
      'SECURITY BOOT GUARD: ENABLE_WEBHOOK_SIMULATION must NEVER be enabled in production.',
    );
  }

  if (isProd && provider === 'mock') {
    throw new Error(
      'SECURITY BOOT GUARD: SHIPPING_PROVIDER=mock is strictly forbidden in production.',
    );
  }

  const endpoint = (process.env.GHN_ENDPOINT ?? '').trim();
  if (isProd && endpoint) {
    let parsed: URL;
    try {
      parsed = new URL(endpoint);
    } catch {
      throw new Error(
        'SECURITY BOOT GUARD: GHN_ENDPOINT must be a valid URL in production.',
      );
    }
    if (
      parsed.protocol !== 'https:' ||
      LOCALHOST_HOST_PATTERN.test(endpoint)
    ) {
      throw new Error(
        'SECURITY BOOT GUARD: GHN_ENDPOINT must be a public https:// URL (not localhost) in production.',
      );
    }
  }

  const requiresRealGhn = provider === 'ghn' || isProd;
  if (requiresRealGhn) {
    const token = process.env.GHN_TOKEN?.trim();
    const shopId = process.env.GHN_SHOP_ID?.trim();
    if (!token || !shopId) {
      throw new Error(
        'SECURITY BOOT GUARD: GHN_TOKEN and GHN_SHOP_ID are required when SHIPPING_PROVIDER=ghn or in production.',
      );
    }
  }

  if (isProd && !process.env.GHN_WEBHOOK_TOKEN?.trim()) {
    throw new Error(
      'SECURITY BOOT GUARD: GHN_WEBHOOK_TOKEN is required in production.',
    );
  }
}

export interface MappedGhnStatus {
  mappedStatus: ShipmentStatus;
  carrierIncident: boolean;
  defaultDescription: string;
}

const GHN_STATUS_MAP: Record<string, MappedGhnStatus> = {
  ready_to_pick: {
    mappedStatus: 'READY_TO_PICK',
    carrierIncident: false,
    defaultDescription: 'Đã tạo vận đơn GHN, chờ bưu tá đến kho lấy hàng.',
  },
  picking: {
    mappedStatus: 'PICKING',
    carrierIncident: false,
    defaultDescription: 'Bưu tá GHN đang trên đường đến kho lấy hàng.',
  },
  money_collect_picking: {
    mappedStatus: 'PICKING',
    carrierIncident: false,
    defaultDescription: 'Bưu tá GHN đang lấy hàng tại kho.',
  },
  picked: {
    mappedStatus: 'PICKED_UP',
    carrierIncident: false,
    defaultDescription: 'GHN đã nhận kiện hàng từ kho Fawn.',
  },
  storing: {
    mappedStatus: 'IN_TRANSIT',
    carrierIncident: false,
    defaultDescription: 'Kiện hàng đang được lưu tại bưu cục GHN.',
  },
  transporting: {
    mappedStatus: 'IN_TRANSIT',
    carrierIncident: false,
    defaultDescription: 'Kiện hàng đang trung chuyển giữa các kho GHN.',
  },
  sorting: {
    mappedStatus: 'IN_TRANSIT',
    carrierIncident: false,
    defaultDescription: 'Kiện hàng đang được phân loại tại trung tâm khai thác GHN.',
  },
  delivering: {
    mappedStatus: 'OUT_FOR_DELIVERY',
    carrierIncident: false,
    defaultDescription: 'Bưu tá GHN đang giao hàng đến địa chỉ người nhận.',
  },
  money_collect_delivering: {
    mappedStatus: 'OUT_FOR_DELIVERY',
    carrierIncident: false,
    defaultDescription: 'Bưu tá GHN đang giao hàng và thu hộ COD.',
  },
  delivered: {
    mappedStatus: 'DELIVERED',
    carrierIncident: false,
    defaultDescription: 'Đơn hàng đã giao thành công đến người nhận.',
  },
  delivery_fail: {
    mappedStatus: 'DELIVERY_FAILED',
    carrierIncident: false,
    defaultDescription: 'Giao hàng không thành công. GHN sẽ liên hệ giao lại.',
  },
  waiting_to_return: {
    mappedStatus: 'RETURNING',
    carrierIncident: false,
    defaultDescription: 'Kiện hàng chờ hoàn trả về kho Fawn.',
  },
  return: {
    mappedStatus: 'RETURNING',
    carrierIncident: false,
    defaultDescription: 'Kiện hàng bắt đầu quy trình hoàn trả về kho.',
  },
  return_transporting: {
    mappedStatus: 'RETURNING',
    carrierIncident: false,
    defaultDescription: 'Kiện hàng đang trên đường hoàn trả về kho.',
  },
  return_sorting: {
    mappedStatus: 'RETURNING',
    carrierIncident: false,
    defaultDescription: 'Kiện hàng đang phân loại hoàn trả tại bưu cục GHN.',
  },
  returning: {
    mappedStatus: 'RETURNING',
    carrierIncident: false,
    defaultDescription: 'Bưu tá GHN đang hoàn hàng về kho Fawn.',
  },
  returned: {
    mappedStatus: 'RETURNED',
    carrierIncident: false,
    defaultDescription: 'Kiện hàng đã hoàn về kho Fawn, chờ kiểm nhận nhập kho.',
  },
  cancel: {
    mappedStatus: 'CANCELLED',
    carrierIncident: false,
    defaultDescription: 'Vận đơn GHN đã được hủy.',
  },
  lost: {
    mappedStatus: 'DELIVERY_FAILED',
    carrierIncident: true,
    defaultDescription: 'Cảnh báo sự cố vận chuyển: GHN báo thất lạc kiện hàng.',
  },
  damage: {
    mappedStatus: 'DELIVERY_FAILED',
    carrierIncident: true,
    defaultDescription: 'Cảnh báo sự cố vận chuyển: GHN báo hư hỏng kiện hàng.',
  },
  exception: {
    mappedStatus: 'DELIVERY_FAILED',
    carrierIncident: true,
    defaultDescription: 'Cảnh báo sự cố vận chuyển bất thường từ GHN.',
  },
};

export function mapGhnStatusToShipmentStatus(rawStatus: string): MappedGhnStatus | null {
  const normalized = rawStatus.trim().toLowerCase();
  return GHN_STATUS_MAP[normalized] ?? null;
}

const SHIPMENT_STATUS_RANK: Record<ShipmentStatus, number> = {
  NOT_CREATED: 0,
  READY_TO_PICK: 1,
  PICKING: 2,
  PICKED_UP: 3,
  IN_TRANSIT: 4,
  OUT_FOR_DELIVERY: 5,
  DELIVERY_FAILED: 5,
  RETURNING: 6,
  RETURNED: 7,
  DELIVERED: 8,
  CANCELLED: 9,
};

const TERMINAL_SHIPMENT_STATUSES = new Set<ShipmentStatus>([
  'DELIVERED',
  'RETURNED',
  'CANCELLED',
]);

/**
 * Monotonic progression guard (BR-08-07):
 * - Terminal states (DELIVERED, RETURNED, CANCELLED) never regress.
 * - DELIVERY_FAILED <-> OUT_FOR_DELIVERY is allowed for redelivery attempts (up to 3).
 * - Otherwise only advances strictly forward in rank.
 */
export function shouldAdvanceShipmentStatus(
  current: ShipmentStatus,
  next: ShipmentStatus,
): boolean {
  if (TERMINAL_SHIPMENT_STATUSES.has(current)) {
    return false;
  }
  if (current === next) {
    return next === 'DELIVERY_FAILED';
  }
  if (current === 'DELIVERY_FAILED' && next === 'OUT_FOR_DELIVERY') {
    return true;
  }
  if (current === 'OUT_FOR_DELIVERY' && next === 'DELIVERY_FAILED') {
    return true;
  }
  return SHIPMENT_STATUS_RANK[next] > SHIPMENT_STATUS_RANK[current];
}

export function computeShipmentEventDedupKey(
  trackingCode: string,
  carrierStatus: string,
  occurredAt: Date,
): string {
  const raw = `${trackingCode.trim().toUpperCase()}|${carrierStatus.trim().toLowerCase()}|${occurredAt.toISOString()}`;
  return createHash('sha256').update(raw, 'utf8').digest('hex');
}

export interface ShippingFeeQuoteResponse {
  carrier: string;
  service_name: string;
  total_weight_gram: number;
  shipping_fee: number;
  fee_source: ShippingFeeQuoteSource;
  expected_delivery_date: string;
  address_mode: string;
  fallback_reason?: string | null;
}

export interface ShipmentTrackingEventResponse {
  id: string;
  carrier_status: string;
  mapped_status: string;
  description: string | null;
  location: string | null;
  occurred_at: string;
  created_at: string;
}

export interface ShipmentResponse {
  id: string;
  order_id: string;
  order_code?: string;
  carrier: string;
  tracking_code: string;
  status: ShipmentStatus;
  weight_grams: number;
  cod_amount: number;
  actual_carrier_fee: number;
  required_note: string;
  delivery_attempt_count: number;
  carrier_incident_flag: boolean;
  pending_warehouse_restock: boolean;
  restocked_at: string | null;
  restocked_by: string | null;
  expected_delivery_at: string | null;
  picked_up_at: string | null;
  delivered_at: string | null;
  last_synced_at: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  fee_variance_warning?: boolean;
  tracking_events?: ShipmentTrackingEventResponse[];
}

export interface OrderTrackingResponse {
  order_id: string;
  order_code: string;
  order_status: OrderStatus;
  payment_status: PaymentStatus;
  shipment_status: ShipmentStatus;
  shipment: ShipmentResponse | null;
  events: ShipmentTrackingEventResponse[];
}
