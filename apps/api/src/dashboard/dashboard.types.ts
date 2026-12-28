export const DASHBOARD_RANGES = ['7d', '30d', '90d', '12m'] as const;
export type DashboardRange = (typeof DASHBOARD_RANGES)[number];

export interface DashboardPeriod {
  range: DashboardRange;
  from: string;
  to: string;
  timezone: 'Asia/Ho_Chi_Minh';
  granularity: 'day' | 'month';
}

export interface DashboardDailyPoint {
  bucket: string;
  revenue: number;
  orders: number;
}

export interface DashboardPaymentMethodBreakdown {
  method: string;
  orders: number;
  amount: number;
}

export interface DashboardSalesSummary {
  gross_revenue: number;
  net_revenue: number;
  total_refunded: number;
  product_discount_total: number;
  shipping_fee_total: number;
  avg_order_value: number;
  paid_orders_count: number;
  daily_series: DashboardDailyPoint[];
  payment_methods: DashboardPaymentMethodBreakdown[];
}

export interface DashboardOrdersSummary {
  total: number;
  pending_payment: number;
  pending_confirmation: number;
  confirmed: number;
  packing: number;
  delivered: number;
  completed: number;
  cancelled: number;
  pending_returns: number;
  payment_status_breakdown: Array<{
    status: string;
    count: number;
  }>;
  daily_series: Array<{
    bucket: string;
    orders: number;
  }>;
}

export interface DashboardTopProductItem {
  variant_id: string;
  sku: string;
  product_id: string;
  product_name: string;
  variant_label: string;
  units_sold: number;
  revenue: number;
}

export interface DashboardLowStockAlert {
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
}

export interface DashboardInventorySummary {
  total_skus: number;
  total_on_hand: number;
  total_reserved: number;
  total_available: number;
  low_stock_sku_count: number;
  out_of_stock_sku_count: number;
  low_stock_alerts: DashboardLowStockAlert[];
}

export interface DashboardSummaryResponse {
  period: DashboardPeriod;
  sales: DashboardSalesSummary | null;
  orders: DashboardOrdersSummary | null;
  top_products: DashboardTopProductItem[];
  inventory: DashboardInventorySummary | null;
}

export interface RevenueReportRow {
  bucket: string;
  orders_count: number;
  paid_orders_count: number;
  gross_revenue: number;
  product_discount: number;
  shipping_fee: number;
  refunded_amount: number;
  net_revenue: number;
}

export interface RevenueReportResponse {
  period: DashboardPeriod;
  totals: {
    orders_count: number;
    paid_orders_count: number;
    gross_revenue: number;
    product_discount: number;
    shipping_fee: number;
    refunded_amount: number;
    net_revenue: number;
  };
  rows: RevenueReportRow[];
}
