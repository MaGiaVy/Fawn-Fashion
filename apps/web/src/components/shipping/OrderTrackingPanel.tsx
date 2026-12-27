'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { fetchMyOrdersRequest, type OrderData } from '@/lib/orders-api';
import {
  fetchOrderTrackingRequest,
  type OrderTrackingData,
} from '@/lib/shipping-api';
import { formatVnd } from '@/lib/storefront-data';

const ORDER_STATUS_VI: Record<string, string> = {
  PENDING_PAYMENT: 'Chờ thanh toán',
  PENDING_CONFIRMATION: 'Chờ xác nhận (COD)',
  CONFIRMED: 'Đã xác nhận',
  PACKING: 'Đang đóng gói',
  DELIVERED: 'Đã giao hàng',
  COMPLETED: 'Hoàn tất',
  CANCELLED: 'Đã hủy',
};

const PAYMENT_STATUS_VI: Record<string, string> = {
  UNPAID: 'Chưa thanh toán',
  PENDING: 'Đang chờ thanh toán',
  PAID: 'Đã thanh toán',
  FAILED: 'Thanh toán thất bại',
  EXPIRED: 'Hết hạn',
  REFUND_PENDING: 'Chờ hoàn tiền',
  PARTIALLY_REFUNDED: 'Hoàn một phần',
  REFUNDED: 'Đã hoàn tiền',
};

