'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useAdminAuth } from '@/components/admin/AdminShell';
import {
  fetchAuditLogs,
  formatVnd,
  type AuditLogEntry,
} from '@/lib/admin-api';
import {
  exportAdminRevenueCsv,
  fetchAdminDashboardSummary,
  type DashboardRange,
  type DashboardSummaryData,
} from '@/lib/admin-ops-api';

const RANGE_OPTIONS: Array<{ value: DashboardRange; label: string }> = [
  { value: '7d', label: '7 ngày' },
  { value: '30d', label: '30 ngày' },
  { value: '90d', label: '90 ngày' },
  { value: '12m', label: '12 tháng' },
];

const ORDER_STATUS_META: Array<{
  key: keyof NonNullable<DashboardSummaryData['orders']>;
  label: string;
}> = [
  { key: 'pending_payment', label: 'Chờ thanh toán' },
  { key: 'pending_confirmation', label: 'Chờ xác nhận' },
  { key: 'confirmed', label: 'Đã xác nhận' },
  { key: 'packing', label: 'Đang đóng gói' },
  { key: 'delivered', label: 'Đã giao hàng' },
  { key: 'completed', label: 'Hoàn tất' },
  { key: 'cancelled', label: 'Đã hủy' },
];

export default function AdminOverviewPage() {
  const { user, can, canAny } = useAdminAuth();
  const [range, setRange] = useState<DashboardRange>('30d');
  const [summary, setSummary] = useState<DashboardSummaryData | null>(null);
  const [recentLogs, setRecentLogs] = useState<AuditLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const canReadDashboard = canAny([
    'dashboard.sales.read',
    'dashboard.orders.read',
    'dashboard.inventory.read',
  ]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);

    const tasks: Promise<void>[] = [];
    if (canReadDashboard) {
      tasks.push(
        fetchAdminDashboardSummary(range)
          .then((data) => {
            if (active) setSummary(data);
          })
          .catch((err: unknown) => {
            if (active) {
              setError(
                err instanceof Error
                  ? err.message
                  : 'Không thể tải dữ liệu tổng quan.',
              );
            }
          }),
      );
    }

    if (can('audit_logs.read')) {
      tasks.push(
        fetchAuditLogs({ page: 1, limit: 6 })
          .then((res) => {
            if (active) setRecentLogs(res.items);
          })
          .catch(() => undefined),
      );
    }

    Promise.all(tasks).finally(() => {
      if (active) setLoading(false);
    });

    return () => {
      active = false;
    };
  }, [range, can, canReadDashboard]);

  const handleExportCsv = async () => {
    setExporting(true);
    setError(null);
    try {
      const csv = await exportAdminRevenueCsv(range);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `fawn-revenue-${range}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Không thể xuất báo cáo CSV.',
      );
    } finally {
      setExporting(false);
    }
  };

  const sales = summary?.sales ?? null;
  const orders = summary?.orders ?? null;
  const inventory = summary?.inventory ?? null;
  const topProducts = summary?.top_products ?? [];

  const revenueSeries = sales?.daily_series ?? [];
  const maxRevenue = Math.max(
    1,
    ...revenueSeries.map((point) => point.revenue),
  );
  const maxOrdersInSeries = Math.max(
    1,
    ...revenueSeries.map((point) => point.orders),
  );
  const maxTopRevenue = Math.max(1, ...topProducts.map((p) => p.revenue));

  return (
    <div className="space-y-8">
      {/* Header & Range Controls */}
      <div className="flex flex-col gap-4 border-b border-line pb-5 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="text-[11px] uppercase tracking-[0.18em] text-muted">
            FAWN FLAGSHIP 2026 · ĐIỀU HÀNH KINH DOANH
          </p>
          <h1 className="mt-1 font-headline text-2xl font-medium tracking-tight text-ink">
            Tổng quan vận hành — {user.full_name}
          </h1>
          <p className="mt-1 text-xs text-muted">
            Vai trò: <span className="font-mono text-ink">{user.roles.join(', ')}</span>
            {summary?.period ? (
              <>
                {' '}
                · Kỳ báo cáo:{' '}
                <span className="font-mono tabular-nums text-ink">
                  {summary.period.from} → {summary.period.to}
                </span>{' '}
                ({summary.period.timezone})
              </>
            ) : null}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex border border-line bg-surface">
            {RANGE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setRange(opt.value)}
                className={`px-3 py-2 text-[11px] font-medium uppercase tracking-[0.12em] transition-colors ${
                  range === opt.value
                    ? 'bg-ink text-on-ink'
                    : 'text-ink hover:bg-bg'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {can('dashboard.sales.read') && (
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={exporting}
              className="border border-ink bg-ink px-4 py-2 text-[11px] font-medium uppercase tracking-[0.14em] text-on-ink transition-colors hover:bg-muted disabled:opacity-50"
            >
              {exporting ? 'Đang xuất...' : 'Xuất CSV P&L'}
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="border border-ink bg-surface px-4 py-3 text-xs text-ink">
          {error}
        </div>
      )}

      {/* 4 KPI Cards (RBAC-filtered) */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {can('dashboard.sales.read') && (
          <div className="border border-line bg-surface p-5">
            <p className="text-[11px] uppercase tracking-[0.16em] text-muted">
              Doanh thu thuần (VND)
            </p>
            <p className="mt-3 font-mono text-2xl font-medium tabular-nums text-ink">
              {loading || !sales ? '—' : formatVnd(sales.net_revenue)}
            </p>
            <p className="mt-2 font-mono text-[11px] tabular-nums text-muted">
              Gộp: {sales ? formatVnd(sales.gross_revenue) : '—'} · Hoàn:{' '}
              {sales ? formatVnd(sales.total_refunded) : '—'}
            </p>
          </div>
        )}

        {can('dashboard.orders.read') && (
          <Link
            href="/admin/orders"
            className="border border-line bg-surface p-5 transition-colors hover:border-ink"
          >
            <p className="text-[11px] uppercase tracking-[0.16em] text-muted">
              Tổng đơn hàng
            </p>
            <p className="mt-3 font-mono text-2xl font-medium tabular-nums text-ink">
              {loading || !orders ? '—' : orders.total}
            </p>
            <p className="mt-2 font-mono text-[11px] tabular-nums text-muted">
              Chờ xác nhận: {orders?.pending_confirmation ?? 0} · Trả hàng mở:{' '}
              {orders?.pending_returns ?? 0}
            </p>
          </Link>
        )}

        {can('dashboard.sales.read') && (
          <div className="border border-line bg-surface p-5">
            <p className="text-[11px] uppercase tracking-[0.16em] text-muted">
              Giá trị đơn trung bình
            </p>
            <p className="mt-3 font-mono text-2xl font-medium tabular-nums text-ink">
              {loading || !sales ? '—' : formatVnd(sales.avg_order_value)}
            </p>
            <p className="mt-2 font-mono text-[11px] tabular-nums text-muted">
              Đơn đã thanh toán: {sales?.paid_orders_count ?? 0}
            </p>
          </div>
        )}

        {can('dashboard.inventory.read') && (
          <Link
            href="/admin/inventory"
            className="border border-line bg-surface p-5 transition-colors hover:border-ink"
          >
            <p className="text-[11px] uppercase tracking-[0.16em] text-muted">
              Cảnh báo tồn kho thấp
            </p>
            <p className="mt-3 font-mono text-2xl font-medium tabular-nums text-ink">
              {loading || !inventory ? '—' : inventory.low_stock_sku_count}
            </p>
            <p className="mt-2 font-mono text-[11px] tabular-nums text-muted">
              Hết hàng: {inventory?.out_of_stock_sku_count ?? 0} · Khả dụng:{' '}
              {inventory?.total_available ?? 0}
            </p>
          </Link>
        )}
      </section>

      {/* Chart 1 & Chart 2 */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Chart 1: Revenue & Orders Time Series */}
        {sales && (
          <section className="border border-line bg-bg p-6 lg:col-span-7">
            <div className="flex items-baseline justify-between border-b border-line pb-4">
              <div>
                <p className="text-[10px] uppercase tracking-[0.18em] text-subtle">
                  BIỂU ĐỒ 01 · DÒNG TIỀN
                </p>
                <h2 className="mt-1 font-headline text-base font-medium text-ink">
                  Doanh thu & Số đơn theo thời gian
                </h2>
              </div>
              <span className="font-mono text-[11px] tabular-nums text-muted">
                Đỉnh: {formatVnd(maxRevenue)}
              </span>
            </div>

            {revenueSeries.length === 0 ? (
              <p className="py-12 text-center text-xs text-muted">
                Chưa có dữ liệu doanh thu trong kỳ này.
              </p>
            ) : (
              <div className="mt-5">
                <svg
                  viewBox="0 0 640 210"
                  className="h-52 w-full"
                  role="img"
                  aria-label="Biểu đồ doanh thu và số đơn theo thời gian"
                >
                  <line
                    x1="0"
                    y1="176"
                    x2="640"
                    y2="176"
                    stroke="rgba(14,14,14,0.14)"
                    strokeWidth="1"
                  />
                  <line
                    x1="0"
                    y1="92"
                    x2="640"
                    y2="92"
                    stroke="rgba(14,14,14,0.08)"
                    strokeDasharray="3 3"
                    strokeWidth="1"
                  />
                  {revenueSeries.map((pt, idx) => {
                    const count = revenueSeries.length;
                    const slot = 640 / Math.max(1, count);
                    const barWidth = Math.max(4, Math.min(28, slot * 0.62));
                    const x = idx * slot + (slot - barWidth) / 2;
                    const barHeight = Math.round((pt.revenue / maxRevenue) * 156);
                    const y = 176 - barHeight;
                    const showLabel =
                      count <= 12 ||
                      idx === 0 ||
                      idx === count - 1 ||
                      idx % Math.ceil(count / 6) === 0;
                    return (
                      <g key={pt.bucket}>
                        <title>
                          {`${pt.bucket}: ${formatVnd(pt.revenue)} (${pt.orders} đơn)`}
                        </title>
                        <rect
                          x={x}
                          y={y}
                          width={barWidth}
                          height={Math.max(2, barHeight)}
                          fill={pt.revenue > 0 ? '#0e0e0e' : '#e6e3dd'}
                        />
                        {showLabel && (
                          <text
                            x={x + barWidth / 2}
                            y="196"
                            textAnchor="middle"
                            fontSize="9"
                            fill="#6e6c68"
                          >
                            {pt.bucket.slice(-5)}
                          </text>
                        )}
                      </g>
                    );
                  })}
                  {/* Orders trendline */}
                  {revenueSeries.length > 1 && (
                    <polyline
                      fill="none"
                      stroke="#55534e"
                      strokeWidth="1.5"
                      points={revenueSeries
                        .map((pt, idx) => {
                          const slot = 640 / revenueSeries.length;
                          const cx = idx * slot + slot / 2;
                          const cy =
                            176 - Math.round((pt.orders / maxOrdersInSeries) * 140);
                          return `${cx},${cy}`;
                        })
                        .join(' ')}
                    />
                  )}
                </svg>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3 text-[11px] text-muted">
                  <div className="flex items-center gap-4">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="inline-block h-2.5 w-2.5 bg-ink" />
                      Doanh thu (cột)
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="inline-block h-0.5 w-4 bg-muted" />
                      Số đơn (đường)
                    </span>
                  </div>
                  <div className="flex items-center gap-4 font-mono tabular-nums">
                    {sales.payment_methods.map((pm) => (
                      <span key={pm.method} className="text-ink">
                        {pm.method}: {formatVnd(pm.amount)} ({pm.orders})
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </section>
        )}

        {/* Chart 2: Order Status & Payment Distribution */}
        {orders && (
          <section
            className={`border border-line bg-bg p-6 ${
              sales ? 'lg:col-span-5' : 'lg:col-span-12'
            }`}
          >
            <div className="border-b border-line pb-4">
              <p className="text-[10px] uppercase tracking-[0.18em] text-subtle">
                BIỂU ĐỒ 02 · PHÂN BỔ TRẠNG THÁI
              </p>
              <h2 className="mt-1 font-headline text-base font-medium text-ink">
                Cơ cấu Trạng thái Đơn hàng & Thanh toán
              </h2>
            </div>

            <div className="mt-5 space-y-3">
              {ORDER_STATUS_META.map((item) => {
                const count = Number(orders[item.key] ?? 0);
                const pct =
                  orders.total > 0 ? Math.round((count / orders.total) * 100) : 0;
                return (
                  <div key={item.key} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-ink">{item.label}</span>
                      <span className="font-mono tabular-nums text-muted">
                        {count} ({pct}%)
                      </span>
                    </div>
                    <div className="h-2 w-full bg-surface">
                      <div
                        className="h-2 bg-ink"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            {orders.payment_status_breakdown.length > 0 && (
              <div className="mt-5 border-t border-line pt-4">
                <p className="mb-2 text-[10px] uppercase tracking-[0.16em] text-subtle">
                  Trục thanh toán (payment_status)
                </p>
                <div className="flex flex-wrap gap-2">
                  {orders.payment_status_breakdown.map((p) => (
                    <span
                      key={p.status}
                      className="border border-line bg-surface px-2.5 py-1 font-mono text-[11px] tabular-nums text-ink"
                    >
                      {p.status}: {p.count}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}
      </div>

      {/* Chart 3: Top Selling SKUs & Low Stock Alerts */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {can('dashboard.sales.read') && (
          <section className="border border-line bg-bg p-6 lg:col-span-6">
            <div className="border-b border-line pb-4">
              <p className="text-[10px] uppercase tracking-[0.18em] text-subtle">
                BIỂU ĐỒ 03A · HIỆU SUẤT SẢN PHẨM
              </p>
              <h2 className="mt-1 font-headline text-base font-medium text-ink">
                Top SKU bán chạy trong kỳ
              </h2>
            </div>

            {topProducts.length === 0 ? (
              <p className="py-8 text-xs text-muted">
                Chưa có đơn hàng phát sinh trong kỳ báo cáo.
              </p>
            ) : (
              <div className="mt-4 space-y-3.5">
                {topProducts.map((item) => {
                  const pct = Math.max(
                    4,
                    Math.round((item.revenue / maxTopRevenue) * 100),
                  );
                  return (
                    <div key={item.variant_id} className="space-y-1">
                      <div className="flex items-baseline justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <p className="truncate font-medium text-ink">
                            {item.product_name}
                          </p>
                          <p className="font-mono text-[11px] text-muted">
                            {item.sku} · {item.variant_label}
                          </p>
                        </div>
                        <div className="shrink-0 text-right font-mono tabular-nums">
                          <p className="text-xs font-medium text-ink">
                            {formatVnd(item.revenue)}
                          </p>
                          <p className="text-[11px] text-muted">
                            {item.units_sold} sp
                          </p>
                        </div>
                      </div>
                      <div className="h-1.5 w-full bg-surface">
                        <div className="h-1.5 bg-ink" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {inventory && (
          <section className="border border-line bg-bg p-6 lg:col-span-6">
            <div className="flex items-baseline justify-between border-b border-line pb-4">
              <div>
                <p className="text-[10px] uppercase tracking-[0.18em] text-subtle">
                  BIỂU ĐỒ 03B · CẢNH BÁO TỒN KHO
                </p>
                <h2 className="mt-1 font-headline text-base font-medium text-ink">
                  SKU sắp hết / Hết hàng
                </h2>
              </div>
              <Link
                href="/admin/inventory"
                className="text-[11px] uppercase tracking-[0.14em] text-muted underline underline-offset-4 hover:text-ink"
              >
                Vào kho hàng
              </Link>
            </div>

            <div className="mt-4 grid grid-cols-3 gap-3 border-b border-line pb-4 font-mono text-xs tabular-nums">
              <div className="bg-surface p-3">
                <p className="text-[10px] uppercase text-muted">On-hand</p>
                <p className="mt-1 text-base font-medium text-ink">
                  {inventory.total_on_hand}
                </p>
              </div>
              <div className="bg-surface p-3">
                <p className="text-[10px] uppercase text-muted">Reserved</p>
                <p className="mt-1 text-base font-medium text-ink">
                  {inventory.total_reserved}
                </p>
              </div>
              <div className="bg-surface p-3">
                <p className="text-[10px] uppercase text-muted">Available</p>
                <p className="mt-1 text-base font-medium text-ink">
                  {inventory.total_available}
                </p>
              </div>
            </div>

            {inventory.low_stock_alerts.length === 0 ? (
              <p className="py-8 text-xs text-muted">
                Tất cả SKU đều đang trên ngưỡng tồn kho an toàn.
              </p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-line text-[10px] uppercase tracking-[0.12em] text-muted">
                    <tr>
                      <th className="py-2 pr-3 font-medium">SKU</th>
                      <th className="py-2 pr-3 font-medium">Sản phẩm</th>
                      <th className="py-2 pr-3 text-right font-medium">Khả dụng</th>
                      <th className="py-2 text-right font-medium">Ngưỡng</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {inventory.low_stock_alerts.map((row) => (
                      <tr key={row.inventory_item_id}>
                        <td className="py-2.5 pr-3 font-mono text-[11px] text-ink">
                          {row.sku}
                        </td>
                        <td className="py-2.5 pr-3 text-ink">
                          <span className="block truncate max-w-[180px]">
                            {row.product_name}
                          </span>
                          <span className="text-[11px] text-muted">
                            {row.variant_label}
                          </span>
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-ink">
                          {row.available_qty}
                        </td>
                        <td className="py-2.5 text-right font-mono tabular-nums text-muted">
                          {row.low_stock_threshold}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}
      </div>

      {/* Recent Audit Logs */}
      {can('audit_logs.read') && (
        <section className="border border-line bg-bg">
          <div className="flex items-center justify-between border-b border-line px-5 py-4">
            <h2 className="font-headline text-base font-medium text-ink">
              Nhật ký thao tác gần nhất
            </h2>
            <Link
              href="/admin/audit-logs"
              className="text-xs uppercase tracking-[0.14em] text-muted underline underline-offset-4 hover:text-ink"
            >
              Xem toàn bộ
            </Link>
          </div>
          {recentLogs.length === 0 ? (
            <p className="px-5 py-6 text-xs text-muted">
              Chưa có bản ghi nhật ký nào.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-line bg-surface text-[11px] uppercase tracking-[0.12em] text-muted">
                  <tr>
                    <th className="px-4 py-3 font-medium">Thời gian</th>
                    <th className="px-4 py-3 font-medium">Nhân sự</th>
                    <th className="px-4 py-3 font-medium">Hành động</th>
                    <th className="px-4 py-3 font-medium">Đối tượng</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {recentLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-surface/60">
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-[11px] tabular-nums text-muted">
                        {new Date(log.created_at).toLocaleString('vi-VN')}
                      </td>
                      <td className="px-4 py-3">
                        <span className="font-medium text-ink">
                          {log.actor_email ?? 'SYSTEM'}
                        </span>
                        <span className="ml-2 font-mono text-[10px] text-muted">
                          {log.actor_role}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-ink">
                        {log.action}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-muted">
                        {log.entity_type} · {log.entity_id.slice(0, 14)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
