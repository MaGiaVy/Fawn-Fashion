'use client';

import { useCallback, useEffect, useState } from 'react';
import { useAdminAuth } from '@/components/admin/AdminShell';
import { formatVnd } from '@/lib/admin-api';
import {
  cancelAdminOrder,
  confirmAdminOrder,
  createAdminShipment,
  fetchAdminOrderById,
  fetchAdminOrders,
  fetchAdminShipments,
  packAdminOrder,
  restockReturnedShipment,
  syncAdminShipmentGhn,
  type AdminOrder,
  type AdminShipment,
} from '@/lib/admin-ops-api';

const ORDER_STATUS_OPTIONS = [
  'PENDING_PAYMENT',
  'PENDING_CONFIRMATION',
  'CONFIRMED',
  'PACKING',
  'DELIVERED',
  'COMPLETED',
  'CANCELLED',
] as const;

const PAYMENT_STATUS_OPTIONS = [
  'UNPAID',
  'PENDING',
  'PAID',
  'FAILED',
  'EXPIRED',
  'REFUND_PENDING',
  'PARTIALLY_REFUNDED',
  'REFUNDED',
] as const;

const SHIPMENT_STATUS_OPTIONS = [
  'NOT_CREATED',
  'READY_TO_PICK',
  'PICKING',
  'PICKED_UP',
  'IN_TRANSIT',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'DELIVERY_FAILED',
  'RETURNING',
  'RETURNED',
  'CANCELLED',
] as const;

