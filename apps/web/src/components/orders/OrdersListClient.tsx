'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AuthApiError } from '@/lib/auth-api';
import {
  cancelOrderRequest,
  canCustomerSelfCancel,
  fetchMyOrdersRequest,
  ORDER_STATUS_LABELS_VI,
  PAYMENT_STATUS_LABELS_VI,
  RETURN_STATUS_LABELS_VI,
  SHIPMENT_STATUS_LABELS_VI,
  type OrderData,
  type OrderStatus,
} from '@/lib/orders-api';
import { formatVnd } from '@/lib/storefront-data';
import { CartDrawer } from '@/components/storefront/CartDrawer';
import { EraSwitcherDock } from '@/components/storefront/EraSwitcherDock';
import { EraTransitionOverlay } from '@/components/storefront/EraTransitionOverlay';
import {
  StorefrontProvider,
  useStorefront,
} from '@/components/storefront/StorefrontProvider';

const STATUS_FILTERS: Array<{ value: '' | OrderStatus; label: string }> = [
  { value: '', label: 'Tất cả' },
  { value: 'PENDING_PAYMENT', label: 'Chờ thanh toán' },
  { value: 'PENDING_CONFIRMATION', label: 'Chờ xác nhận' },
  { value: 'CONFIRMED', label: 'Đã xác nhận' },
  { value: 'PACKING', label: 'Đang đóng gói' },
  { value: 'DELIVERED', label: 'Đã giao' },
  { value: 'COMPLETED', label: 'Hoàn tất' },
  { value: 'CANCELLED', label: 'Đã hủy' },
];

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

