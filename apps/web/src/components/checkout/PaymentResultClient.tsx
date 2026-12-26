'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { CartDrawer } from '@/components/storefront/CartDrawer';
import { CartFlightLayer } from '@/components/storefront/CartFlightLayer';
import { EraSwitcherDock } from '@/components/storefront/EraSwitcherDock';
import { EraTransitionOverlay } from '@/components/storefront/EraTransitionOverlay';
import {
  StorefrontProvider,
  useStorefront,
} from '@/components/storefront/StorefrontProvider';
import { getAccessToken, refreshSessionRequest } from '@/lib/auth-api';
import { generateIdempotencyKey } from '@/lib/orders-api';
import {
  fetchPaymentStatusRequest,
  retryPaymentRequest,
  type PaymentStatusData,
} from '@/lib/payments-api';
import { formatVnd, type Era } from '@/lib/storefront-data';

const MAX_POLL_ATTEMPTS = 5;
const POLL_INTERVAL_MS = 3_000;

const ORDER_STATUS_LABELS: Record<string, string> = {
  PENDING_PAYMENT: 'Chờ thanh toán (15 phút)',
  PENDING_CONFIRMATION: 'Chờ xác nhận (COD)',
  CONFIRMED: 'Đã xác nhận',
  PACKING: 'Đang đóng gói',
  DELIVERED: 'Đã giao hàng',
  COMPLETED: 'Hoàn tất',
  CANCELLED: 'Đã hủy',
};

const PAYMENT_STATUS_LABELS: Record<string, string> = {
  UNPAID: 'Chưa thanh toán (COD)',
  PENDING: 'Đang chờ xác nhận từ ZaloPay',
  PAID: 'Đã thanh toán thành công',
  FAILED: 'Thanh toán thất bại',
  EXPIRED: 'Hết hạn thanh toán (15 phút)',
  REFUND_PENDING: 'Chờ hoàn tiền',
  PARTIALLY_REFUNDED: 'Hoàn tiền một phần',
  REFUNDED: 'Đã hoàn tiền',
};

function formatCountdown(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const m = String(Math.floor(safe / 60)).padStart(2, '0');
  const s = String(safe % 60).padStart(2, '0');
  return `${m}:${s}`;
}

