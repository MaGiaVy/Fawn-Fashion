export const RESERVATION_TTL_MINUTES = 15;
export const RESERVATION_TTL_MS = RESERVATION_TTL_MINUTES * 60 * 1000;

export const RESERVATION_EXPIRY_JOB_TYPE = 'inventory.release_expired_reservations';
export const LOW_STOCK_ALERT_JOB_TYPE = 'inventory.low_stock_alert';

export const ADJUSTMENT_REASON_CODES = [
  'DAMAGED',
  'LOST',
  'FOUND',
  'SAMPLE_GIFT',
  'DATA_CORRECTION',
] as const;

export type AdjustmentReasonCode = (typeof ADJUSTMENT_REASON_CODES)[number];

export const INVENTORY_TX_TYPES = [
  'STOCK_IN',
  'RESERVE',
  'RELEASE_EXPIRED',
  'RELEASE_CANCELLED',
  'STOCK_OUT',
  'RETURN_RESTOCK',
  'ADJUSTMENT',
  'STOCKTAKE_ADJUST',
] as const;

export type InventoryTxType = (typeof INVENTORY_TX_TYPES)[number];

export type StockStatus = 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK';

export interface VariantAvailability {
  warehouseId: string;
  variantId: string;
  onHandQty: number;
  reservedQty: number;
  availableQty: number;
  lowStockThreshold: number;
  version: number;
  stockStatus: StockStatus;
}

export interface ReserveStockItem {
  variantId: string;
  qty: number;
}

export interface ReserveStockInput {
  orderId: string;
  orderCode?: string;
  warehouseId?: string;
  mode: 'ONLINE' | 'COD';
  items: ReserveStockItem[];
  actorId?: string | null;
}

export interface ReserveStockResult {
  warehouseId: string;
  expiresAt: Date | null;
  items: Array<{
    variantId: string;
    qty: number;
    onHandQty: number;
    reservedQty: number;
    availableQty: number;
    version: number;
  }>;
}

export interface StockInInput {
  warehouse_id?: string;
  reference_code?: string;
  note?: string;
  items: Array<{
    sku_id: string;
    qty: number;
    expected_version?: number;
  }>;
}

export interface AdjustStockInput {
  warehouse_id?: string;
  sku_id: string;
  delta_qty: number;
  reason_code: AdjustmentReasonCode;
  note: string;
  expected_version: number;
}

export interface ListInventoryQuery {
  warehouse_id?: string;
  sku?: string;
  stock_status?: StockStatus;
  category_id?: string;
  page?: number;
  limit?: number;
}

export interface ListTransactionsQuery {
  warehouse_id?: string;
  sku_id?: string;
  type?: InventoryTxType;
  reference_id?: string;
  actor_id?: string;
  from_date?: string;
  to_date?: string;
  page?: number;
  limit?: number;
}

export interface SweepExpiredResult {
  expired_orders_swept: number;
  expired_reservations_released: number;
  released_qty_total: number;
}

export function computeStockStatus(availableQty: number, lowStockThreshold: number): StockStatus {
  if (availableQty <= 0) return 'OUT_OF_STOCK';
  if (availableQty <= lowStockThreshold) return 'LOW_STOCK';
  return 'IN_STOCK';
}
