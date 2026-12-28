import { Injectable } from '@nestjs/common';
import { PERMISSIONS, ROLE_CODES } from '../auth/rbac.constants';
import { PrismaService } from '../prisma/prisma.service';
import type {
  DashboardLowStockAlert,
  DashboardPeriod,
  DashboardRange,
  DashboardSummaryResponse,
  DashboardTopProductItem,
  RevenueReportResponse,
  RevenueReportRow,
} from './dashboard.types';

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const PAID_PAYMENT_STATUS_LIST = [
  'PAID',
  'PARTIALLY_REFUNDED',
  'REFUNDED',
] as const;
const PAID_PAYMENT_STATUSES = new Set<string>(PAID_PAYMENT_STATUS_LIST);
const PENDING_RETURN_STATUSES = new Set([
  'REQUESTED',
  'APPROVED',
  'RETURN_SHIPPING',
  'ITEM_RECEIVED',
  'REFUND_PENDING',
]);

function toVnDate(date: Date): Date {
  return new Date(date.getTime() + VN_OFFSET_MS);
}

function formatDateBucket(date: Date): string {
  const vn = toVnDate(date);
  const y = vn.getUTCFullYear();
  const m = String(vn.getUTCMonth() + 1).padStart(2, '0');
  const d = String(vn.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatMonthBucket(date: Date): string {
  const vn = toVnDate(date);
  const y = vn.getUTCFullYear();
  const m = String(vn.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function startOfVnDayUtc(vnYear: number, vnMonth0: number, vnDay: number): Date {
  return new Date(Date.UTC(vnYear, vnMonth0, vnDay, 0, 0, 0, 0) - VN_OFFSET_MS);
}

function endOfVnDayUtc(vnYear: number, vnMonth0: number, vnDay: number): Date {
  return new Date(
    Date.UTC(vnYear, vnMonth0, vnDay, 23, 59, 59, 999) - VN_OFFSET_MS,
  );
}

export function resolveDashboardWindow(
  range: DashboardRange = '30d',
  now: Date = new Date(),
): {
  period: DashboardPeriod;
  startUtc: Date;
  endUtc: Date;
  buckets: string[];
} {
  const vnNow = toVnDate(now);
  const year = vnNow.getUTCFullYear();
  const month0 = vnNow.getUTCMonth();
  const day = vnNow.getUTCDate();

  const endUtc = endOfVnDayUtc(year, month0, day);

  if (range === '12m') {
    const startMonthDate = new Date(Date.UTC(year, month0 - 11, 1));
    const startUtc = startOfVnDayUtc(
      startMonthDate.getUTCFullYear(),
      startMonthDate.getUTCMonth(),
      1,
    );
    const buckets: string[] = [];
    for (let i = 11; i >= 0; i -= 1) {
      const d = new Date(Date.UTC(year, month0 - i, 1));
      buckets.push(
        `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`,
      );
    }
    return {
      period: {
        range,
        from: formatDateBucket(startUtc),
        to: formatDateBucket(endUtc),
        timezone: 'Asia/Ho_Chi_Minh',
        granularity: 'month',
      },
      startUtc,
      endUtc,
      buckets,
    };
  }

  const days = range === '7d' ? 7 : range === '90d' ? 90 : 30;
  const startDateVn = new Date(Date.UTC(year, month0, day - (days - 1)));
  const startUtc = startOfVnDayUtc(
    startDateVn.getUTCFullYear(),
    startDateVn.getUTCMonth(),
    startDateVn.getUTCDate(),
  );

  const buckets: string[] = [];
  for (let i = days - 1; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(year, month0, day - i));
    buckets.push(
      `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`,
    );
  }

  return {
    period: {
      range,
      from: formatDateBucket(startUtc),
      to: formatDateBucket(endUtc),
      timezone: 'Asia/Ho_Chi_Minh',
      granularity: 'day',
    },
    startUtc,
    endUtc,
    buckets,
  };
}

function escapeCsvCell(value: string | number): string {
  let s = String(value);
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  async getSummary(
    actor: { roles: string[]; permissions: string[] },
    range: DashboardRange = '30d',
    now: Date = new Date(),
  ): Promise<DashboardSummaryResponse> {
    const isSuperAdmin = actor.roles.includes(ROLE_CODES.SUPER_ADMIN);
    const canSales =
      isSuperAdmin || actor.permissions.includes(PERMISSIONS.DASHBOARD_SALES_READ);
    const canOrders =
      isSuperAdmin || actor.permissions.includes(PERMISSIONS.DASHBOARD_ORDERS_READ);
    const canInventory =
      isSuperAdmin ||
      actor.permissions.includes(PERMISSIONS.DASHBOARD_INVENTORY_READ);

    const { period, startUtc, endUtc, buckets } = resolveDashboardWindow(
      range,
      now,
    );
    const formatBucket =
      period.granularity === 'month' ? formatMonthBucket : formatDateBucket;

    const needOrders = canSales || canOrders;

    const [ordersInWindow, refundsInWindow, orderItemsInWindow, inventoryRows] =
      await Promise.all([
        needOrders
          ? this.prisma.order.findMany({
              where: {
                createdAt: { gte: startUtc, lte: endUtc },
              },
              select: {
                id: true,
                orderStatus: true,
                paymentStatus: true,
                returnStatus: true,
                paymentMethod: true,
                grandTotal: true,
                productDiscountAmount: true,
                shippingFee: true,
                createdAt: true,
              },
            })
          : Promise.resolve([]),
        canSales
          ? this.prisma.refund.findMany({
              where: {
                status: 'SUCCEEDED',
                createdAt: { gte: startUtc, lte: endUtc },
              },
              select: {
                amount: true,
                createdAt: true,
              },
            })
          : Promise.resolve([]),
        canSales
          ? this.prisma.orderItem.findMany({
              where: {
                order: {
                  createdAt: { gte: startUtc, lte: endUtc },
                  orderStatus: { not: 'CANCELLED' },
                  paymentStatus: { in: [...PAID_PAYMENT_STATUS_LIST] },
                },
              },
              select: {
                variantId: true,
                productId: true,
                skuSnapshot: true,
                productNameSnapshot: true,
                variantLabelSnapshot: true,
                quantity: true,
                lineTotal: true,
              },
            })
          : Promise.resolve([]),
        canInventory
          ? this.prisma.inventoryItem.findMany({
              where: {
                variant: {
                  deletedAt: null,
                  product: { deletedAt: null },
                },
              },
              select: {
                id: true,
                variantId: true,
                onHandQty: true,
                reservedQty: true,
                availableQty: true,
                lowStockThreshold: true,
                variant: {
                  select: {
                    sku: true,
                    variantLabel: true,
                    product: { select: { name: true } },
                  },
                },
              },
            })
          : Promise.resolve([]),
      ]);

    // --- SALES ---
    let sales: DashboardSummaryResponse['sales'] = null;
    if (canSales) {
      let grossRevenue = 0n;
      let productDiscountTotal = 0n;
      let shippingFeeTotal = 0n;
      let paidOrdersCount = 0;

      const dailyRevenueMap = new Map<string, { revenue: bigint; orders: number }>();
      for (const b of buckets) {
        dailyRevenueMap.set(b, { revenue: 0n, orders: 0 });
      }

      const methodMap = new Map<string, { orders: number; amount: bigint }>();

      for (const o of ordersInWindow) {
        const b = formatBucket(o.createdAt);
        const dayEntry = dailyRevenueMap.get(b);
        if (dayEntry) {
          dayEntry.orders += 1;
        }

        const isRevenueOrder =
          o.orderStatus !== 'CANCELLED' &&
          PAID_PAYMENT_STATUSES.has(o.paymentStatus);

        if (isRevenueOrder) {
          grossRevenue += o.grandTotal;
          productDiscountTotal += o.productDiscountAmount;
          shippingFeeTotal += o.shippingFee;
          paidOrdersCount += 1;

          if (dayEntry) {
            dayEntry.revenue += o.grandTotal;
          }

          const methodKey = o.paymentMethod || 'OTHER';
          const prev = methodMap.get(methodKey) ?? { orders: 0, amount: 0n };
          prev.orders += 1;
          prev.amount += o.grandTotal;
          methodMap.set(methodKey, prev);
        }
      }

      let totalRefunded = 0n;
      for (const r of refundsInWindow) {
        totalRefunded += r.amount;
      }

      const netRevenue = grossRevenue - totalRefunded;
      const avgOrderValue =
        paidOrdersCount > 0 ? grossRevenue / BigInt(paidOrdersCount) : 0n;

      sales = {
        gross_revenue: Number(grossRevenue),
        net_revenue: Number(netRevenue),
        total_refunded: Number(totalRefunded),
        product_discount_total: Number(productDiscountTotal),
        shipping_fee_total: Number(shippingFeeTotal),
        avg_order_value: Number(avgOrderValue),
        paid_orders_count: paidOrdersCount,
        daily_series: buckets.map((b) => {
          const entry = dailyRevenueMap.get(b) ?? { revenue: 0n, orders: 0 };
          return {
            bucket: b,
            revenue: Number(entry.revenue),
            orders: entry.orders,
          };
        }),
        payment_methods: Array.from(methodMap.entries())
          .map(([method, stats]) => ({
            method,
            orders: stats.orders,
            amount: Number(stats.amount),
          }))
          .sort((a, b) => b.amount - a.amount),
      };
    }

    // --- ORDERS ---
    let orders: DashboardSummaryResponse['orders'] = null;
    if (canOrders) {
      const counts = {
        pending_payment: 0,
        pending_confirmation: 0,
        confirmed: 0,
        packing: 0,
        delivered: 0,
        completed: 0,
        cancelled: 0,
        pending_returns: 0,
      };
      const payStatusMap = new Map<string, number>();
      const dailyOrdersMap = new Map<string, number>();
      for (const b of buckets) dailyOrdersMap.set(b, 0);

      for (const o of ordersInWindow) {
        switch (o.orderStatus) {
          case 'PENDING_PAYMENT':
            counts.pending_payment += 1;
            break;
          case 'PENDING_CONFIRMATION':
            counts.pending_confirmation += 1;
            break;
          case 'CONFIRMED':
            counts.confirmed += 1;
            break;
          case 'PACKING':
            counts.packing += 1;
            break;
          case 'DELIVERED':
            counts.delivered += 1;
            break;
          case 'COMPLETED':
            counts.completed += 1;
            break;
          case 'CANCELLED':
            counts.cancelled += 1;
            break;
        }
        if (PENDING_RETURN_STATUSES.has(o.returnStatus)) {
          counts.pending_returns += 1;
        }
        payStatusMap.set(
          o.paymentStatus,
          (payStatusMap.get(o.paymentStatus) ?? 0) + 1,
        );
        const b = formatBucket(o.createdAt);
        if (dailyOrdersMap.has(b)) {
          dailyOrdersMap.set(b, (dailyOrdersMap.get(b) ?? 0) + 1);
        }
      }

      orders = {
        total: ordersInWindow.length,
        ...counts,
        payment_status_breakdown: Array.from(payStatusMap.entries())
          .map(([status, count]) => ({ status, count }))
          .sort((a, b) => b.count - a.count),
        daily_series: buckets.map((b) => ({
          bucket: b,
          orders: dailyOrdersMap.get(b) ?? 0,
        })),
      };
    }

    // --- TOP PRODUCTS ---
    let topProducts: DashboardTopProductItem[] = [];
    if (canSales) {
      const skuMap = new Map<
        string,
        {
          variant_id: string;
          sku: string;
          product_id: string;
          product_name: string;
          variant_label: string;
          units_sold: number;
          revenue: bigint;
        }
      >();

      for (const item of orderItemsInWindow) {
        const prev = skuMap.get(item.variantId);
        if (prev) {
          prev.units_sold += item.quantity;
          prev.revenue += item.lineTotal;
        } else {
          skuMap.set(item.variantId, {
            variant_id: item.variantId,
            sku: item.skuSnapshot,
            product_id: item.productId,
            product_name: item.productNameSnapshot,
            variant_label: item.variantLabelSnapshot,
            units_sold: item.quantity,
            revenue: item.lineTotal,
          });
        }
      }

      topProducts = Array.from(skuMap.values())
        .sort((a, b) => {
          if (b.revenue !== a.revenue) {
            return b.revenue > a.revenue ? 1 : -1;
          }
          return b.units_sold - a.units_sold;
        })
        .slice(0, 8)
        .map((row) => ({
          variant_id: row.variant_id,
          sku: row.sku,
          product_id: row.product_id,
          product_name: row.product_name,
          variant_label: row.variant_label,
          units_sold: row.units_sold,
          revenue: Number(row.revenue),
        }));
    }

    // --- INVENTORY ---
    let inventory: DashboardSummaryResponse['inventory'] = null;
    if (canInventory) {
      let totalOnHand = 0;
      let totalReserved = 0;
      let totalAvailable = 0;
      let lowStockCount = 0;
      let outOfStockCount = 0;
      const alerts: DashboardLowStockAlert[] = [];

      for (const row of inventoryRows) {
        const available = Math.max(0, row.onHandQty - row.reservedQty);
        totalOnHand += row.onHandQty;
        totalReserved += row.reservedQty;
        totalAvailable += available;

        if (available <= 0) {
          outOfStockCount += 1;
          lowStockCount += 1;
          alerts.push({
            inventory_item_id: row.id,
            sku_id: row.variantId,
            sku: row.variant.sku,
            product_name: row.variant.product.name,
            variant_label: row.variant.variantLabel,
            on_hand_qty: row.onHandQty,
            reserved_qty: row.reservedQty,
            available_qty: available,
            low_stock_threshold: row.lowStockThreshold,
            stock_status: 'OUT_OF_STOCK',
          });
        } else if (available <= row.lowStockThreshold) {
          lowStockCount += 1;
          alerts.push({
            inventory_item_id: row.id,
            sku_id: row.variantId,
            sku: row.variant.sku,
            product_name: row.variant.product.name,
            variant_label: row.variant.variantLabel,
            on_hand_qty: row.onHandQty,
            reserved_qty: row.reservedQty,
            available_qty: available,
            low_stock_threshold: row.lowStockThreshold,
            stock_status: 'LOW_STOCK',
          });
        }
      }

      alerts.sort((a, b) => a.available_qty - b.available_qty);

      inventory = {
        total_skus: inventoryRows.length,
        total_on_hand: totalOnHand,
        total_reserved: totalReserved,
        total_available: totalAvailable,
        low_stock_sku_count: lowStockCount,
        out_of_stock_sku_count: outOfStockCount,
        low_stock_alerts: alerts.slice(0, 10),
      };
    }

    return {
      period,
      sales,
      orders,
      top_products: topProducts,
      inventory,
    };
  }

  async getRevenueReport(
    range: DashboardRange = '30d',
    now: Date = new Date(),
  ): Promise<RevenueReportResponse> {
    const { period, startUtc, endUtc, buckets } = resolveDashboardWindow(
      range,
      now,
    );
    const formatBucket =
      period.granularity === 'month' ? formatMonthBucket : formatDateBucket;

    const [orders, refunds] = await Promise.all([
      this.prisma.order.findMany({
        where: { createdAt: { gte: startUtc, lte: endUtc } },
        select: {
          orderStatus: true,
          paymentStatus: true,
          grandTotal: true,
          productDiscountAmount: true,
          shippingFee: true,
          createdAt: true,
        },
      }),
      this.prisma.refund.findMany({
        where: {
          status: 'SUCCEEDED',
          createdAt: { gte: startUtc, lte: endUtc },
        },
        select: {
          amount: true,
          createdAt: true,
        },
      }),
    ]);

    const bucketMap = new Map<
      string,
      {
        orders_count: number;
        paid_orders_count: number;
        gross_revenue: bigint;
        product_discount: bigint;
        shipping_fee: bigint;
        refunded_amount: bigint;
      }
    >();

    for (const b of buckets) {
      bucketMap.set(b, {
        orders_count: 0,
        paid_orders_count: 0,
        gross_revenue: 0n,
        product_discount: 0n,
        shipping_fee: 0n,
        refunded_amount: 0n,
      });
    }

    for (const o of orders) {
      const entry = bucketMap.get(formatBucket(o.createdAt));
      if (!entry) continue;
      entry.orders_count += 1;
      if (
        o.orderStatus !== 'CANCELLED' &&
        PAID_PAYMENT_STATUSES.has(o.paymentStatus)
      ) {
        entry.paid_orders_count += 1;
        entry.gross_revenue += o.grandTotal;
        entry.product_discount += o.productDiscountAmount;
        entry.shipping_fee += o.shippingFee;
      }
    }

    for (const r of refunds) {
      const entry = bucketMap.get(formatBucket(r.createdAt));
      if (!entry) continue;
      entry.refunded_amount += r.amount;
    }

    let totOrders = 0;
    let totPaid = 0;
    let totGross = 0n;
    let totDiscount = 0n;
    let totShipping = 0n;
    let totRefunded = 0n;

    const rows: RevenueReportRow[] = buckets.map((b) => {
      const e = bucketMap.get(b)!;
      const net = e.gross_revenue - e.refunded_amount;
      totOrders += e.orders_count;
      totPaid += e.paid_orders_count;
      totGross += e.gross_revenue;
      totDiscount += e.product_discount;
      totShipping += e.shipping_fee;
      totRefunded += e.refunded_amount;
      return {
        bucket: b,
        orders_count: e.orders_count,
        paid_orders_count: e.paid_orders_count,
        gross_revenue: Number(e.gross_revenue),
        product_discount: Number(e.product_discount),
        shipping_fee: Number(e.shipping_fee),
        refunded_amount: Number(e.refunded_amount),
        net_revenue: Number(net),
      };
    });

    const totNet = totGross - totRefunded;

    return {
      period,
      totals: {
        orders_count: totOrders,
        paid_orders_count: totPaid,
        gross_revenue: Number(totGross),
        product_discount: Number(totDiscount),
        shipping_fee: Number(totShipping),
        refunded_amount: Number(totRefunded),
        net_revenue: Number(totNet),
      },
      rows,
    };
  }

  formatRevenueCsv(report: RevenueReportResponse): string {
    const header = [
      'Ky',
      'Tong_don',
      'Don_da_thanh_toan',
      'Doanh_thu_gop_VND',
      'Giam_gia_san_pham_VND',
      'Phi_van_chuyen_VND',
      'Hoan_tien_VND',
      'Doanh_thu_thuan_VND',
    ].join(',');

    const lines = report.rows.map((r) =>
      [
        escapeCsvCell(r.bucket),
        r.orders_count,
        r.paid_orders_count,
        r.gross_revenue,
        r.product_discount,
        r.shipping_fee,
        r.refunded_amount,
        r.net_revenue,
      ].join(','),
    );

    const totalLine = [
      'TONG_CONG',
      report.totals.orders_count,
      report.totals.paid_orders_count,
      report.totals.gross_revenue,
      report.totals.product_discount,
      report.totals.shipping_fee,
      report.totals.refunded_amount,
      report.totals.net_revenue,
    ].join(',');

    return `\uFEFF${[header, ...lines, totalLine].join('\n')}`;
  }
}