function PaymentResultInner({ orderCode }: { orderCode: string }) {
  const { era, showToast, toastMsg } = useStorefront();
  const isClassic = era === 'classic';

  const [authState, setAuthState] = useState<'checking' | 'authenticated' | 'guest'>('checking');
  const [statusData, setStatusData] = useState<PaymentStatusData | null>(null);
  const [loading, setLoading] = useState(true);
  const [polling, setPolling] = useState(false);
  const [pollCount, setPollCount] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState(0);

  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadStatus = useCallback(
    async (sync = false) => {
      if (!orderCode) {
        setLoading(false);
        setErrorMsg('Thiếu mã đơn hàng để tra cứu trạng thái thanh toán.');
        return null;
      }
      try {
        const data = await fetchPaymentStatusRequest(orderCode, sync);
        setStatusData(data);
        setRemainingSeconds(data.remaining_seconds);
        setErrorMsg(null);
        return data;
      } catch (err) {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Không thể tải trạng thái thanh toán của đơn hàng.',
        );
        return null;
      } finally {
        setLoading(false);
      }
    },
    [orderCode],
  );

  // Authenticate and fetch authoritative payment status from backend DB (NEVER trust URL params)
  useEffect(() => {
    let active = true;
    const init = async () => {
      try {
        if (!getAccessToken()) {
          await refreshSessionRequest();
        }
        if (!active) return;
        setAuthState('authenticated');
        await loadStatus(false);
      } catch {
        if (!active) return;
        setAuthState('guest');
        setLoading(false);
      }
    };
    void init();
    return () => {
      active = false;
    };
  }, [loadStatus]);

  // Poll every 3s up to 5 times (15s) when payment_status === PENDING (FR-07-07)
  useEffect(() => {
    if (
      authState !== 'authenticated' ||
      !statusData ||
      statusData.payment_status !== 'PENDING' ||
      pollCount >= MAX_POLL_ATTEMPTS
    ) {
      setPolling(false);
      return;
    }

    setPolling(true);
    pollTimerRef.current = setTimeout(() => {
      const nextCount = pollCount + 1;
      setPollCount(nextCount);
      // On final poll, request server-side active query sync in case webhook was missed
      void loadStatus(nextCount >= MAX_POLL_ATTEMPTS);
    }, POLL_INTERVAL_MS);

    return () => {
      if (pollTimerRef.current) {
        clearTimeout(pollTimerRef.current);
      }
    };
  }, [authState, statusData, pollCount, loadStatus]);

  // Live 1-second countdown while payment hold is active
  useEffect(() => {
    if (!statusData?.expires_at || statusData.order_status !== 'PENDING_PAYMENT') {
      return;
    }
    const target = new Date(statusData.expires_at).getTime();
    const tick = () => {
      setRemainingSeconds(Math.max(0, Math.floor((target - Date.now()) / 1000)));
    };
    tick();
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [statusData?.expires_at, statusData?.order_status]);

  const handleManualSync = async () => {
    setLoading(true);
    await loadStatus(true);
    showToast('Đã đối soát trạng thái thanh toán mới nhất.');
  };

  const handleRetryPayment = async () => {
    if (!statusData) return;
    setRetrying(true);
    setErrorMsg(null);
    try {
      const returnUrl = `${window.location.origin}/checkout/result?orderCode=${encodeURIComponent(statusData.order_code)}&era=${isClassic ? '1968' : '2026'}`;
      const intent = await retryPaymentRequest(
        statusData.order_code,
        generateIdempotencyKey(),
        returnUrl,
      );
      showToast(`Đã tạo phiên thanh toán lần #${intent.attempt_no}`);
      if (intent.payment_url) {
        window.location.assign(intent.payment_url);
      } else {
        await loadStatus(false);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Không thể khởi tạo phiên thanh toán lại.',
      );
      await loadStatus(false);
    } finally {
      setRetrying(false);
    }
  };

  const isPaid = statusData?.payment_status === 'PAID';
  const isExpiredOrCancelled =
    statusData?.payment_status === 'EXPIRED' ||
    statusData?.order_status === 'CANCELLED';
  const canRetryNow =
    Boolean(statusData?.can_retry) &&
    remainingSeconds >= 60 &&
    statusData?.order_status === 'PENDING_PAYMENT';

  return (
    <main
      className={
        isClassic
          ? 'min-h-screen np-paper text-on-cream pb-28'
          : 'min-h-screen bg-bg text-ink pb-28'
      }
    >
      <header
        className={
          isClassic
            ? 'border-b-4 border-double border-roast bg-foam'
            : 'border-b border-media-bg bg-bg'
        }
      >
        <div className="mx-auto flex max-w-[1280px] items-center justify-between gap-4 px-4 py-4 sm:px-gutter-lg">
          <Link
            href={isClassic ? '/?era=1968' : '/'}
            className="flex items-center gap-2.5"
          >
            <img
              src={
                isClassic
                  ? '/images/fawn_logo_v7a_heritage_1968.jpg'
                  : '/images/fawn_logo_v7b_modern_2026.jpg'
              }
              alt="Fawn Logo"
              className={
                isClassic
                  ? 'h-9 w-9 rounded-xs border border-roast object-cover'
                  : 'h-9 w-9 border border-ink object-cover'
              }
            />
            <span
              className={
                isClassic
                  ? 'font-display text-2xl text-roast'
                  : 'font-headline text-xl font-semibold uppercase tracking-[0.06em] text-ink'
              }
            >
              FAWN
            </span>
          </Link>
          <Link
            href={isClassic ? '/account?era=1968' : '/account'}
            className={
              isClassic
                ? 'font-label text-label-md uppercase text-primary hover:underline'
                : 'font-label text-label-md uppercase text-ink hover:underline'
            }
          >
            Về tài khoản →
          </Link>
        </div>
      </header>

      <div className="mx-auto max-w-[920px] px-4 py-10 sm:px-gutter-lg">
        {authState === 'checking' || loading ? (
          <div
            className={
              isClassic
                ? 'border-2 border-roast bg-foam p-8 font-mono text-sm'
                : 'border border-ink bg-surface p-8 font-mono text-sm'
            }
          >
            Đang xác minh trạng thái thanh toán từ hệ thống...
          </div>
        ) : authState === 'guest' ? (
          <section
            className={
              isClassic
                ? 'border-2 border-roast bg-foam p-8'
                : 'border border-ink bg-bg p-8'
            }
          >
            <p
              className={
                isClassic
                  ? 'font-label text-label-lg uppercase text-primary'
                  : 'font-label text-label-lg uppercase text-ink'
              }
            >
              Xác thực tài khoản
            </p>
            <h1
              className={
                isClassic
                  ? 'mt-2 font-display text-headline-md text-roast'
                  : 'mt-2 font-headline text-headline-md text-ink'
              }
            >
              Đăng nhập để xem kết quả thanh toán
            </h1>
            <Link
              href={`/login?returnUrl=${encodeURIComponent(`/checkout/result?orderCode=${orderCode}`)}`}
              className={
                isClassic
                  ? 'mt-5 inline-block bg-primary px-6 py-3 font-label text-label-lg uppercase text-on-primary'
                  : 'mt-5 inline-block bg-ink px-6 py-3 font-label text-label-lg uppercase text-on-ink'
              }
            >
              Đăng nhập ngay
            </Link>
          </section>
        ) : !statusData ? (
          <section
            className={
              isClassic
                ? 'border-2 border-roast bg-foam p-8'
                : 'border border-ink bg-bg p-8'
            }
          >
            <p
              className={
                isClassic
                  ? 'font-label text-label-lg uppercase text-primary'
                  : 'font-label text-label-lg uppercase text-ink'
              }
            >
              Không tìm thấy giao dịch
            </p>
            <p className="mt-2 font-body text-body-md text-muted">
              {errorMsg ?? 'Không tìm thấy đơn hàng hoặc giao dịch không thuộc tài khoản của bạn.'}
            </p>
            <Link
              href={isClassic ? '/catalog?era=1968' : '/catalog'}
              className={
                isClassic
                  ? 'mt-5 inline-block bg-primary px-6 py-3 font-label text-label-md uppercase text-on-primary'
                  : 'mt-5 inline-block bg-ink px-6 py-3 font-label text-label-md uppercase text-on-ink'
              }
            >
              Quay lại cửa hàng
            </Link>
          </section>
        ) : (
          <section
            className={
              isClassic
                ? 'receipt-torn border-2 border-roast bg-foam p-6 sm:p-8'
                : 'border border-ink bg-bg p-6 sm:p-8'
            }
          >
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-roast/20 pb-5">
              <div>
                <p
                  className={
                    isClassic
                      ? 'font-label text-label-lg uppercase text-primary'
                      : 'font-label text-label-lg uppercase text-ink'
                  }
                >
                  {isPaid
                    ? isClassic
                      ? 'BIÊN LAI ĐÃ THANH TOÁN'
                      : 'PAYMENT CONFIRMED'
                    : isExpiredOrCancelled
                      ? 'PHIÊN THANH TOÁN ĐÃ ĐÓNG'
                      : 'KẾT QUẢ THANH TOÁN'}
                </p>
                <h1
                  className={
                    isClassic
                      ? 'mt-1 font-display text-headline-md text-roast'
                      : 'mt-1 font-headline text-headline-md text-ink'
                  }
                >
                  {statusData.order_code}
                </h1>
                <p className="mt-1 font-mono text-xs text-subtle">
                  Phương thức: {statusData.method} · Số tiền:{' '}
                  <span className="tabular-price font-semibold text-ink">
                    {formatVnd(statusData.amount)}
                  </span>
                </p>
              </div>

              {statusData.order_status === 'PENDING_PAYMENT' &&
                statusData.expires_at && (
                  <div
                    className={
                      isClassic
                        ? 'border border-primary bg-foam px-4 py-2 text-right'
                        : 'border border-ink bg-surface px-4 py-2 text-right'
                    }
                  >
                    <p
                      className={
                        isClassic
                          ? 'font-mono text-[10px] uppercase tracking-wider text-primary'
                          : 'font-mono text-[10px] uppercase tracking-wider text-ink'
                      }
                    >
                      Thời hạn giữ kho còn lại
                    </p>
                    <p
                      className={
                        isClassic
                          ? 'tabular-price font-mono text-xl font-bold text-primary'
                          : 'tabular-price font-mono text-xl font-bold text-ink'
                      }
                    >
                      {formatCountdown(remainingSeconds)}
                    </p>
                  </div>
                )}
            </div>

            {errorMsg && (
              <div
                className={
                  isClassic
                    ? 'mt-4 border border-primary bg-cream px-4 py-3 font-body text-sm text-primary'
                    : 'mt-4 border border-ink bg-surface px-4 py-3 font-body text-sm text-ink'
                }
              >
                {errorMsg}
              </div>
            )}

            {polling && (
              <div className="mt-4 border border-ink/20 bg-surface px-4 py-3 font-mono text-xs text-muted">
                Đang xác nhận giao dịch với ZaloPay ({pollCount}/{MAX_POLL_ATTEMPTS})... Trạng thái luôn được đối chiếu trực tiếp từ máy chủ.
              </div>
            )}

            {statusData.late_payment_flag && (
              <div
                className={
                  isClassic
                    ? 'mt-4 border border-primary bg-cream px-4 py-3 font-body text-sm text-primary'
                    : 'mt-4 border border-ink bg-surface px-4 py-3 font-body text-sm text-ink'
                }
              >
                Hệ thống ghi nhận giao dịch thanh toán trễ sau khi đơn đã hết hạn 15 phút. Đơn hàng đã được chuyển sang diện chờ hoàn tiền 100% (`REFUND_PENDING`).
              </div>
            )}

            <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div
                className={
                  isClassic
                    ? 'border border-roast/30 bg-cream p-4'
                    : 'border border-media-bg bg-surface p-4'
                }
              >
                <p className="font-mono text-[10px] uppercase tracking-wider text-subtle">
                  Trạng thái đơn hàng
                </p>
                <p className="mt-1 font-label text-label-lg uppercase">
                  {ORDER_STATUS_LABELS[statusData.order_status] ??
                    statusData.order_status}
                </p>
              </div>
              <div
                className={
                  isClassic
                    ? 'border border-roast/30 bg-cream p-4'
                    : 'border border-media-bg bg-surface p-4'
                }
              >
                <p className="font-mono text-[10px] uppercase tracking-wider text-subtle">
                  Trạng thái thanh toán
                </p>
                <p className="mt-1 font-label text-label-lg uppercase">
                  {PAYMENT_STATUS_LABELS[statusData.payment_status] ??
                    statusData.payment_status}
                </p>
              </div>
            </div>

            {statusData.latest_attempt && (
              <div className="mt-4 border border-roast/20 p-4 font-mono text-xs text-muted">
                <p>
                  Lần thử gần nhất: #{statusData.latest_attempt.attempt_no} /{' '}
                  {statusData.max_attempts} · Mã giao dịch:{' '}
                  <span className="text-ink">
                    {statusData.latest_attempt.app_trans_id}
                  </span>
                </p>
                {statusData.latest_attempt.gateway_transaction_id && (
                  <p className="mt-1">
                    Mã ZaloPay:{' '}
                    <span className="text-ink">
                      {statusData.latest_attempt.gateway_transaction_id}
                    </span>
                  </p>
                )}
              </div>
            )}

            <div className="mt-6 flex flex-wrap gap-3">
              {canRetryNow && (
                <button
                  type="button"
                  disabled={retrying}
                  onClick={() => void handleRetryPayment()}
                  className={
                    isClassic
                      ? 'bg-primary px-6 py-3 font-label text-label-md uppercase text-on-primary disabled:opacity-50'
                      : 'bg-ink px-6 py-3 font-label text-label-md uppercase text-on-ink disabled:opacity-50'
                  }
                >
                  {retrying ? 'Đang tạo phiên mới...' : 'Thanh toán lại (ZaloPay)'}
                </button>
              )}

              {statusData.payment_status === 'PENDING' && (
                <button
                  type="button"
                  onClick={() => void handleManualSync()}
                  className="border border-ink px-5 py-3 font-label text-label-md uppercase hover:bg-surface"
                >
                  Kiểm tra lại trạng thái
                </button>
              )}

              <Link
                href={isClassic ? '/catalog?era=1968' : '/catalog'}
                className="border border-roast/40 px-5 py-3 font-label text-label-md uppercase hover:bg-surface"
              >
                Tiếp tục mua sắm
              </Link>
            </div>

            {!canRetryNow &&
              statusData.order_status === 'PENDING_PAYMENT' &&
              statusData.retry_disabled_reason && (
                <p className="mt-3 font-body text-xs text-muted">
                  {statusData.retry_disabled_reason}
                </p>
              )}
          </section>
        )}
      </div>

      {toastMsg && (
        <div className="fixed bottom-24 right-5 z-50 border border-roast bg-roast px-4 py-2 font-mono text-xs text-on-roast">
          {toastMsg}
        </div>
      )}

      <CartDrawer />
      <CartFlightLayer />
      <EraTransitionOverlay />
      <EraSwitcherDock />
    </main>
  );
}

export function PaymentResultClient({
  initialEra,
  orderCode,
}: {
  initialEra: Era;
  orderCode: string;
}) {
  return (
    <StorefrontProvider initialEra={initialEra}>
      <PaymentResultInner orderCode={orderCode} />
    </StorefrontProvider>
  );
}