function OrdersListInner() {
  const { era, summary, setCartOpen } = useStorefront();
  const isClassic = era === 'classic';

  const [orders, setOrders] = useState<OrderData[]>([]);
  const [loading, setLoading] = useState(true);
  const [unauthenticated, setUnauthenticated] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<'' | OrderStatus>('');
  const [searchInput, setSearchInput] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  // Quick cancel dialog state
  const [cancellingOrder, setCancellingOrder] = useState<OrderData | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelSubmitting, setCancelSubmitting] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);

  const loadOrders = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    setUnauthenticated(false);
    try {
      const list = await fetchMyOrdersRequest(1, 30, {
        status: statusFilter || undefined,
        q: appliedQuery || undefined,
      });
      setOrders(list);
      setExpandedId((prev) =>
        prev && list.some((o) => o.id === prev) ? prev : (list[0]?.id ?? null),
      );
    } catch (err) {
      if (err instanceof AuthApiError && err.status === 401) {
        setUnauthenticated(true);
      } else {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Không thể tải danh sách đơn hàng của bạn.',
        );
      }
    } finally {
      setLoading(false);
    }
  }, [statusFilter, appliedQuery]);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  const handleSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    setAppliedQuery(searchInput.trim());
  };

  const handleConfirmCancel = async (e: FormEvent) => {
    e.preventDefault();
    if (!cancellingOrder) return;
    if (cancelReason.trim().length < 5) {
      setCancelError('Vui lòng nhập lý do hủy đơn tối thiểu 5 ký tự.');
      return;
    }
    setCancelSubmitting(true);
    setCancelError(null);
    try {
      const updated = await cancelOrderRequest(
        cancellingOrder.order_code,
        cancelReason.trim(),
      );
      setOrders((prev) =>
        prev.map((o) => (o.id === updated.id ? updated : o)),
      );
      setFeedbackMsg(
        `Đã hủy đơn hàng ${updated.order_code}. Tồn kho và mã giảm giá (nếu có) đã được hoàn trả.${
          updated.payment_status === 'REFUND_PENDING'
            ? ' Yêu cầu hoàn tiền đã được ghi nhận (REFUND_PENDING).'
            : ''
        }`,
      );
      setCancellingOrder(null);
      setCancelReason('');
    } catch (err) {
      setCancelError(
        err instanceof Error ? err.message : 'Không thể hủy đơn hàng.',
      );
    } finally {
      setCancelSubmitting(false);
    }
  };

  const eraSuffix = isClassic ? '?era=1968' : '';

  return (
    <div
      className={
        isClassic
          ? 'min-h-screen bg-cream pb-28 text-roast'
          : 'min-h-screen bg-bg pb-28 text-ink'
      }
    >
      {/* Top Header */}
      <header
        className={
          isClassic
            ? 'border-b-2 border-roast bg-foam'
            : 'border-b border-ink/10 bg-bg'
        }
      >
        <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-8">
          <div className="flex items-center gap-4">
            <Link
              href={`/${eraSuffix}`}
              className={
                isClassic
                  ? 'font-display text-2xl font-bold tracking-tight text-roast'
                  : 'font-headline text-xl font-semibold tracking-tight text-ink'
              }
            >
              Fawn
            </Link>
            <span className="font-mono text-[11px] uppercase text-subtle">
              {isClassic ? 'SỔ BIÊN LAI ĐƠN HÀNG · 1968' : 'ORDER ARCHIVE · 2026'}
            </span>
          </div>

          <nav className="flex flex-wrap items-center gap-4 font-label text-xs uppercase">
            <Link href={`/catalog${eraSuffix}`} className="hover:underline">
              Bộ sưu tập
            </Link>
            <Link href={`/account${eraSuffix}`} className="hover:underline">
              Tài khoản
            </Link>
            <button
              type="button"
              onClick={() => setCartOpen(true)}
              className={
                isClassic
                  ? 'border border-roast px-3 py-1 hover:bg-roast hover:text-foam'
                  : 'border border-ink px-3 py-1 hover:bg-ink hover:text-on-ink'
              }
            >
              Giỏ ({summary.totalQty})
            </button>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-[1280px] px-4 py-8 sm:px-8">
        {/* Masthead / Page Title */}
        <div
          className={
            isClassic
              ? 'border-b-4 border-double border-roast pb-5'
              : 'border-b border-ink/10 pb-6'
          }
        >
          <p
            className={
              isClassic
                ? 'font-mono text-[11px] uppercase tracking-widest text-primary'
                : 'font-mono text-[11px] uppercase tracking-widest text-muted'
            }
          >
            {isClassic
              ? 'ẤN BẢN LƯU TRỮ GIAO DỊCH · 4 TRỤC TRẠNG THÁI'
              : 'ORDER HISTORY · 4-AXIS STATUS'}
          </p>
          <div className="mt-2 flex flex-wrap items-end justify-between gap-4">
            <h1
              className={
                isClassic
                  ? 'font-display text-3xl leading-[1.15] text-roast sm:text-4xl'
                  : 'font-headline text-3xl leading-[1.15] text-ink sm:text-4xl'
              }
            >
              Lịch sử đơn hàng
            </h1>

            <form
              onSubmit={handleSearchSubmit}
              className="flex w-full max-w-sm items-stretch gap-2"
            >
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Tìm mã đơn (VD: ORD-2026...)"
                className={
                  isClassic
                    ? 'min-w-0 flex-1 border border-roast bg-foam px-3 py-2 font-mono text-xs text-roast placeholder:text-crema focus:outline-none'
                    : 'min-w-0 flex-1 border border-ink/20 bg-bg px-3 py-2 font-mono text-xs text-ink placeholder:text-subtle focus:border-ink focus:outline-none'
                }
              />
              <button
                type="submit"
                className={
                  isClassic
                    ? 'bg-primary px-4 py-2 font-label text-xs uppercase text-on-primary'
                    : 'bg-ink px-4 py-2 font-label text-xs uppercase text-on-ink'
                }
              >
                Tìm
              </button>
            </form>
          </div>

          {/* Filter Tabs */}
          <div className="mt-5 flex flex-wrap gap-2">
            {STATUS_FILTERS.map((tab) => {
              const active = statusFilter === tab.value;
              return (
                <button
                  key={tab.value || 'ALL'}
                  type="button"
                  onClick={() => setStatusFilter(tab.value)}
                  className={
                    active
                      ? isClassic
                        ? 'border border-primary bg-primary px-3 py-1.5 font-label text-[11px] uppercase text-on-primary'
                        : 'border border-ink bg-ink px-3 py-1.5 font-label text-[11px] uppercase text-on-ink'
                      : isClassic
                        ? 'border border-roast/30 bg-foam px-3 py-1.5 font-label text-[11px] uppercase text-roast hover:border-roast'
                        : 'border border-ink/15 bg-bg px-3 py-1.5 font-label text-[11px] uppercase text-muted hover:border-ink hover:text-ink'
                  }
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {feedbackMsg && (
          <div
            className={
              isClassic
                ? 'mt-5 border-2 border-roast bg-foam p-4 font-body text-sm text-roast'
                : 'mt-5 border border-ink bg-surface p-4 font-body text-sm text-ink'
            }
          >
            {feedbackMsg}
          </div>
        )}

        {/* Unauthenticated Gate */}
        {unauthenticated ? (
          <section
            className={
              isClassic
                ? 'mt-8 border-2 border-roast bg-foam p-8 text-center'
                : 'mt-8 border border-ink/15 bg-surface p-8 text-center'
            }
          >
            <h2
              className={
                isClassic
                  ? 'font-display text-2xl text-roast'
                  : 'font-headline text-2xl text-ink'
              }
            >
              Vui lòng đăng nhập để xem lịch sử đơn hàng
            </h2>
            <p className="mt-2 font-body text-sm text-muted">
              Mọi đơn hàng và yêu cầu trả hàng 7 ngày được bảo vệ riêng tư theo tài khoản của bạn.
            </p>
            <Link
              href={`/login?returnUrl=${encodeURIComponent('/orders')}`}
              className={
                isClassic
                  ? 'mt-5 inline-block bg-primary px-6 py-2.5 font-label text-xs uppercase text-on-primary'
                  : 'mt-5 inline-block bg-ink px-6 py-2.5 font-label text-xs uppercase text-on-ink'
              }
            >
              Đăng nhập ngay
            </Link>
          </section>
        ) : loading ? (
          <div
            className={
              isClassic
                ? 'mt-8 border border-roast/30 bg-foam p-8 font-mono text-xs text-roast'
                : 'mt-8 border border-ink/15 bg-surface p-8 font-mono text-xs text-muted'
            }
          >
            Đang tải sổ đơn hàng của bạn...
          </div>
        ) : errorMsg ? (
          <div
            className={
              isClassic
                ? 'mt-8 border-2 border-primary bg-foam p-6 font-mono text-xs text-primary'
                : 'mt-8 border border-ink bg-surface p-6 font-mono text-xs text-ink'
            }
          >
            {errorMsg}
          </div>
        ) : orders.length === 0 ? (
          <section
            className={
              isClassic
                ? 'mt-8 border-2 border-roast bg-foam p-8 text-center'
                : 'mt-8 border border-ink/15 bg-surface p-8 text-center'
            }
          >
            <h2
              className={
                isClassic
                  ? 'font-display text-2xl text-roast'
                  : 'font-headline text-2xl text-ink'
              }
            >
              Không tìm thấy đơn hàng nào
            </h2>
            <p className="mt-2 font-body text-sm text-muted">
              {appliedQuery || statusFilter
                ? 'Thử xóa bộ lọc hoặc kiểm tra lại mã đơn hàng.'
                : 'Bạn chưa có đơn hàng nào tại Fawn.'}
            </p>
            <Link
              href={`/catalog${eraSuffix}`}
              className={
                isClassic
                  ? 'mt-5 inline-block bg-primary px-6 py-2.5 font-label text-xs uppercase text-on-primary'
                  : 'mt-5 inline-block bg-ink px-6 py-2.5 font-label text-xs uppercase text-on-ink'
              }
            >
              Khám phá bộ sưu tập
            </Link>
          </section>
        ) : (
          <div className="mt-6 space-y-4">
            {orders.map((order) => {
              const isExpanded = expandedId === order.id;
              const selfCancellable = canCustomerSelfCancel(order);
              const isPackingOrShipping =
                order.order_status === 'PACKING' ||
                (order.order_status === 'CONFIRMED' &&
                  order.shipment_status !== 'NOT_CREATED');

              return (
                <article
                  key={order.id}
                  className={
                    isClassic
                      ? 'border-2 border-roast bg-foam'
                      : 'border border-ink/15 bg-bg'
                  }
                >
                  {/* Order Summary Header */}
                  <div className="flex flex-wrap items-start justify-between gap-4 p-4 sm:p-5">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-3">
                        <Link
                          href={`/orders/${order.order_code}${eraSuffix}`}
                          className={
                            isClassic
                              ? 'font-mono text-base font-bold text-roast underline decoration-primary/60 underline-offset-4 hover:text-primary'
                              : 'font-mono text-base font-semibold text-ink underline decoration-ink/30 underline-offset-4 hover:decoration-ink'
                          }
                        >
                          {order.order_code}
                        </Link>
                        <span className="font-mono text-[11px] text-subtle">
                          {formatDateTimeVi(order.created_at)}
                        </span>
                        <span className="border border-ink/20 px-2 py-0.5 font-mono text-[10px] uppercase">
                          {order.payment_method}
                        </span>
                      </div>

                      {/* 4 Independent Status Axes */}
                      <div className="mt-2 grid grid-cols-2 gap-2 pt-1 sm:grid-cols-4">
                        <div className="border border-ink/15 bg-surface/60 px-2.5 py-1.5">
                          <span className="block font-mono text-[9px] uppercase text-subtle">
                            1. Đơn hàng
                          </span>
                          <span
                            className={
                              isClassic
                                ? 'font-label text-[11px] uppercase text-primary'
                                : 'font-label text-[11px] uppercase text-ink'
                            }
                          >
                            {ORDER_STATUS_LABELS_VI[order.order_status]}
                          </span>
                        </div>
                        <div className="border border-ink/15 bg-surface/60 px-2.5 py-1.5">
                          <span className="block font-mono text-[9px] uppercase text-subtle">
                            2. Thanh toán
                          </span>
                          <span className="font-label text-[11px] uppercase">
                            {PAYMENT_STATUS_LABELS_VI[order.payment_status]}
                          </span>
                        </div>
                        <div className="border border-ink/15 bg-surface/60 px-2.5 py-1.5">
                          <span className="block font-mono text-[9px] uppercase text-subtle">
                            3. Vận chuyển
                          </span>
                          <span className="font-label text-[11px] uppercase">
                            {SHIPMENT_STATUS_LABELS_VI[order.shipment_status]}
                          </span>
                        </div>
                        <div className="border border-ink/15 bg-surface/60 px-2.5 py-1.5">
                          <span className="block font-mono text-[9px] uppercase text-subtle">
                            4. Trả hàng
                          </span>
                          <span className="font-label text-[11px] uppercase">
                            {RETURN_STATUS_LABELS_VI[order.return_status]}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-col items-end gap-2">
                      <div className="text-right">
                        <span className="block font-mono text-[10px] uppercase text-subtle">
                          Tổng thanh toán
                        </span>
                        <span className="tabular-price font-mono text-lg font-bold">
                          {formatVnd(order.grand_total)}
                        </span>
                      </div>

                      <div className="flex flex-wrap justify-end gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedId(isExpanded ? null : order.id)
                          }
                          className="border border-ink/25 px-3 py-1.5 font-label text-[11px] uppercase hover:border-ink"
                        >
                          {isExpanded ? 'Thu gọn biên lai' : 'Xem biên lai'}
                        </button>
                        <Link
                          href={`/orders/${order.order_code}${eraSuffix}`}
                          className={
                            isClassic
                              ? 'bg-roast px-3 py-1.5 font-label text-[11px] uppercase text-foam'
                              : 'bg-ink px-3 py-1.5 font-label text-[11px] uppercase text-on-ink'
                          }
                        >
                          Chi tiết đơn →
                        </Link>
                      </div>
                    </div>
                  </div>

                  {/* Expandable Receipt Preview (100% true fabric colors) */}
                  {isExpanded && (
                    <div
                      className={
                        isClassic
                          ? 'border-t border-dashed border-roast/40 bg-cream/60 p-4 sm:p-5'
                          : 'border-t border-ink/10 bg-surface p-4 sm:p-5'
                      }
                    >
                      <div className="space-y-2.5">
                        {order.items.map((item) => (
                          <div
                            key={item.id}
                            className="flex items-center gap-3 border border-ink/10 bg-bg p-2.5"
                          >
                            <img
                              src={
                                item.image_url_snapshot ||
                                '/images/look_blazer_sand.jpg'
                              }
                              alt={item.product_name_snapshot}
                              className="h-16 w-12 shrink-0 bg-media-bg object-cover"
                            />
                            <div className="min-w-0 flex-1">
                              <p className="truncate font-title text-sm font-medium">
                                {item.product_name_snapshot}
                              </p>
                              <p className="font-mono text-[11px] text-subtle">
                                {item.variant_label_snapshot} · SKU:{' '}
                                {item.sku_snapshot} · SL: {item.quantity}
                              </p>
                              {item.allocated_discount > 0 && (
                                <p className="font-mono text-[10px] text-muted">
                                  Giảm giá phân bổ: -
                                  {formatVnd(item.allocated_discount)}
                                </p>
                              )}
                            </div>
                            <div className="text-right">
                              <p className="tabular-price font-mono text-sm font-semibold">
                                {formatVnd(item.line_total)}
                              </p>
                              <p className="tabular-price font-mono text-[10px] text-subtle">
                                {formatVnd(item.unit_price_snapshot)} / sp
                              </p>
                            </div>
                          </div>
                        ))}
                      </div>

                      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-ink/10 pt-3">
                        <div className="font-mono text-[11px] text-muted">
                          Người nhận:{' '}
                          <strong className="text-ink">
                            {order.shipping_address_snapshot.recipient_name}
                          </strong>{' '}
                          ({order.shipping_address_snapshot.recipient_phone})
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {selfCancellable && (
                            <button
                              type="button"
                              onClick={() => {
                                setCancellingOrder(order);
                                setCancelReason('');
                                setCancelError(null);
                              }}
                              className={
                                isClassic
                                  ? 'border border-primary px-3 py-1.5 font-label text-[11px] uppercase text-primary hover:bg-primary hover:text-on-primary'
                                  : 'border border-ink px-3 py-1.5 font-label text-[11px] uppercase text-ink hover:bg-ink hover:text-on-ink'
                              }
                            >
                              Hủy đơn hàng
                            </button>
                          )}

                          {isPackingOrShipping && (
                            <span className="border border-ink/20 bg-bg px-3 py-1.5 font-mono text-[11px] text-muted">
                              Đơn đang đóng gói/vận chuyển — liên hệ CSKH để hỗ trợ hủy trước khi bàn giao.
                            </span>
                          )}

                          {order.order_status === 'DELIVERED' &&
                            order.return_status === 'NONE' && (
                              <Link
                                href={`/orders/${order.order_code}${eraSuffix}#return-form`}
                                className={
                                  isClassic
                                    ? 'border border-roast bg-foam px-3 py-1.5 font-label text-[11px] uppercase text-roast hover:bg-roast hover:text-foam'
                                    : 'border border-ink bg-bg px-3 py-1.5 font-label text-[11px] uppercase text-ink hover:bg-ink hover:text-on-ink'
                                }
                              >
                                Yêu cầu trả hàng (7 ngày)
                              </Link>
                            )}
                        </div>
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </main>

      {/* Self-Cancel Modal (opaque background, flat border) */}
      {cancellingOrder && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="cancel-modal-title"
        >
          <div
            className={
              isClassic
                ? 'w-full max-w-md border-2 border-roast bg-foam p-6 text-roast'
                : 'w-full max-w-md border border-ink bg-bg p-6 text-ink'
            }
          >
            <p
              className={
                isClassic
                  ? 'font-mono text-[10px] uppercase text-primary'
                  : 'font-mono text-[10px] uppercase text-muted'
              }
            >
              XÁC NHẬN HỦY ĐƠN HÀNG
            </p>
            <h2
              id="cancel-modal-title"
              className={
                isClassic
                  ? 'mt-1 font-display text-xl text-roast'
                  : 'mt-1 font-headline text-xl text-ink'
              }
            >
              Hủy đơn {cancellingOrder.order_code}
            </h2>
            <p className="mt-2 font-body text-xs text-muted">
              Tồn kho và lượt sử dụng mã giảm giá sẽ được hoàn trả nguyên tử.
              {cancellingOrder.payment_status === 'PAID'
                ? ' Đơn đã thanh toán sẽ tự động chuyển sang trạng thái Chờ hoàn tiền (REFUND_PENDING).'
                : ''}
            </p>

            <form onSubmit={handleConfirmCancel} className="mt-4 space-y-3">
              <div>
                <label
                  htmlFor="cancel-reason-input"
                  className="block font-label text-xs uppercase"
                >
                  Lý do hủy đơn (bắt buộc)
                </label>
                <textarea
                  id="cancel-reason-input"
                  rows={3}
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  placeholder="Ví dụ: Đổi ý mua sắm, muốn đặt lại size khác..."
                  className={
                    isClassic
                      ? 'mt-1 w-full border border-roast bg-cream p-2.5 font-body text-sm text-roast focus:outline-none'
                      : 'mt-1 w-full border border-ink/25 bg-surface p-2.5 font-body text-sm text-ink focus:border-ink focus:outline-none'
                  }
                  required
                  minLength={5}
                  maxLength={500}
                />
              </div>

              {cancelError && (
                <p
                  className={
                    isClassic
                      ? 'font-mono text-xs text-primary'
                      : 'font-mono text-xs text-ink underline'
                  }
                >
                  {cancelError}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={cancelSubmitting}
                  onClick={() => setCancellingOrder(null)}
                  className="border border-ink/30 px-4 py-2 font-label text-xs uppercase"
                >
                  Đóng
                </button>
                <button
                  type="submit"
                  disabled={cancelSubmitting}
                  className={
                    isClassic
                      ? 'bg-primary px-4 py-2 font-label text-xs uppercase text-on-primary disabled:opacity-50'
                      : 'bg-ink px-4 py-2 font-label text-xs uppercase text-on-ink disabled:opacity-50'
                  }
                >
                  {cancelSubmitting ? 'Đang hủy...' : 'Xác nhận hủy đơn'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <CartDrawer />
      <EraTransitionOverlay />
      <EraSwitcherDock />
    </div>
  );
}

export function OrdersListClient() {
  return (
    <StorefrontProvider>
      <OrdersListInner />
    </StorefrontProvider>
  );
}
