'use client';

import Link from 'next/link';
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import { AuthApiError } from '@/lib/auth-api';
import {
  cancelOrderRequest,
  cancelReturnRequest,
  canCustomerSelfCancel,
  confirmOrderReceivedRequest,
  createReturnRequest,
  estimateProRataLineRefund,
  fetchOrderDetailRequest,
  fetchReturnDetailRequest,
  getReturnWindowRemainingMs,
  ORDER_STATUS_LABELS_VI,
  PAYMENT_STATUS_LABELS_VI,
  RETURN_STATUS_LABELS_VI,
  SHIPMENT_STATUS_LABELS_VI,
  updateReturnTrackingRequest,
  uploadReturnEvidenceFile,
  type OrderData,
  type ReturnEvidenceMediaPayload,
  type ReturnReasonCode,
  type ReturnRequestData,
} from '@/lib/orders-api';
import { formatVnd } from '@/lib/storefront-data';
import { OrderTrackingPanel } from '@/components/shipping/OrderTrackingPanel';
import { OrderReviewsPanel } from './OrderReviewsPanel';
import { CartDrawer } from '@/components/storefront/CartDrawer';
import { EraSwitcherDock } from '@/components/storefront/EraSwitcherDock';
import { EraTransitionOverlay } from '@/components/storefront/EraTransitionOverlay';
import {
  StorefrontProvider,
  useStorefront,
} from '@/components/storefront/StorefrontProvider';