const SHIPMENT_STATUS_VI: Record<string, string> = {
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

function formatDateTimeVi(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

export function OrderTrackingPanel({
  isClassic,
  orderCode,
}: {
  isClassic: boolean;
  orderCode?: string;
}) {
  const [orders, setOrders] = useState<OrderData[]>([]);
  const [loading, setLoading] = useState(!orderCode);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selectedOrderCode, setSelectedOrderCode] = useState<string | null>(
    orderCode ?? null,
  );
  const [tracking, setTracking] = useState<OrderTrackingData | null>(null);
  const [trackingLoading, setTrackingLoading] = useState(false);

  const loadOrders = useCallback(async () => {
    if (orderCode) {
      setSelectedOrderCode(orderCode);
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const list = await fetchMyOrdersRequest(1, 20);
      setOrders(list);
      if (list.length > 0) {
        setSelectedOrderCode((prev) => prev ?? list[0].order_code);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Không thể tải danh sách đơn hàng của bạn.',
      );
    } finally {
      setLoading(false);
    }
  }, [orderCode]);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  useEffect(() => {
    if (orderCode) {
      setSelectedOrderCode(orderCode);
    }
  }, [orderCode]);

  useEffect(() => {
    if (!selectedOrderCode) {
      setTracking(null);
      return;
    }
    let active = true;
    setTrackingLoading(true);
    fetchOrderTrackingRequest(selectedOrderCode)
      .then((data) => {
        if (active) setTracking(data);
      })
      .catch(() => {
        if (active) setTracking(null);
      })
      .finally(() => {
        if (active) setTrackingLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedOrderCode]);

  if (orderCode) {
    return (
      <section
        className={
          isClassic
            ? 'border border-roast/30 bg-cream p-4 sm:p-5'
            : 'border border-ink/15 bg-surface p-4 sm:p-5'
        }
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-ink/15 pb-3">
          <div>
            <p
              className={
                isClassic
                  ? 'font-mono text-[10px] uppercase tracking-wider text-primary'
                  : 'font-mono text-[10px] uppercase tracking-wider text-ink'
              }
            >
              {isClassic ? 'HÀNH TRÌNH BƯU KIỆN · GHN' : 'GHN TRACKING'}
            </p>
            <h3
              className={
                isClassic
                  ? 'mt-0.5 font-display text-lg text-roast'
                  : 'mt-0.5 font-headline text-lg text-ink'
              }
            >
              Theo dõi vận chuyển
            </h3>
          </div>
          <div className="text-right">
            <p className="font-mono text-[10px] uppercase text-subtle">
              Mã vận đơn GHN
            </p>
            <p
              className={
                isClassic
                  ? 'font-mono text-sm font-semibold text-primary'
                  : 'font-mono text-sm font-semibold text-ink'
              }
            >
              {tracking?.shipment?.tracking_code ?? 'Chưa tạo vận đơn'}
            </p>
          </div>
        </div>

        {tracking?.shipment && (
          <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 border border-ink/15 bg-bg px-3 py-2 font-mono text-[11px]">
            <span>ĐVVC: {tracking.shipment.carrier}</span>
            <span>
              Dự kiến giao: {formatDateTimeVi(tracking.shipment.expected_delivery_at)}
            </span>
            <span>Khối lượng: {tracking.shipment.weight_grams}g</span>
            {tracking.shipment.cod_amount > 0 && (
              <span className="tabular-price">
                Thu hộ COD: {formatVnd(tracking.shipment.cod_amount)}
              </span>
            )}
          </div>
        )}

        <div className="mt-4">
          {trackingLoading ? (
            <p className="font-mono text-xs text-subtle">
              Đang tải hành trình từ GHN...
            </p>
          ) : !tracking || tracking.events.length === 0 ? (
            <p className="border border-ink/15 bg-bg p-3 font-body text-xs text-muted">
              Đơn hàng đang được chuẩn bị tại kho Fawn. Mã vận đơn và các mốc hành trình GHN sẽ cập nhật ngay khi kiện hàng được bàn giao.
            </p>
          ) : (
            <ol className="space-y-3 border-l border-ink/30 pl-4">
              {[...tracking.events].reverse().map((ev, idx) => (
                <li key={ev.id} className="relative">
                  <span
                    className={`absolute -left-[21px] top-1.5 h-2.5 w-2.5 border ${
                      idx === 0
                        ? isClassic
                          ? 'border-primary bg-primary'
                          : 'border-ink bg-ink'
                        : 'border-ink/40 bg-bg'
                    }`}
                  />
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-label text-xs uppercase">
                      {SHIPMENT_STATUS_VI[ev.mapped_status] ?? ev.mapped_status}
                    </span>
                    <span className="font-mono text-[10px] text-subtle">
                      {formatDateTimeVi(ev.occurred_at)}
                    </span>
                  </div>
                  {ev.description && (
                    <p className="mt-0.5 font-body text-xs text-muted">
                      {ev.description}
                    </p>
                  )}
                  {ev.location && (
                    <p className="font-mono text-[10px] text-subtle">
                      {ev.location}
                    </p>
                  )}
                </li>
              ))}
            </ol>
          )}
        </div>
      </section>
    );
  }

  const selectedOrder =
    orders.find((o) => o.order_code === selectedOrderCode) ?? null;

  if (loading) {
    return (
      <div
        className={
          isClassic
            ? 'border-2 border-roast bg-foam p-6 font-mono text-xs text-roast'
            : 'border border-ink/15 bg-bg p-6 font-mono text-xs text-muted'
        }
      >
        Đang tải danh sách đơn hàng và vận đơn GHN...
      </div>
    );
  }

  if (errorMsg) {
    return (
      <div
        className={
          isClassic
            ? 'border border-primary bg-foam p-5 font-mono text-xs text-primary'
            : 'border border-ink bg-surface p-5 font-mono text-xs text-ink'
        }
      >
        {errorMsg}
      </div>
    );
  }

  if (orders.length === 0) {
    return (
      <section
        className={
          isClassic
            ? 'border-2 border-roast bg-foam p-6'
            : 'border border-ink/15 bg-bg p-6'
        }
      >
        <p
          className={
            isClassic
              ? 'font-label text-label-md uppercase text-primary'
              : 'font-label text-label-md uppercase text-ink'
          }
        >
          {isClassic ? 'SỔ ĐƠN HÀNG · 1968' : 'ORDER & TRACKING'}
        </p>
        <h2
          className={
            isClassic
              ? 'mt-1 font-display text-headline-md text-roast'
              : 'mt-1 font-headline text-headline-md text-ink'
          }
        >
          Chưa có đơn hàng nào
        </h2>
        <p className="mt-2 font-body text-body-md text-muted">
          Khi bạn đặt hàng, mã vận đơn GHN và hành trình giao hàng theo thời gian thực sẽ hiển thị tại đây.
        </p>
        <Link
          href={isClassic ? '/catalog?era=1968' : '/catalog'}
          className={
            isClassic
              ? 'mt-4 inline-block bg-primary px-5 py-2.5 font-label text-label-md uppercase text-on-primary'
              : 'mt-4 inline-block bg-ink px-5 py-2.5 font-label text-label-md uppercase text-on-ink'
          }
        >
          Khám phá bộ sưu tập
        </Link>
      </section>
    );
  }

  return (
    <section
      className={
        isClassic
          ? 'border-2 border-roast bg-foam p-5 sm:p-6'
          : 'border border-ink/15 bg-bg p-5 sm:p-6'
      }
    >
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-ink/15 pb-3">
        <div>
          <p
            className={
              isClassic
                ? 'font-mono text-[10px] uppercase tracking-wider text-primary'
                : 'font-mono text-[10px] uppercase tracking-wider text-ink'
            }
          >
            {isClassic
              ? 'HÀNH TRÌNH BƯU KIỆN · GHN EXPRESS'
              : 'SHIPMENT TRACKING · GHN'}
          </p>
          <h2
            className={
              isClassic
                ? 'font-display text-headline-md text-roast'
                : 'font-headline text-headline-md text-ink'
            }
          >
            Đơn hàng & Theo dõi vận đơn
          </h2>
        </div>
        <button
          type="button"
          onClick={() => void loadOrders()}
          className="border border-ink/30 px-3 py-1 font-label text-[11px] uppercase hover:border-ink"
        >
          Làm mới
        </button>
      </div>

      <div className="mt-5 grid grid-cols-1 items-start gap-5 lg:grid-cols-[280px_1fr]">
        {/* Left: Orders List */}
        <div className="min-w-0 space-y-2">
          {orders.map((order) => {
            const active = order.order_code === selectedOrderCode;
            return (
              <button
                key={order.id}
                type="button"
                onClick={() => setSelectedOrderCode(order.order_code)}
                className={`w-full border p-3.5 text-left transition-colors ${
                  active
                    ? isClassic
                      ? 'border-2 border-primary bg-cream'
                      : 'border-ink bg-surface'
                    : isClassic
                      ? 'border-roast/25 bg-foam hover:border-roast'
                      : 'border-ink/15 bg-bg hover:border-ink/40'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-semibold">
                    {order.order_code}
                  </span>
                  <span className="tabular-price font-mono text-xs font-semibold">
                    {formatVnd(order.grand_total)}
                  </span>
                </div>
                <p className="mt-1 font-mono text-[10px] uppercase text-subtle">
                  {ORDER_STATUS_VI[order.order_status] ?? order.order_status} ·{' '}
                  {SHIPMENT_STATUS_VI[order.shipment_status] ?? order.shipment_status}
                </p>
                <p className="mt-0.5 font-mono text-[10px] text-subtle">
                  {formatDateTimeVi(order.created_at)}
                </p>
              </button>
            );
          })}
        </div>

        {/* Right: Tracking Detail & Timeline */}
        {selectedOrder && (
          <div
            className={
              isClassic
                ? 'min-w-0 border border-roast/30 bg-cream p-4 sm:p-5'
                : 'min-w-0 border border-ink/15 bg-surface p-4 sm:p-5'
            }
          >
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-ink/15 pb-4">
              <div>
                <p className="font-mono text-[10px] uppercase text-subtle">
                  Mã đơn hàng
                </p>
                <div className="flex flex-wrap items-center gap-3">
                  <p className="font-mono text-base font-semibold">
                    {selectedOrder.order_code}
                  </p>
                  <Link
                    href={
                      isClassic
                        ? `/orders/${selectedOrder.order_code}?era=1968`
                        : `/orders/${selectedOrder.order_code}`
                    }
                    className={
                      isClassic
                        ? 'border border-primary px-2 py-0.5 font-label text-[10px] uppercase text-primary hover:bg-primary hover:text-on-primary'
                        : 'border border-ink px-2 py-0.5 font-label text-[10px] uppercase text-ink hover:bg-ink hover:text-on-ink'
                    }
                  >
                    Chi tiết & Trả hàng →
                  </Link>
                </div>
              </div>
              <div className="text-right">
                <p className="font-mono text-[10px] uppercase text-subtle">
                  Mã vận đơn GHN
                </p>
                <p
                  className={
                    isClassic
                      ? 'font-mono text-base font-semibold text-primary'
                      : 'font-mono text-base font-semibold text-ink'
                  }
                >
                  {tracking?.shipment?.tracking_code ?? 'Chưa tạo vận đơn'}
                </p>
              </div>
            </div>

            {/* 3 Key Axes */}
            <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <div className="border border-ink/15 bg-bg p-2.5">
                <p className="font-mono text-[10px] uppercase text-subtle">
                  Đơn hàng
                </p>
                <p className="mt-0.5 font-label text-xs uppercase">
                  {ORDER_STATUS_VI[selectedOrder.order_status] ??
                    selectedOrder.order_status}
                </p>
              </div>
              <div className="border border-ink/15 bg-bg p-2.5">
                <p className="font-mono text-[10px] uppercase text-subtle">
                  Thanh toán ({selectedOrder.payment_method})
                </p>
                <p className="mt-0.5 font-label text-xs uppercase">
                  {PAYMENT_STATUS_VI[selectedOrder.payment_status] ??
                    selectedOrder.payment_status}
                </p>
              </div>
              <div className="border border-ink/15 bg-bg p-2.5">
                <p className="font-mono text-[10px] uppercase text-subtle">
                  Vận chuyển
                </p>
                <p
                  className={
                    isClassic
                      ? 'mt-0.5 font-label text-xs uppercase text-primary'
                      : 'mt-0.5 font-label text-xs uppercase text-ink'
                  }
                >
                  {SHIPMENT_STATUS_VI[
                    tracking?.shipment_status ?? selectedOrder.shipment_status
                  ] ?? selectedOrder.shipment_status}
                </p>
              </div>
            </div>

            {/* Shipment Meta */}
            {tracking?.shipment && (
              <div className="mt-4 flex flex-wrap gap-x-6 gap-y-1.5 border border-ink/15 bg-bg px-3.5 py-2.5 font-mono text-[11px]">
                <span>ĐVVC: {tracking.shipment.carrier}</span>
                <span>
                  Dự kiến giao:{' '}
                  {formatDateTimeVi(tracking.shipment.expected_delivery_at)}
                </span>
                <span>Khối lượng: {tracking.shipment.weight_grams}g</span>
                {tracking.shipment.cod_amount > 0 && (
                  <span className="tabular-price">
                    Thu hộ COD: {formatVnd(tracking.shipment.cod_amount)}
                  </span>
                )}
              </div>
            )}

            {/* Chronological Tracking Timeline */}
            <div className="mt-5">
              <h3 className="font-label text-label-md uppercase">
                Hành trình vận đơn
              </h3>
              {trackingLoading ? (
                <p className="mt-2 font-mono text-xs text-subtle">
                  Đang tải hành trình từ GHN...
                </p>
              ) : !tracking || tracking.events.length === 0 ? (
                <p className="mt-2 border border-ink/15 bg-bg p-3 font-body text-xs text-muted">
                  Đơn hàng đang được chuẩn bị tại kho Fawn. Mã vận đơn và các mốc hành trình GHN sẽ cập nhật ngay khi kiện hàng được bàn giao.
                </p>
              ) : (
                <ol className="mt-3 space-y-3 border-l border-ink/30 pl-4">
                  {[...tracking.events].reverse().map((ev, idx) => (
                    <li key={ev.id} className="relative">
                      <span
                        className={`absolute -left-[21px] top-1.5 h-2.5 w-2.5 border ${
                          idx === 0
                            ? isClassic
                              ? 'border-primary bg-primary'
                              : 'border-ink bg-ink'
                            : 'border-ink/40 bg-bg'
                        }`}
                      />
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <span className="font-label text-xs uppercase">
                          {SHIPMENT_STATUS_VI[ev.mapped_status] ?? ev.mapped_status}
                        </span>
                        <span className="font-mono text-[10px] text-subtle">
                          {formatDateTimeVi(ev.occurred_at)}
                        </span>
                      </div>
                      {ev.description && (
                        <p className="mt-0.5 font-body text-xs text-muted">
                          {ev.description}
                        </p>
                      )}
                      {ev.location && (
                        <p className="font-mono text-[10px] text-subtle">
                          {ev.location}
                        </p>
                      )}
                    </li>
                  ))}
                </ol>
              )}
            </div>

            {/* Ordered Items Snapshot (True fabric color 100%) */}
            <div className="mt-5 border-t border-ink/15 pt-4">
              <p className="font-label text-xs uppercase text-subtle">
                Sản phẩm trong đơn ({selectedOrder.items.length})
              </p>
              <div className="mt-2 space-y-2">
                {selectedOrder.items.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center gap-3 border border-ink/10 bg-bg p-2.5"
                  >
                    <img
                      src={item.image_url_snapshot || '/images/look_blazer_sand.jpg'}
                      alt={item.product_name_snapshot}
                      className="h-14 w-11 shrink-0 bg-media-bg object-cover"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-title text-xs font-medium">
                        {item.product_name_snapshot}
                      </p>
                      <p className="font-mono text-[10px] text-subtle">
                        {item.variant_label_snapshot} · x{item.quantity}
                      </p>
                    </div>
                    <span className="tabular-price font-mono text-xs font-semibold">
                      {formatVnd(item.line_total)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