export default function AdminOrdersPage() {
  const { can } = useAdminAuth();
  const [tab, setTab] = useState<'orders' | 'shipments'>(
    can('orders.read') ? 'orders' : 'shipments',
  );

  // Orders filters (4 axes)
  const [q, setQ] = useState('');
  const [orderStatus, setOrderStatus] = useState('');
  const [paymentStatus, setPaymentStatus] = useState('');
  const [shipmentStatus, setShipmentStatus] = useState('');

  const [orders, setOrders] = useState<AdminOrder[]>([]);
  const [shipments, setShipments] = useState<AdminShipment[]>([]);
  const [pendingRestockOnly, setPendingRestockOnly] = useState(false);

  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Drawers & Modals
  const [snapshotOrder, setSnapshotOrder] = useState<AdminOrder | null>(null);
  const [cancelTarget, setCancelTarget] = useState<AdminOrder | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [restockTarget, setRestockTarget] = useState<{
    shipment: AdminShipment;
    order: AdminOrder;
    rows: Array<{
      sku_id: string;
      sku: string;
      ordered_qty: number;
      restock_qty: number;
      damaged_qty: number;
    }>;
  } | null>(null);
  const [restockNote, setRestockNote] = useState('');

  const loadOrders = useCallback(async () => {
    if (!can('orders.read')) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAdminOrders({
        q: q.trim() || undefined,
        order_status: orderStatus || undefined,
        payment_status: paymentStatus || undefined,
        shipment_status: shipmentStatus || undefined,
        page: 1,
        limit: 40,
      });
      setOrders(res.items);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Không thể tải danh sách đơn hàng.',
      );
    } finally {
      setLoading(false);
    }
  }, [can, q, orderStatus, paymentStatus, shipmentStatus]);

  const loadShipments = useCallback(async () => {
    if (!can('shipments.read')) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAdminShipments({
        pending_restock: pendingRestockOnly ? true : undefined,
        page: 1,
        limit: 40,
      });
      setShipments(res.items);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Không thể tải danh sách vận đơn.',
      );
    } finally {
      setLoading(false);
    }
  }, [can, pendingRestockOnly]);

  useEffect(() => {
    if (tab === 'orders') {
      void loadOrders();
    } else {
      void loadShipments();
    }
  }, [tab, loadOrders, loadShipments]);

  const runAction = async (id: string, fn: () => Promise<void>, msg: string) => {
    setBusyId(id);
    setError(null);
    setFeedback(null);
    try {
      await fn();
      setFeedback(msg);
      if (tab === 'orders') {
        await loadOrders();
      } else {
        await loadShipments();
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Thao tác thất bại.');
    } finally {
      setBusyId(null);
    }
  };

  const handleCancelSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelTarget) return;
    const trimmed = cancelReason.trim();
    if (trimmed.length < 10) {
      setError('Lý do hủy đơn của Admin bắt buộc tối thiểu 10 ký tự.');
      return;
    }
    await runAction(
      cancelTarget.id,
      async () => {
        await cancelAdminOrder(cancelTarget.id, trimmed);
        setCancelTarget(null);
        setCancelReason('');
      },
      `Đã hủy đơn ${cancelTarget.order_code} và hoàn kho/coupon theo quy định.`,
    );
  };

  const openRestockModal = async (shipment: AdminShipment) => {
    setBusyId(shipment.id);
    setError(null);
    try {
      const order = await fetchAdminOrderById(shipment.order_id);
      setRestockTarget({
        shipment,
        order,
        rows: order.items.map((it) => ({
          sku_id: it.variant_id,
          sku: it.sku_snapshot,
          ordered_qty: it.quantity,
          restock_qty: it.quantity,
          damaged_qty: 0,
        })),
      });
      setRestockNote('');
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : 'Không thể tải chi tiết đơn để nhập lại kho.',
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleRestockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restockTarget) return;
    for (const row of restockTarget.rows) {
      if (row.restock_qty + row.damaged_qty !== row.ordered_qty) {
        setError(
          `SKU ${row.sku}: tổng nhập lại + hư hỏng phải bằng ${row.ordered_qty}.`,
        );
        return;
      }
    }
    await runAction(
      restockTarget.shipment.id,
      async () => {
        await restockReturnedShipment(restockTarget.shipment.id, {
          items: restockTarget.rows.map((r) => ({
            sku_id: r.sku_id,
            restock_qty: r.restock_qty,
            damaged_qty: r.damaged_qty,
          })),
          note: restockNote.trim() || undefined,
        });
        setRestockTarget(null);
      },
      `Đã xác nhận nhập lại kho cho vận đơn hoàn ${restockTarget.shipment.tracking_code}.`,
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 border-b border-line pb-5 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="text-[11px] uppercase tracking-[0.18em] text-muted">
            FAWN ADMIN 2026 · VẬN HÀNH ĐƠN HÀNG 4 TRỤC & GHN
          </p>
          <h1 className="mt-1 font-headline text-2xl font-medium tracking-tight text-ink">
            Đơn hàng & Vận chuyển
          </h1>
        </div>

        <div className="inline-flex border border-line bg-surface">
          {can('orders.read') && (
            <button
              type="button"
              onClick={() => setTab('orders')}
              className={`px-3.5 py-2 text-[11px] font-medium uppercase tracking-[0.12em] ${
                tab === 'orders' ? 'bg-ink text-on-ink' : 'text-ink hover:bg-bg'
              }`}
            >
              Đơn hàng (4 trục)
            </button>
          )}
          {can('shipments.read') && (
            <button
              type="button"
              onClick={() => setTab('shipments')}
              className={`px-3.5 py-2 text-[11px] font-medium uppercase tracking-[0.12em] ${
                tab === 'shipments'
                  ? 'bg-ink text-on-ink'
                  : 'text-ink hover:bg-bg'
              }`}
            >
              Vận đơn GHN
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div className="border border-ink bg-surface px-4 py-3 text-xs text-ink">
          {feedback}
        </div>
      )}
      {error && (
        <div className="border border-ink bg-bg px-4 py-3 text-xs font-medium text-ink">
          Lỗi: {error}
        </div>
      )}

      {tab === 'orders' ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 border border-line bg-surface p-4 md:grid-cols-5">
            <input
              type="text"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Mã đơn ORD-..., tên khách..."
              className="border border-line bg-bg px-3 py-2 text-xs text-ink focus:border-ink focus:outline-none"
            />
            <select
              value={orderStatus}
              onChange={(e) => setOrderStatus(e.target.value)}
              className="border border-line bg-bg px-3 py-2 text-xs text-ink focus:border-ink focus:outline-none"
            >
              <option value="">Trục Đơn hàng (tất cả)</option>
              {ORDER_STATUS_OPTIONS.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
            <select
              value={paymentStatus}
              onChange={(e) => setPaymentStatus(e.target.value)}
              className="border border-line bg-bg px-3 py-2 text-xs text-ink focus:border-ink focus:outline-none"
            >
              <option value="">Trục Thanh toán (tất cả)</option>
              {PAYMENT_STATUS_OPTIONS.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
            <select
              value={shipmentStatus}
              onChange={(e) => setShipmentStatus(e.target.value)}
              className="border border-line bg-bg px-3 py-2 text-xs text-ink focus:border-ink focus:outline-none"
            >
              <option value="">Trục Vận chuyển (tất cả)</option>
              {SHIPMENT_STATUS_OPTIONS.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => void loadOrders()}
              className="border border-ink bg-ink px-3 py-2 text-[11px] uppercase tracking-[0.12em] text-on-ink"
            >
              Lọc đơn
            </button>
          </div>

          <div className="overflow-x-auto border border-line bg-bg">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line bg-surface text-[10px] uppercase tracking-[0.14em] text-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">Mã đơn / Thời gian</th>
                  <th className="px-4 py-3 font-medium">Người nhận</th>
                  <th className="px-4 py-3 text-right font-medium">Tổng tiền</th>
                  <th className="px-4 py-3 font-medium">4 Trục trạng thái</th>
                  <th className="px-4 py-3 text-right font-medium">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {loading ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-muted">
                      Đang tải đơn hàng...
                    </td>
                  </tr>
                ) : orders.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-muted">
                      Không có đơn hàng phù hợp bộ lọc.
                    </td>
                  </tr>
                ) : (
                  orders.map((order) => (
                    <tr key={order.id} className="hover:bg-surface/60">
                      <td className="px-4 py-3">
                        <p className="font-mono text-[11px] font-medium text-ink">
                          {order.order_code}
                        </p>
                        <p className="font-mono text-[10px] tabular-nums text-muted">
                          {new Date(order.created_at).toLocaleString('vi-VN')} ·{' '}
                          {order.payment_method}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-medium text-ink">
                          {order.shipping_address_snapshot.recipient_name}
                        </p>
                        <p className="font-mono text-[11px] text-muted">
                          {order.shipping_address_snapshot.recipient_phone}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-medium tabular-nums text-ink">
                        {formatVnd(order.grand_total)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1 font-mono text-[10px]">
                          <span className="border border-ink bg-ink px-1.5 py-0.5 text-on-ink">
                            ORD:{order.order_status}
                          </span>
                          <span className="border border-line bg-surface px-1.5 py-0.5 text-ink">
                            PAY:{order.payment_status}
                          </span>
                          <span className="border border-line bg-bg px-1.5 py-0.5 text-muted">
                            SHP:{order.shipment_status}
                          </span>
                          {order.return_status !== 'NONE' && (
                            <span className="border border-ink bg-surface px-1.5 py-0.5 text-ink">
                              RET:{order.return_status}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex flex-wrap justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSnapshotOrder(order)}
                            className="border border-line bg-bg px-2.5 py-1 text-[10px] uppercase tracking-[0.1em] text-ink hover:border-ink"
                          >
                            Snapshot
                          </button>
                          {can('orders.confirm') &&
                            order.order_status === 'PENDING_CONFIRMATION' && (
                              <button
                                type="button"
                                disabled={busyId === order.id}
                                onClick={() =>
                                  void runAction(
                                    order.id,
                                    async () => {
                                      await confirmAdminOrder(order.id);
                                    },
                                    `Đã xác nhận đơn ${order.order_code}.`,
                                  )
                                }
                                className="border border-ink bg-ink px-2.5 py-1 text-[10px] uppercase tracking-[0.1em] text-on-ink"
                              >
                                Xác nhận
                              </button>
                            )}
                          {can('orders.process') &&
                            order.order_status === 'CONFIRMED' && (
                              <button
                                type="button"
                                disabled={busyId === order.id}
                                onClick={() =>
                                  void runAction(
                                    order.id,
                                    async () => {
                                      await packAdminOrder(order.id);
                                    },
                                    `Đã chuyển đơn ${order.order_code} sang PACKING.`,
                                  )
                                }
                                className="border border-ink bg-ink px-2.5 py-1 text-[10px] uppercase tracking-[0.1em] text-on-ink"
                              >
                                Đóng gói
                              </button>
                            )}
                          {can('shipments.manage') &&
                            order.shipment_status === 'NOT_CREATED' &&
                            (order.order_status === 'CONFIRMED' ||
                              order.order_status === 'PACKING') && (
                              <button
                                type="button"
                                disabled={busyId === order.id}
                                onClick={() =>
                                  void runAction(
                                    order.id,
                                    async () => {
                                      await createAdminShipment({
                                        order_id: order.id,
                                      });
                                    },
                                    `Đã tạo vận đơn GHN cho ${order.order_code}.`,
                                  )
                                }
                                className="border border-line bg-surface px-2.5 py-1 text-[10px] uppercase tracking-[0.1em] text-ink hover:border-ink"
                              >
                                Tạo GHN
                              </button>
                            )}
                          {can('orders.cancel') &&
                            order.order_status !== 'CANCELLED' &&
                            order.order_status !== 'DELIVERED' &&
                            order.order_status !== 'COMPLETED' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setCancelTarget(order);
                                  setCancelReason('');
                                }}
                                className="border border-line bg-bg px-2.5 py-1 text-[10px] uppercase tracking-[0.1em] text-muted hover:border-ink hover:text-ink"
                              >
                                Hủy đơn
                              </button>
                            )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex items-center gap-3 border border-line bg-surface p-4">
            <label className="inline-flex items-center gap-2 text-xs text-ink">
              <input
                type="checkbox"
                checked={pendingRestockOnly}
                onChange={(e) => setPendingRestockOnly(e.target.checked)}
              />
              Chỉ vận đơn hoàn chờ nhập lại kho
            </label>
            <button
              type="button"
              onClick={() => void loadShipments()}
              className="ml-auto border border-line bg-bg px-3 py-2 text-[11px] uppercase tracking-[0.12em] text-ink hover:border-ink"
            >
              Tải lại vận đơn
            </button>
          </div>

          <div className="overflow-x-auto border border-line bg-bg">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line bg-surface text-[10px] uppercase tracking-[0.14em] text-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">Mã vận đơn GHN</th>
                  <th className="px-4 py-3 font-medium">Mã đơn</th>
                  <th className="px-4 py-3 font-medium">Trạng thái</th>
                  <th className="px-4 py-3 text-right font-medium">Thu hộ COD</th>
                  <th className="px-4 py-3 font-medium">Đồng bộ gần nhất</th>
                  <th className="px-4 py-3 text-right font-medium">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-muted">
                      Đang tải vận đơn...
                    </td>
                  </tr>
                ) : shipments.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-muted">
                      Chưa có vận đơn nào.
                    </td>
                  </tr>
                ) : (
                  shipments.map((s) => (
                    <tr key={s.id}>
                      <td className="px-4 py-3 font-mono text-[11px] font-medium text-ink">
                        {s.tracking_code}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-muted">
                        {s.order_code ?? s.order_id.slice(0, 12)}
                      </td>
                      <td className="px-4 py-3 font-mono text-[10px] uppercase">
                        <span className="border border-line bg-surface px-2 py-0.5 text-ink">
                          {s.status}
                        </span>
                        {s.pending_warehouse_restock && (
                          <span className="ml-1.5 border border-ink bg-ink px-1.5 py-0.5 text-on-ink">
                            CHỜ NHẬP KHO
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-ink">
                        {formatVnd(s.cod_amount)}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] tabular-nums text-muted">
                        {new Date(s.last_synced_at).toLocaleString('vi-VN')}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex gap-1.5">
                          {can('shipments.manage') && (
                            <button
                              type="button"
                              disabled={busyId === s.id}
                              onClick={() =>
                                void runAction(
                                  s.id,
                                  async () => {
                                    await syncAdminShipmentGhn(
                                      s.id,
                                      'Manual sync from Admin Operations',
                                    );
                                  },
                                  `Đã đồng bộ trạng thái GHN cho ${s.tracking_code}.`,
                                )
                              }
                              className="border border-line bg-bg px-2.5 py-1 text-[10px] uppercase tracking-[0.1em] text-ink hover:border-ink"
                            >
                              Đồng bộ GHN
                            </button>
                          )}
                          {can('inventory.restock') &&
                            s.status === 'RETURNED' &&
                            s.pending_warehouse_restock && (
                              <button
                                type="button"
                                disabled={busyId === s.id}
                                onClick={() => void openRestockModal(s)}
                                className="border border-ink bg-ink px-2.5 py-1 text-[10px] uppercase tracking-[0.1em] text-on-ink"
                              >
                                Nhập lại kho
                              </button>
                            )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Drawer: Order Snapshot */}
      {snapshotOrder && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-ink/40"
          role="dialog"
          aria-modal="true"
          onClick={() => setSnapshotOrder(null)}
        >
          <div
            className="h-full w-full max-w-xl overflow-y-auto border-l border-ink bg-bg p-6 space-y-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between border-b border-line pb-4">
              <div>
                <p className="text-[10px] uppercase tracking-[0.16em] text-subtle">
                  ORDER SNAPSHOT BẤT BIẾN
                </p>
                <h2 className="mt-1 font-mono text-lg font-medium text-ink">
                  {snapshotOrder.order_code}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setSnapshotOrder(null)}
                className="border border-line px-2.5 py-1 font-mono text-xs text-ink"
              >
                Đóng
              </button>
            </div>

            <div className="border border-line bg-surface p-4 text-xs space-y-1">
              <p className="font-medium text-ink">
                {snapshotOrder.shipping_address_snapshot.recipient_name} ·{' '}
                {snapshotOrder.shipping_address_snapshot.recipient_phone}
              </p>
              <p className="text-muted">
                {snapshotOrder.shipping_address_snapshot.street_address},{' '}
                {snapshotOrder.shipping_address_snapshot.ward_name},{' '}
                {snapshotOrder.shipping_address_snapshot.province_name}
              </p>
            </div>

            <div className="divide-y divide-line border border-line">
              {snapshotOrder.items.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-3 p-3 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-ink">
                      {item.product_name_snapshot}
                    </p>
                    <p className="font-mono text-[11px] text-muted">
                      {item.sku_snapshot} · {item.variant_label_snapshot} ×{' '}
                      {item.quantity}
                    </p>
                  </div>
                  <p className="shrink-0 font-mono tabular-nums text-ink">
                    {formatVnd(item.line_total)}
                  </p>
                </div>
              ))}
            </div>

            <div className="space-y-1.5 border-t border-line pt-4 font-mono text-xs tabular-nums">
              <div className="flex justify-between text-muted">
                <span>Tạm tính</span>
                <span>{formatVnd(snapshotOrder.subtotal_amount)}</span>
              </div>
              <div className="flex justify-between text-muted">
                <span>Giảm giá sản phẩm</span>
                <span>-{formatVnd(snapshotOrder.product_discount_amount)}</span>
              </div>
              <div className="flex justify-between text-muted">
                <span>Phí vận chuyển</span>
                <span>{formatVnd(snapshotOrder.shipping_fee)}</span>
              </div>
              <div className="flex justify-between border-t border-line pt-2 text-sm font-medium text-ink">
                <span>Tổng thanh toán</span>
                <span>{formatVnd(snapshotOrder.grand_total)}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Cancel Order (reason >= 10 chars) */}
      {cancelTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleCancelSubmit}
            className="w-full max-w-md border border-ink bg-bg p-6 space-y-4"
          >
            <h2 className="font-headline text-lg font-medium text-ink">
              Hủy đơn hàng — {cancelTarget.order_code}
            </h2>
            <p className="text-xs text-muted">
              Nhập lý do hủy đơn bắt buộc (tối thiểu 10 ký tự). Thao tác sẽ ghi `audit_logs` và hoàn kho tự động.
            </p>
            <textarea
              rows={3}
              required
              minLength={10}
              maxLength={500}
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="Ví dụ: Khách yêu cầu hủy qua hotline CSKH trước khi bàn giao GHN..."
              className="w-full border border-line bg-surface px-3 py-2 text-xs text-ink focus:border-ink focus:outline-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                className="border border-line bg-bg px-4 py-2 text-xs uppercase tracking-[0.12em] text-ink"
              >
                Đóng
              </button>
              <button
                type="submit"
                disabled={busyId === cancelTarget.id}
                className="border border-ink bg-ink px-4 py-2 text-xs uppercase tracking-[0.12em] text-on-ink"
              >
                Xác nhận hủy đơn
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Restock Returned Shipment */}
      {restockTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleRestockSubmit}
            className="w-full max-w-lg border border-ink bg-bg p-6 space-y-4"
          >
            <h2 className="font-headline text-lg font-medium text-ink">
              Nhập lại kho hàng hoàn — {restockTarget.shipment.tracking_code}
            </h2>
            <div className="space-y-3">
              {restockTarget.rows.map((row, idx) => (
                <div
                  key={row.sku_id}
                  className="grid grid-cols-3 items-center gap-3 border border-line bg-surface p-3 text-xs"
                >
                  <div>
                    <p className="font-mono font-medium text-ink">{row.sku}</p>
                    <p className="text-[11px] text-muted">
                      SL đơn: {row.ordered_qty}
                    </p>
                  </div>
                  <label className="text-[11px] text-muted">
                    Nhập kho (RESELLABLE)
                    <input
                      type="number"
                      min={0}
                      max={row.ordered_qty}
                      value={row.restock_qty}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setRestockTarget((prev) =>
                          prev
                            ? {
                                ...prev,
                                rows: prev.rows.map((r, i) =>
                                  i === idx
                                    ? {
                                        ...r,
                                        restock_qty: val,
                                        damaged_qty: Math.max(
                                          0,
                                          r.ordered_qty - val,
                                        ),
                                      }
                                    : r,
                                ),
                              }
                            : null,
                        );
                      }}
                      className="mt-1 w-full border border-line bg-bg px-2 py-1 font-mono tabular-nums text-ink"
                    />
                  </label>
                  <label className="text-[11px] text-muted">
                    Hư hỏng (DAMAGED)
                    <input
                      type="number"
                      min={0}
                      max={row.ordered_qty}
                      value={row.damaged_qty}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setRestockTarget((prev) =>
                          prev
                            ? {
                                ...prev,
                                rows: prev.rows.map((r, i) =>
                                  i === idx ? { ...r, damaged_qty: val } : r,
                                ),
                              }
                            : null,
                        );
                      }}
                      className="mt-1 w-full border border-line bg-bg px-2 py-1 font-mono tabular-nums text-ink"
                    />
                  </label>
                </div>
              ))}
            </div>
            <input
              type="text"
              value={restockNote}
              onChange={(e) => setRestockNote(e.target.value)}
              placeholder="Ghi chú kiểm nhận kho (tùy chọn)"
              className="w-full border border-line bg-surface px-3 py-2 text-xs text-ink"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRestockTarget(null)}
                className="border border-line bg-bg px-4 py-2 text-xs uppercase tracking-[0.12em] text-ink"
              >
                Đóng
              </button>
              <button
                type="submit"
                disabled={busyId === restockTarget.shipment.id}
                className="border border-ink bg-ink px-4 py-2 text-xs uppercase tracking-[0.12em] text-on-ink"
              >
                Xác nhận nhập kho
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