const RETURN_REASONS: Array<{ value: ReturnReasonCode; label: string }> = [
  { value: 'WRONG_SIZE_COLOR', label: 'Sai kích cỡ / màu sắc' },
  { value: 'DEFECTIVE_PRODUCT', label: 'Sản phẩm bị lỗi đường may / vải' },
  { value: 'NOT_AS_DESCRIBED', label: 'Không đúng mô tả sản phẩm' },
  { value: 'CHANGE_OF_MIND', label: 'Không phù hợp nhu cầu (còn nguyên tem mác)' },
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

function formatRemainingWindow(ms: number): string {
  if (ms <= 0) return 'Đã hết hạn 7 ngày';
  const totalHours = Math.floor(ms / (60 * 60 * 1000));
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  return `Còn ${days} ngày ${hours} giờ`;
}

function OrderDetailInner({ orderCode }: { orderCode: string }) {
  const { era, summary, setCartOpen } = useStorefront();
  const isClassic = era === 'classic';
  const eraSuffix = isClassic ? '?era=1968' : '';

  const [order, setOrder] = useState<OrderData | null>(null);
  const [returnDetail, setReturnDetail] = useState<ReturnRequestData | null>(null);
  const [loading, setLoading] = useState(true);
  const [unauthenticated, setUnauthenticated] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  // Cancel order state
  const [showCancelForm, setShowCancelForm] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelBusy, setCancelBusy] = useState(false);

  // Confirm received state
  const [confirmBusy, setConfirmBusy] = useState(false);

  // 7-day Return Request form state
  const [selectedReturnQty, setSelectedReturnQty] = useState<Record<string, number>>({});
  const [returnReason, setReturnReason] = useState<ReturnReasonCode>('WRONG_SIZE_COLOR');
  const [returnDesc, setReturnDesc] = useState('');
  const [evidenceMedia, setEvidenceMedia] = useState<ReturnEvidenceMediaPayload[]>([]);
  const [uploadingEvidence, setUploadingEvidence] = useState(false);
  const [bankName, setBankName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [accountHolder, setAccountHolder] = useState('');
  const [returnSubmitting, setReturnSubmitting] = useState(false);
  const [returnError, setReturnError] = useState<string | null>(null);

  // Return tracking update state (when APPROVED)
  const [returnCarrier, setReturnCarrier] = useState('GHN');
  const [returnTrackingCode, setReturnTrackingCode] = useState('');
  const [trackingBusy, setTrackingBusy] = useState(false);

  const loadOrder = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    setUnauthenticated(false);
    try {
      const data = await fetchOrderDetailRequest(orderCode);
      setOrder(data);
      if (data.return_request?.id) {
        const ret = await fetchReturnDetailRequest(data.return_request.id).catch(
          () => null,
        );
        setReturnDetail(ret);
      } else {
        setReturnDetail(null);
      }
    } catch (err) {
      if (err instanceof AuthApiError && err.status === 401) {
        setUnauthenticated(true);
      } else {
        setErrorMsg(
          err instanceof Error ? err.message : 'Không thể tải chi tiết đơn hàng.',
        );
      }
    } finally {
      setLoading(false);
    }
  }, [orderCode]);

  useEffect(() => {
    void loadOrder();
  }, [loadOrder]);

  const remainingReturnMs = useMemo(
    () => getReturnWindowRemainingMs(order?.delivered_at),
    [order?.delivered_at],
  );

  const canCreateReturn = Boolean(
    order &&
      order.order_status === 'DELIVERED' &&
      order.return_status === 'NONE' &&
      remainingReturnMs > 0,
  );

  const estimatedRefundTotal = useMemo(() => {
    if (!order) return 0;
    return order.items.reduce((sum, item) => {
      const qty = selectedReturnQty[item.id] ?? 0;
      if (qty <= 0) return sum;
      return sum + estimateProRataLineRefund(item.line_total, item.quantity, qty);
    }, 0);
  }, [order, selectedReturnQty]);

  const handleCancelOrder = async (e: FormEvent) => {
    e.preventDefault();
    if (!order) return;
    if (cancelReason.trim().length < 5) {
      setErrorMsg('Vui lòng nhập lý do hủy đơn (tối thiểu 5 ký tự).');
      return;
    }
    setCancelBusy(true);
    setErrorMsg(null);
    try {
      const updated = await cancelOrderRequest(order.order_code, cancelReason.trim());
      setOrder(updated);
      setShowCancelForm(false);
      setCancelReason('');
      setNoticeMsg(
        `Đơn hàng ${updated.order_code} đã được hủy thành công.${
          updated.payment_status === 'REFUND_PENDING'
            ? ' Nghĩa vụ hoàn tiền (REFUND_PENDING) đã được kích hoạt.'
            : ''
        }`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể hủy đơn hàng.');
    } finally {
      setCancelBusy(false);
    }
  };

  const handleConfirmReceived = async () => {
    if (!order) return;
    setConfirmBusy(true);
    setErrorMsg(null);
    try {
      const updated = await confirmOrderReceivedRequest(order.order_code);
      setOrder(updated);
      setNoticeMsg('Cảm ơn bạn đã xác nhận nhận hàng. Đơn hàng đã chuyển sang Hoàn tất.');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Không thể xác nhận đã nhận hàng.',
      );
    } finally {
      setConfirmBusy(false);
    }
  };

  const handleEvidenceUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;

    const remainingSlots = 5 - evidenceMedia.length;
    if (remainingSlots <= 0) {
      setReturnError('Tối đa 5 ảnh minh chứng cho mỗi yêu cầu trả hàng.');
      return;
    }

    setUploadingEvidence(true);
    setReturnError(null);
    try {
      const toUpload = files.slice(0, remainingSlots);
      const uploaded: ReturnEvidenceMediaPayload[] = [];
      for (const file of toUpload) {
        const res = await uploadReturnEvidenceFile(file);
        uploaded.push(res);
      }
      setEvidenceMedia((prev) => [...prev, ...uploaded]);
    } catch (err) {
      setReturnError(
        err instanceof Error ? err.message : 'Không thể tải ảnh minh chứng.',
      );
    } finally {
      setUploadingEvidence(false);
    }
  };

  const handleSubmitReturn = async (e: FormEvent) => {
    e.preventDefault();
    if (!order) return;

    const items = Object.entries(selectedReturnQty)
      .filter(([, qty]) => qty > 0)
      .map(([order_item_id, quantity]) => ({ order_item_id, quantity }));

    if (items.length === 0) {
      setReturnError('Vui lòng chọn ít nhất 1 sản phẩm cần trả.');
      return;
    }
    if (returnDesc.trim().length < 10) {
      setReturnError('Vui lòng mô tả tình trạng sản phẩm tối thiểu 10 ký tự.');
      return;
    }
    if (evidenceMedia.length < 1) {
      setReturnError('Vui lòng tải lên ít nhất 1 ảnh minh chứng.');
      return;
    }
    if (
      order.payment_method === 'COD' &&
      (!bankName.trim() || !accountNumber.trim() || !accountHolder.trim())
    ) {
      setReturnError('Đơn COD bắt buộc nhập đầy đủ thông tin tài khoản ngân hàng nhận hoàn tiền.');
      return;
    }

    setReturnSubmitting(true);
    setReturnError(null);
    try {
      const created = await createReturnRequest(order.order_code, {
        items,
        reason_code: returnReason,
        description: returnDesc.trim(),
        evidence_media: evidenceMedia,
        ...(order.payment_method === 'COD'
          ? {
              bank_info: {
                bank_name: bankName.trim(),
                account_number: accountNumber.trim(),
                account_holder: accountHolder.trim(),
              },
            }
          : {}),
      });
      setReturnDetail(created);
      setNoticeMsg(
        `Đã gửi yêu cầu trả hàng ${created.return_code}. Số tiền hoàn dự kiến: ${formatVnd(
          created.calculated_refund_amount,
        )}.`,
      );
      await loadOrder();
    } catch (err) {
      setReturnError(
        err instanceof Error ? err.message : 'Không thể gửi yêu cầu trả hàng.',
      );
    } finally {
      setReturnSubmitting(false);
    }
  };

  const handleUpdateReturnTracking = async (e: FormEvent) => {
    e.preventDefault();
    if (!returnDetail) return;
    setTrackingBusy(true);
    setReturnError(null);
    try {
      const updated = await updateReturnTrackingRequest(returnDetail.id, {
        carrier_name: returnCarrier.trim(),
        tracking_code: returnTrackingCode.trim(),
      });
      setReturnDetail(updated);
      setNoticeMsg('Đã cập nhật mã vận đơn gửi hàng hoàn về kho Fawn.');
      await loadOrder();
    } catch (err) {
      setReturnError(
        err instanceof Error ? err.message : 'Không thể cập nhật mã vận đơn hoàn.',
      );
    } finally {
      setTrackingBusy(false);
    }
  };

  const handleCancelReturn = async () => {
    if (!returnDetail) return;
    setTrackingBusy(true);
    setReturnError(null);
    try {
      const updated = await cancelReturnRequest(returnDetail.id);
      setReturnDetail(updated);
      setNoticeMsg(`Đã hủy yêu cầu trả hàng ${updated.return_code}.`);
      await loadOrder();
    } catch (err) {
      setReturnError(
        err instanceof Error ? err.message : 'Không thể hủy yêu cầu trả hàng.',
      );
    } finally {
      setTrackingBusy(false);
    }
  };

  const selfCancellable = order ? canCustomerSelfCancel(order) : false;
  const blockedPackingCancel = Boolean(
    order &&
      (order.order_status === 'PACKING' ||
        (order.order_status === 'CONFIRMED' &&
          order.shipment_status !== 'NOT_CREATED')),
  );

  return (
    <div
      className={
        isClassic
          ? 'min-h-screen bg-cream pb-28 text-roast'
          : 'min-h-screen bg-bg pb-28 text-ink'
      }
    >
      {/* Header */}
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
                  ? 'font-display text-2xl font-bold text-roast'
                  : 'font-headline text-xl font-semibold text-ink'
              }
            >
              Fawn
            </Link>
            <Link
              href={`/orders${eraSuffix}`}
              className="font-mono text-xs uppercase text-subtle hover:underline"
            >
              ← Danh sách đơn hàng
            </Link>
          </div>
          <nav className="flex items-center gap-4 font-label text-xs uppercase">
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
        {unauthenticated ? (
          <section
            className={
              isClassic
                ? 'border-2 border-roast bg-foam p-8 text-center'
                : 'border border-ink/15 bg-surface p-8 text-center'
            }
          >
            <h1 className="font-headline text-2xl">Vui lòng đăng nhập</h1>
            <p className="mt-2 font-body text-sm text-muted">
              Bạn cần đăng nhập để xem chi tiết đơn hàng {orderCode}.
            </p>
            <Link
              href={`/login?returnUrl=${encodeURIComponent(`/orders/${orderCode}`)}`}
              className={
                isClassic
                  ? 'mt-5 inline-block bg-primary px-6 py-2.5 font-label text-xs uppercase text-on-primary'
                  : 'mt-5 inline-block bg-ink px-6 py-2.5 font-label text-xs uppercase text-on-ink'
              }
            >
              Đăng nhập
            </Link>
          </section>
        ) : loading ? (
          <div
            className={
              isClassic
                ? 'border border-roast/30 bg-foam p-8 font-mono text-xs text-roast'
                : 'border border-ink/15 bg-surface p-8 font-mono text-xs text-muted'
            }
          >
            Đang tải chi tiết đơn hàng {orderCode}...
          </div>
        ) : !order ? (
          <div
            className={
              isClassic
                ? 'border-2 border-primary bg-foam p-6 font-mono text-xs text-primary'
                : 'border border-ink bg-surface p-6 font-mono text-xs text-ink'
            }
          >
            {errorMsg ?? 'Không tìm thấy đơn hàng.'}
          </div>
        ) : (
          <div className="space-y-6">
            {/* Title & Primary Actions */}
            <div
              className={
                isClassic
                  ? 'border-b-4 border-double border-roast pb-5'
                  : 'border-b border-ink/10 pb-6'
              }
            >
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <p
                    className={
                      isClassic
                        ? 'font-mono text-[11px] uppercase tracking-widest text-primary'
                        : 'font-mono text-[11px] uppercase tracking-widest text-muted'
                    }
                  >
                    {isClassic ? 'BIÊN LAI CHI TIẾT · 1968' : 'ORDER RECEIPT · 2026'}
                  </p>
                  <h1
                    className={
                      isClassic
                        ? 'mt-1 font-display text-3xl leading-[1.15] text-roast'
                        : 'mt-1 font-headline text-3xl leading-[1.15] text-ink'
                    }
                  >
                    {order.order_code}
                  </h1>
                  <p className="mt-1 font-mono text-xs text-subtle">
                    Đặt lúc: {formatDateTimeVi(order.created_at)}
                    {order.delivered_at
                      ? ` · Giao thành công: ${formatDateTimeVi(order.delivered_at)}`
                      : ''}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  {selfCancellable && (
                    <button
                      type="button"
                      onClick={() => setShowCancelForm((v) => !v)}
                      className={
                        isClassic
                          ? 'border border-primary px-4 py-2 font-label text-xs uppercase text-primary hover:bg-primary hover:text-on-primary'
                          : 'border border-ink px-4 py-2 font-label text-xs uppercase text-ink hover:bg-ink hover:text-on-ink'
                      }
                    >
                      Hủy đơn hàng
                    </button>
                  )}

                  {order.order_status === 'DELIVERED' &&
                    (order.return_status === 'NONE' ||
                      order.return_status === 'REJECTED' ||
                      order.return_status === 'CANCELLED_BY_CUSTOMER') && (
                      <button
                        type="button"
                        disabled={confirmBusy}
                        onClick={() => void handleConfirmReceived()}
                        className={
                          isClassic
                            ? 'bg-primary px-4 py-2 font-label text-xs uppercase text-on-primary disabled:opacity-50'
                            : 'bg-ink px-4 py-2 font-label text-xs uppercase text-on-ink disabled:opacity-50'
                        }
                      >
                        {confirmBusy ? 'Đang xác nhận...' : 'Đã nhận đủ hàng'}
                      </button>
                    )}
                </div>
              </div>

              {/* 4-Axis Independent Status Strip */}
              <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div
                  className={
                    isClassic
                      ? 'border border-roast/40 bg-foam p-3'
                      : 'border border-ink/15 bg-surface p-3'
                  }
                >
                  <p className="font-mono text-[10px] uppercase text-subtle">
                    Trục 1 · Đơn hàng
                  </p>
                  <p
                    className={
                      isClassic
                        ? 'mt-1 font-label text-sm uppercase text-primary'
                        : 'mt-1 font-label text-sm uppercase text-ink'
                    }
                  >
                    {ORDER_STATUS_LABELS_VI[order.order_status]}
                  </p>
                </div>
                <div
                  className={
                    isClassic
                      ? 'border border-roast/40 bg-foam p-3'
                      : 'border border-ink/15 bg-surface p-3'
                  }
                >
                  <p className="font-mono text-[10px] uppercase text-subtle">
                    Trục 2 · Thanh toán ({order.payment_method})
                  </p>
                  <p className="mt-1 font-label text-sm uppercase">
                    {PAYMENT_STATUS_LABELS_VI[order.payment_status]}
                  </p>
                </div>
                <div
                  className={
                    isClassic
                      ? 'border border-roast/40 bg-foam p-3'
                      : 'border border-ink/15 bg-surface p-3'
                  }
                >
                  <p className="font-mono text-[10px] uppercase text-subtle">
                    Trục 3 · Vận chuyển
                  </p>
                  <p className="mt-1 font-label text-sm uppercase">
                    {SHIPMENT_STATUS_LABELS_VI[order.shipment_status]}
                  </p>
                </div>
                <div
                  className={
                    isClassic
                      ? 'border border-roast/40 bg-foam p-3'
                      : 'border border-ink/15 bg-surface p-3'
                  }
                >
                  <p className="font-mono text-[10px] uppercase text-subtle">
                    Trục 4 · Trả hàng
                  </p>
                  <p className="mt-1 font-label text-sm uppercase">
                    {RETURN_STATUS_LABELS_VI[order.return_status]}
                  </p>
                </div>
              </div>
            </div>

            {noticeMsg && (
              <div
                className={
                  isClassic
                    ? 'border-2 border-roast bg-foam p-4 font-body text-sm text-roast'
                    : 'border border-ink bg-surface p-4 font-body text-sm text-ink'
                }
              >
                {noticeMsg}
              </div>
            )}

            {errorMsg && (
              <div
                className={
                  isClassic
                    ? 'border-2 border-primary bg-foam p-4 font-mono text-xs text-primary'
                    : 'border border-ink bg-surface p-4 font-mono text-xs text-ink'
                }
              >
                {errorMsg}
              </div>
            )}

            {/* Blocked Self-Cancel Notice from PACKING onward */}
            {blockedPackingCancel && (
              <div
                className={
                  isClassic
                    ? 'border border-roast/50 bg-foam p-4 font-body text-xs text-roast'
                    : 'border border-ink/20 bg-surface p-4 font-body text-xs text-muted'
                }
              >
                <strong className="font-label uppercase text-ink">
                  Lưu ý hủy đơn:
                </strong>{' '}
                Đơn hàng đã chuyển sang bước đóng gói / tạo vận đơn nên không thể tự hủy trực tiếp. Vui lòng liên hệ CSKH Fawn (hotline 1900 1968) để nhân viên hỗ trợ hủy trước khi bưu tá lấy hàng.
              </div>
            )}

            {/* Inline Self-Cancel Form */}
            {showCancelForm && selfCancellable && (
              <form
                onSubmit={handleCancelOrder}
                className={
                  isClassic
                    ? 'border-2 border-primary bg-foam p-5'
                    : 'border border-ink bg-surface p-5'
                }
              >
                <h2 className="font-label text-sm uppercase">
                  Xác nhận hủy đơn hàng {order.order_code}
                </h2>
                <p className="mt-1 font-body text-xs text-muted">
                  Hủy đơn sẽ hoàn lại tồn kho và mã giảm giá (nếu có).
                  {order.payment_status === 'PAID'
                    ? ' Đơn đã thanh toán sẽ tự động chuyển sang Chờ hoàn tiền (REFUND_PENDING).'
                    : ''}
                </p>
                <textarea
                  rows={3}
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  placeholder="Nhập lý do hủy đơn (tối thiểu 5 ký tự)..."
                  className={
                    isClassic
                      ? 'mt-3 w-full border border-roast bg-cream p-2.5 font-body text-sm text-roast focus:outline-none'
                      : 'mt-3 w-full border border-ink/25 bg-bg p-2.5 font-body text-sm text-ink focus:border-ink focus:outline-none'
                  }
                  required
                  minLength={5}
                  maxLength={500}
                />
                <div className="mt-3 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowCancelForm(false)}
                    className="border border-ink/25 px-4 py-2 font-label text-xs uppercase"
                  >
                    Đóng
                  </button>
                  <button
                    type="submit"
                    disabled={cancelBusy}
                    className={
                      isClassic
                        ? 'bg-primary px-4 py-2 font-label text-xs uppercase text-on-primary disabled:opacity-50'
                        : 'bg-ink px-4 py-2 font-label text-xs uppercase text-on-ink disabled:opacity-50'
                    }
                  >
                    {cancelBusy ? 'Đang hủy...' : 'Xác nhận hủy'}
                  </button>
                </div>
              </form>
            )}

            {/* 2-Column Layout: Left = Items + Tracking + Return; Right = Address + Pricing + Audit */}
            <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[1fr_380px]">
              <div className="min-w-0 space-y-6">
                {/* Immutable Order Items Snapshot (100% true fabric colors) */}
                <section
                  className={
                    isClassic
                      ? 'border-2 border-roast bg-foam p-5'
                      : 'border border-ink/15 bg-bg p-5'
                  }
                >
                  <h2
                    className={
                      isClassic
                        ? 'font-display text-xl text-roast'
                        : 'font-headline text-xl text-ink'
                    }
                  >
                    Sản phẩm trong đơn ({order.items.length})
                  </h2>
                  <div className="mt-4 divide-y divide-ink/10">
                    {order.items.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-start gap-4 py-3.5 first:pt-0 last:pb-0"
                      >
                        <img
                          src={
                            item.image_url_snapshot ||
                            '/images/look_blazer_sand.jpg'
                          }
                          alt={item.product_name_snapshot}
                          className="h-20 w-16 shrink-0 bg-media-bg object-cover"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="font-title text-sm font-medium">
                            {item.product_name_snapshot}
                          </p>
                          <p className="mt-0.5 font-mono text-[11px] text-subtle">
                            {item.variant_label_snapshot} · SKU: {item.sku_snapshot}
                          </p>
                          <p className="mt-1 font-mono text-xs text-muted">
                            <span className="tabular-price">
                              {formatVnd(item.unit_price_snapshot)}
                            </span>{' '}
                            × {item.quantity}
                          </p>
                          {item.allocated_discount > 0 && (
                            <p className="font-mono text-[11px] text-muted">
                              Giảm giá phân bổ (pro-rata): -
                              {formatVnd(item.allocated_discount)}
                            </p>
                          )}
                        </div>
                        <div className="text-right">
                          <p className="tabular-price font-mono text-sm font-semibold">
                            {formatVnd(item.line_total)}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>

                {/* Integrated GHN OrderTrackingPanel from Issue #10 */}
                <OrderTrackingPanel
                  isClassic={isClassic}
                  orderCode={order.order_code}
                />

                {/* Verified Buyer Reviews Panel (Issue #12) */}
                <OrderReviewsPanel order={order} isClassic={isClassic} />

                {/* Existing Return Request Summary Card */}
                {returnDetail && (
                  <section
                    className={
                      isClassic
                        ? 'border-2 border-roast bg-foam p-5'
                        : 'border border-ink/20 bg-surface p-5'
                    }
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-ink/15 pb-3">
                      <div>
                        <p
                          className={
                            isClassic
                              ? 'font-mono text-[10px] uppercase text-primary'
                              : 'font-mono text-[10px] uppercase text-muted'
                          }
                        >
                          YÊU CẦU TRẢ HÀNG · {returnDetail.return_code}
                        </p>
                        <h2
                          className={
                            isClassic
                              ? 'mt-0.5 font-display text-xl text-roast'
                              : 'mt-0.5 font-headline text-xl text-ink'
                          }
                        >
                          {RETURN_STATUS_LABELS_VI[returnDetail.status]}
                        </h2>
                      </div>
                      <div className="text-right">
                        <p className="font-mono text-[10px] uppercase text-subtle">
                          Hoàn tiền dự kiến (pro-rata)
                        </p>
                        <p className="tabular-price font-mono text-lg font-bold">
                          {formatVnd(returnDetail.calculated_refund_amount)}
                        </p>
                      </div>
                    </div>

                    <div className="mt-3 space-y-2 font-body text-sm">
                      <p>
                        <span className="font-mono text-xs uppercase text-subtle">
                          Lý do:{' '}
                        </span>
                        {returnDetail.reason_code} — {returnDetail.description}
                      </p>
                      {returnDetail.rejection_reason && (
                        <p
                          className={
                            isClassic
                              ? 'border border-primary bg-cream p-3 font-mono text-xs text-primary'
                              : 'border border-ink bg-bg p-3 font-mono text-xs text-ink'
                          }
                        >
                          Lý do từ chối: {returnDetail.rejection_reason}
                        </p>
                      )}
                      {returnDetail.return_ship_deadline && (
                        <p className="font-mono text-xs text-muted">
                          Hạn gửi hàng hoàn về kho Fawn:{' '}
                          {formatDateTimeVi(returnDetail.return_ship_deadline)}
                        </p>
                      )}
                      {returnDetail.tracking_code && (
                        <p className="font-mono text-xs">
                          Vận đơn gửi hoàn: {returnDetail.carrier_name} ·{' '}
                          <strong>{returnDetail.tracking_code}</strong>
                        </p>
                      )}
                    </div>

                    {/* Return Items */}
                    <div className="mt-4 space-y-2">
                      {returnDetail.items.map((ri) => (
                        <div
                          key={ri.id}
                          className="flex flex-wrap items-center justify-between gap-2 border border-ink/10 bg-bg px-3 py-2 text-xs"
                        >
                          <div>
                            <p className="font-medium">
                              {ri.product_name_snapshot ?? ri.order_item_id}
                            </p>
                            <p className="font-mono text-[11px] text-subtle">
                              Trả {ri.return_qty} sp
                              {ri.inspection_result
                                ? ` · Kiểm định: ${ri.inspection_result} (Nhập kho: ${ri.restocked_qty}, Hư hỏng: ${ri.damaged_qty})`
                                : ''}
                            </p>
                          </div>
                          <span className="tabular-price font-mono font-semibold">
                            {formatVnd(ri.refund_amount)}
                          </span>
                        </div>
                      ))}
                    </div>

                    {/* Evidence thumbnails (true color) */}
                    {returnDetail.evidence_urls.length > 0 && (
                      <div className="mt-4">
                        <p className="font-mono text-[10px] uppercase text-subtle">
                          Ảnh minh chứng ({returnDetail.evidence_urls.length})
                        </p>
                        <div className="mt-2 flex flex-wrap gap-2">
                          {returnDetail.evidence_urls.map((url, idx) => (
                            <a
                              key={`${url}-${idx}`}
                              href={url}
                              target="_blank"
                              rel="noreferrer"
                              className="block h-16 w-16 border border-ink/15 bg-media-bg"
                            >
                              <img
                                src={url}
                                alt={`Minh chứng ${idx + 1}`}
                                className="h-full w-full object-cover"
                              />
                            </a>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Customer actions on Return Request */}
                    {returnDetail.status === 'REQUESTED' && (
                      <div className="mt-4 border-t border-ink/15 pt-3">
                        <button
                          type="button"
                          disabled={trackingBusy}
                          onClick={() => void handleCancelReturn()}
                          className="border border-ink/30 px-3 py-1.5 font-label text-xs uppercase hover:border-ink"
                        >
                          Hủy yêu cầu trả hàng
                        </button>
                      </div>
                    )}

                    {returnDetail.status === 'APPROVED' && (
                      <form
                        onSubmit={handleUpdateReturnTracking}
                        className="mt-4 space-y-3 border-t border-ink/15 pt-4"
                      >
                        <p className="font-label text-xs uppercase">
                          Cập nhật mã vận đơn gửi hàng hoàn về kho
                        </p>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <input
                            type="text"
                            value={returnCarrier}
                            onChange={(e) => setReturnCarrier(e.target.value)}
                            placeholder="Đơn vị vận chuyển (VD: GHN, GHTK)"
                            className="border border-ink/25 bg-bg px-3 py-2 font-mono text-xs"
                            required
                          />
                          <input
                            type="text"
                            value={returnTrackingCode}
                            onChange={(e) => setReturnTrackingCode(e.target.value)}
                            placeholder="Mã vận đơn gửi trả"
                            className="border border-ink/25 bg-bg px-3 py-2 font-mono text-xs"
                            required
                            minLength={3}
                          />
                        </div>
                        <button
                          type="submit"
                          disabled={trackingBusy}
                          className={
                            isClassic
                              ? 'bg-primary px-4 py-2 font-label text-xs uppercase text-on-primary'
                              : 'bg-ink px-4 py-2 font-label text-xs uppercase text-on-ink'
                          }
                        >
                          {trackingBusy ? 'Đang cập nhật...' : 'Gửi mã vận đơn hoàn'}
                        </button>
                      </form>
                    )}
                  </section>
                )}

                {/* 7-Day Return Request Creation Form */}
                {canCreateReturn && (
                  <section
                    id="return-form"
                    className={
                      isClassic
                        ? 'border-2 border-roast bg-foam p-5'
                        : 'border border-ink/20 bg-bg p-5'
                    }
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2 border-b border-ink/15 pb-3">
                      <div>
                        <p
                          className={
                            isClassic
                              ? 'font-mono text-[10px] uppercase text-primary'
                              : 'font-mono text-[10px] uppercase text-muted'
                          }
                        >
                          CHÍNH SÁCH ĐỔI TRẢ 7 NGÀY
                        </p>
                        <h2
                          className={
                            isClassic
                              ? 'mt-0.5 font-display text-xl text-roast'
                              : 'mt-0.5 font-headline text-xl text-ink'
                          }
                        >
                          Tạo yêu cầu trả hàng / hoàn tiền
                        </h2>
                      </div>
                      <span className="border border-ink/20 px-2.5 py-1 font-mono text-[11px]">
                        {formatRemainingWindow(remainingReturnMs)}
                      </span>
                    </div>

                    <form onSubmit={handleSubmitReturn} className="mt-4 space-y-4">
                      {/* Item selector */}
                      <div className="space-y-2.5">
                        <p className="font-label text-xs uppercase">
                          1. Chọn sản phẩm và số lượng muốn trả
                        </p>
                        {order.items.map((item) => {
                          const qty = selectedReturnQty[item.id] ?? 0;
                          const checked = qty > 0;
                          const lineEst = estimateProRataLineRefund(
                            item.line_total,
                            item.quantity,
                            qty,
                          );
                          return (
                            <div
                              key={item.id}
                              className="flex flex-wrap items-center gap-3 border border-ink/15 bg-surface/60 p-3"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) =>
                                  setSelectedReturnQty((prev) => ({
                                    ...prev,
                                    [item.id]: e.target.checked ? 1 : 0,
                                  }))
                                }
                                className="h-4 w-4 accent-ink"
                              />
                              <img
                                src={
                                  item.image_url_snapshot ||
                                  '/images/look_blazer_sand.jpg'
                                }
                                alt={item.product_name_snapshot}
                                className="h-12 w-10 shrink-0 bg-media-bg object-cover"
                              />
                              <div className="min-w-0 flex-1">
                                <p className="truncate font-title text-xs font-medium">
                                  {item.product_name_snapshot}
                                </p>
                                <p className="font-mono text-[10px] text-subtle">
                                  {item.variant_label_snapshot} · Đã mua:{' '}
                                  {item.quantity}
                                </p>
                              </div>
                              {checked && (
                                <div className="flex items-center gap-2">
                                  <label className="font-mono text-[11px] text-subtle">
                                    SL trả:
                                  </label>
                                  <input
                                    type="number"
                                    min={1}
                                    max={item.quantity}
                                    value={qty}
                                    onChange={(e) => {
                                      const v = Math.min(
                                        item.quantity,
                                        Math.max(1, Number(e.target.value) || 1),
                                      );
                                      setSelectedReturnQty((prev) => ({
                                        ...prev,
                                        [item.id]: v,
                                      }));
                                    }}
                                    className="w-16 border border-ink/25 bg-bg px-2 py-1 font-mono text-xs"
                                  />
                                  <span className="tabular-price font-mono text-xs font-semibold">
                                    {formatVnd(lineEst)}
                                  </span>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      {/* Reason & Description */}
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label className="block font-label text-xs uppercase">
                            2. Lý do trả hàng
                          </label>
                          <select
                            value={returnReason}
                            onChange={(e) =>
                              setReturnReason(e.target.value as ReturnReasonCode)
                            }
                            className="mt-1 w-full border border-ink/25 bg-bg px-3 py-2 font-body text-sm"
                          >
                            {RETURN_REASONS.map((r) => (
                              <option key={r.value} value={r.value}>
                                {r.label}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="flex flex-col justify-end border border-ink/15 bg-surface px-3 py-2">
                          <span className="font-mono text-[10px] uppercase text-subtle">
                            Hoàn tiền dự kiến (pro-rata theo giảm giá dòng)
                          </span>
                          <span className="tabular-price font-mono text-base font-bold">
                            {formatVnd(estimatedRefundTotal)}
                          </span>
                        </div>
                      </div>

                      <div>
                        <label className="block font-label text-xs uppercase">
                          3. Mô tả chi tiết tình trạng sản phẩm (10–1000 ký tự)
                        </label>
                        <textarea
                          rows={3}
                          value={returnDesc}
                          onChange={(e) => setReturnDesc(e.target.value)}
                          placeholder="Mô tả rõ tình trạng sản phẩm, tem mác hoặc lỗi gặp phải..."
                          className="mt-1 w-full border border-ink/25 bg-bg p-2.5 font-body text-sm"
                          required
                          minLength={10}
                          maxLength={1000}
                        />
                      </div>

                      {/* Cloudinary Signed Evidence Upload */}
                      <div>
                        <label className="block font-label text-xs uppercase">
                          4. Ảnh minh chứng (1–5 ảnh, JPG/PNG/WebP ≤ 5MB)
                        </label>
                        <div className="mt-2 flex flex-wrap items-center gap-3">
                          <label
                            className={
                              isClassic
                                ? 'cursor-pointer border border-roast bg-cream px-3 py-2 font-label text-xs uppercase'
                                : 'cursor-pointer border border-ink bg-surface px-3 py-2 font-label text-xs uppercase'
                            }
                          >
                            {uploadingEvidence
                              ? 'Đang tải ảnh...'
                              : `+ Tải ảnh (${evidenceMedia.length}/5)`}
                            <input
                              type="file"
                              accept="image/jpeg,image/png,image/webp"
                              multiple
                              disabled={uploadingEvidence || evidenceMedia.length >= 5}
                              onChange={handleEvidenceUpload}
                              className="hidden"
                            />
                          </label>
                        </div>
                        {evidenceMedia.length > 0 && (
                          <div className="mt-3 flex flex-wrap gap-2">
                            {evidenceMedia.map((m, idx) => (
                              <div
                                key={m.public_id}
                                className="relative h-16 w-16 border border-ink/20 bg-media-bg"
                              >
                                <img
                                  src={m.secure_url}
                                  alt={`Minh chứng ${idx + 1}`}
                                  className="h-full w-full object-cover"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    setEvidenceMedia((prev) =>
                                      prev.filter((_, i) => i !== idx),
                                    )
                                  }
                                  className="absolute right-0 top-0 bg-ink px-1 font-mono text-[10px] text-on-ink"
                                  aria-label="Xóa ảnh"
                                >
                                  ×
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Bank Account Info (required for COD) */}
                      {order.payment_method === 'COD' && (
                        <div className="space-y-2.5 border border-ink/15 bg-surface p-3.5">
                          <p className="font-label text-xs uppercase">
                            5. Thông tin tài khoản ngân hàng nhận hoàn tiền (Bắt buộc cho đơn COD)
                          </p>
                          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                            <input
                              type="text"
                              value={bankName}
                              onChange={(e) => setBankName(e.target.value)}
                              placeholder="Ngân hàng (VD: Vietcombank)"
                              className="border border-ink/25 bg-bg px-3 py-2 font-body text-xs"
                              required
                            />
                            <input
                              type="text"
                              value={accountNumber}
                              onChange={(e) => setAccountNumber(e.target.value)}
                              placeholder="Số tài khoản (6–20 số)"
                              className="border border-ink/25 bg-bg px-3 py-2 font-mono text-xs"
                              required
                            />
                            <input
                              type="text"
                              value={accountHolder}
                              onChange={(e) => setAccountHolder(e.target.value)}
                              placeholder="Tên chủ tài khoản"
                              className="border border-ink/25 bg-bg px-3 py-2 font-body text-xs"
                              required
                            />
                          </div>
                        </div>
                      )}

                      {returnError && (
                        <p
                          className={
                            isClassic
                              ? 'font-mono text-xs text-primary'
                              : 'font-mono text-xs text-ink underline'
                          }
                        >
                          {returnError}
                        </p>
                      )}

                      <button
                        type="submit"
                        disabled={returnSubmitting || uploadingEvidence}
                        className={
                          isClassic
                            ? 'bg-primary px-5 py-2.5 font-label text-xs uppercase text-on-primary disabled:opacity-50'
                            : 'bg-ink px-5 py-2.5 font-label text-xs uppercase text-on-ink disabled:opacity-50'
                        }
                      >
                        {returnSubmitting
                          ? 'Đang gửi yêu cầu...'
                          : 'Gửi yêu cầu trả hàng'}
                      </button>
                    </form>
                  </section>
                )}

                {order.order_status === 'DELIVERED' &&
                  order.return_status === 'NONE' &&
                  remainingReturnMs <= 0 && (
                    <div className="border border-ink/15 bg-surface p-4 font-mono text-xs text-muted">
                      Đơn hàng đã quá cửa sổ 7 ngày kể từ khi giao thành công nên không thể tạo yêu cầu trả hàng mới.
                    </div>
                  )}
              </div>

              {/* Right Column: Address, Pricing Breakdown, Status History */}
              <aside className="min-w-0 space-y-6">
                {/* Pricing Summary */}
                <section
                  className={
                    isClassic
                      ? 'border-2 border-roast bg-foam p-5'
                      : 'border border-ink/15 bg-surface p-5'
                  }
                >
                  <h2 className="font-label text-xs uppercase text-subtle">
                    Chi tiết thanh toán
                  </h2>
                  <dl className="mt-3 space-y-2 font-body text-sm">
                    <div className="flex justify-between">
                      <dt className="text-muted">Tạm tính</dt>
                      <dd className="tabular-price font-mono">
                        {formatVnd(order.subtotal_amount)}
                      </dd>
                    </div>
                    {order.product_discount_amount > 0 && (
                      <div className="flex justify-between">
                        <dt className="text-muted">Giảm giá sản phẩm</dt>
                        <dd className="tabular-price font-mono">
                          -{formatVnd(order.product_discount_amount)}
                        </dd>
                      </div>
                    )}
                    <div className="flex justify-between">
                      <dt className="text-muted">Phí vận chuyển</dt>
                      <dd className="tabular-price font-mono">
                        {formatVnd(order.shipping_fee)}
                      </dd>
                    </div>
                    {order.shipping_discount_amount > 0 && (
                      <div className="flex justify-between">
                        <dt className="text-muted">Ưu đãi vận chuyển</dt>
                        <dd className="tabular-price font-mono">
                          -{formatVnd(order.shipping_discount_amount)}
                        </dd>
                      </div>
                    )}
                    <div className="flex justify-between border-t border-ink/15 pt-2.5 text-base font-semibold">
                      <dt>Tổng cộng</dt>
                      <dd className="tabular-price font-mono">
                        {formatVnd(order.grand_total)}
                      </dd>
                    </div>
                  </dl>
                </section>

                {/* Shipping Address Snapshot */}
                <section
                  className={
                    isClassic
                      ? 'border border-roast/40 bg-foam p-5'
                      : 'border border-ink/15 bg-bg p-5'
                  }
                >
                  <h2 className="font-label text-xs uppercase text-subtle">
                    Địa chỉ nhận hàng (Snapshot)
                  </h2>
                  <p className="mt-2 font-title text-sm font-semibold">
                    {order.shipping_address_snapshot.recipient_name}
                  </p>
                  <p className="font-mono text-xs text-muted">
                    {order.shipping_address_snapshot.recipient_phone}
                  </p>
                  <p className="mt-1 font-body text-xs text-muted">
                    {order.shipping_address_snapshot.street_address},{' '}
                    {order.shipping_address_snapshot.ward_name}
                    {order.shipping_address_snapshot.district_name
                      ? `, ${order.shipping_address_snapshot.district_name}`
                      : ''}
                    , {order.shipping_address_snapshot.province_name}
                  </p>
                  {order.customer_note && (
                    <p className="mt-2 border-t border-ink/10 pt-2 font-body text-xs text-subtle">
                      Ghi chú: {order.customer_note}
                    </p>
                  )}
                  {order.cancel_reason && (
                    <p className="mt-2 border-t border-ink/10 pt-2 font-mono text-xs text-muted">
                      Lý do hủy: {order.cancel_reason}
                    </p>
                  )}
                </section>

                {/* Status Audit History */}
                {order.status_history && order.status_history.length > 0 && (
                  <section
                    className={
                      isClassic
                        ? 'border border-roast/40 bg-foam p-5'
                        : 'border border-ink/15 bg-bg p-5'
                    }
                  >
                    <h2 className="font-label text-xs uppercase text-subtle">
                      Nhật ký chuyển trạng thái
                    </h2>
                    <ol className="mt-3 space-y-2.5 border-l border-ink/25 pl-3.5">
                      {[...order.status_history].reverse().map((h) => (
                        <li key={h.id} className="text-xs">
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="font-mono text-[10px] font-semibold uppercase">
                              [{h.axis}] {h.to_status}
                            </span>
                            <span className="font-mono text-[10px] text-subtle">
                              {formatDateTimeVi(h.created_at)}
                            </span>
                          </div>
                          {h.reason && (
                            <p className="mt-0.5 font-body text-[11px] text-muted">
                              {h.reason}
                            </p>
                          )}
                        </li>
                      ))}
                    </ol>
                  </section>
                )}
              </aside>
            </div>
          </div>
        )}
      </main>

      <CartDrawer />
      <EraTransitionOverlay />
      <EraSwitcherDock />
    </div>
  );
}

export function OrderDetailClient({ orderCode }: { orderCode: string }) {
  return (
    <StorefrontProvider>
      <OrderDetailInner orderCode={orderCode} />
    </StorefrontProvider>
  );
}
