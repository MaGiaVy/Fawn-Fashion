'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CartDrawer } from '@/components/storefront/CartDrawer';
import { CartFlightLayer } from '@/components/storefront/CartFlightLayer';
import { EraSwitcherDock } from '@/components/storefront/EraSwitcherDock';
import { EraTransitionOverlay } from '@/components/storefront/EraTransitionOverlay';
import {
  StorefrontProvider,
  useStorefront,
} from '@/components/storefront/StorefrontProvider';
import {
  AuthApiError,
  createAddressRequest,
  fetchAddressesRequest,
  fetchShippingLocations,
  getAccessToken,
  refreshSessionRequest,
  type ShippingLocationItem,
  type UserAddressData,
} from '@/lib/auth-api';
import {
  createOrderRequest,
  estimateFallbackShippingFee,
  generateIdempotencyKey,
  ORDER_COD_MAX_AMOUNT,
  type OrderData,
} from '@/lib/orders-api';
import { initPaymentRequest } from '@/lib/payments-api';
import {
  calculateShippingFeeRequest,
  type ShippingFeeQuoteData,
} from '@/lib/shipping-api';
import { formatVnd, type Era } from '@/lib/storefront-data';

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
  UNPAID: 'Chưa thanh toán',
  PENDING: 'Đang chờ cổng thanh toán',
  PAID: 'Đã thanh toán',
  FAILED: 'Thanh toán thất bại',
  EXPIRED: 'Hết hạn thanh toán',
  REFUND_PENDING: 'Chờ hoàn tiền',
  PARTIALLY_REFUNDED: 'Hoàn tiền một phần',
  REFUNDED: 'Đã hoàn tiền',
};

const SHIPMENT_STATUS_LABELS: Record<string, string> = {
  NOT_CREATED: 'Chưa tạo vận đơn',
  READY_TO_PICK: 'Chờ bàn giao GHN',
  PICKING: 'Đang lấy hàng',
  PICKED_UP: 'Đã bàn giao vận chuyển',
  IN_TRANSIT: 'Đang trung chuyển',
  OUT_FOR_DELIVERY: 'Đang giao hàng',
  DELIVERED: 'Giao thành công',
  DELIVERY_FAILED: 'Giao thất bại',
  RETURNING: 'Đang hoàn kho',
  RETURNED: 'Đã hoàn kho',
  CANCELLED: 'Hủy vận đơn',
};

const RETURN_STATUS_LABELS: Record<string, string> = {
  NONE: 'Không có yêu cầu trả hàng',
  REQUESTED: 'Đã gửi yêu cầu trả hàng',
  APPROVED: 'Đã duyệt trả hàng',
  REJECTED: 'Từ chối trả hàng',
  RETURN_SHIPPING: 'Đang gửi hàng hoàn',
  ITEM_RECEIVED: 'Kho đã nhận hàng hoàn',
  REFUND_PENDING: 'Chờ hoàn tiền',
  REFUNDED: 'Đã hoàn tiền',
  CANCELLED_BY_CUSTOMER: 'Khách đã hủy yêu cầu',
};

function formatCountdown(ms: number): string {
  const safe = Math.max(0, Math.floor(ms / 1000));
  const m = String(Math.floor(safe / 60)).padStart(2, '0');
  const s = String(safe % 60).padStart(2, '0');
  return `${m}:${s}`;
}

function CheckoutPageInner() {
  const {
    era,
    cartData,
    cartLoading,
    summary,
    refreshCart,
    applyCouponCode,
    removeCouponCode,
    toastMsg,
    showToast,
  } = useStorefront();

  const isClassic = era === 'classic';

  const [authState, setAuthState] = useState<'checking' | 'authenticated' | 'guest'>('checking');
  const [addresses, setAddresses] = useState<UserAddressData[]>([]);
  const [selectedAddressId, setSelectedAddressId] = useState<string>('');
  const [paymentMethod, setPaymentMethod] = useState<'COD' | 'ZALOPAY'>('COD');
  const [customerNote, setCustomerNote] = useState('');
  const [couponInput, setCouponInput] = useState('');
  const [couponBusy, setCouponBusy] = useState(false);

  // Inline GHN 2-level new address form
  const [showNewAddress, setShowNewAddress] = useState(false);
  const [provinces, setProvinces] = useState<ShippingLocationItem[]>([]);
  const [wards, setWards] = useState<ShippingLocationItem[]>([]);
  const [newRecipientName, setNewRecipientName] = useState('');
  const [newRecipientPhone, setNewRecipientPhone] = useState('');
  const [newProvinceId, setNewProvinceId] = useState<number | ''>('');
  const [newWardCode, setNewWardCode] = useState('');
  const [newStreetAddress, setNewStreetAddress] = useState('');
  const [newAddressType, setNewAddressType] = useState<'HOME' | 'OFFICE'>('HOME');
  const [savingAddress, setSavingAddress] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [initiatingPayment, setInitiatingPayment] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [createdOrder, setCreatedOrder] = useState<OrderData | null>(null);
  const [remainingMs, setRemainingMs] = useState<number>(15 * 60 * 1000);
  const [shippingQuote, setShippingQuote] = useState<ShippingFeeQuoteData | null>(
    null,
  );
  const [quotingShipping, setQuotingShipping] = useState(false);

  // Stable Idempotency-Key per checkout payload fingerprint
  const idempotencyKeyRef = useRef<string>(generateIdempotencyKey());
  const payloadFingerprintRef = useRef<string>('');

  const loadAddresses = useCallback(async () => {
    const res = await fetchAddressesRequest();
    setAddresses(res.items);
    if (res.items.length > 0) {
      const def = res.items.find((a) => a.is_default) ?? res.items[0];
      setSelectedAddressId((prev) =>
        prev && res.items.some((a) => a.id === prev) ? prev : def.id,
      );
      setShowNewAddress(false);
    } else {
      setShowNewAddress(true);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const init = async () => {
      try {
        if (!getAccessToken()) {
          await refreshSessionRequest();
        }
        if (!active) return;
        setAuthState('authenticated');
        await Promise.all([refreshCart(), loadAddresses()]);
      } catch {
        if (!active) return;
        setAuthState('guest');
      }
    };
    void init();
    return () => {
      active = false;
    };
  }, [refreshCart, loadAddresses]);

  useEffect(() => {
    if (!showNewAddress || provinces.length > 0) return;
    fetchShippingLocations({ level: 'province' })
      .then((res) => setProvinces(res.items))
      .catch(() => setProvinces([]));
  }, [showNewAddress, provinces.length]);

  useEffect(() => {
    if (!newProvinceId) {
      setWards([]);
      setNewWardCode('');
      return;
    }
    fetchShippingLocations({ level: 'ward', province_id: Number(newProvinceId) })
      .then((res) => setWards(res.items))
      .catch(() => setWards([]));
  }, [newProvinceId]);

  // 15:00 live countdown when an online order is created (or previewing ZaloPay hold)
  useEffect(() => {
    if (!createdOrder?.payment_expires_at) return;
    const target = new Date(createdOrder.payment_expires_at).getTime();
    const tick = () => setRemainingMs(Math.max(0, target - Date.now()));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [createdOrder?.payment_expires_at]);

  const selectedItems = useMemo(
    () =>
      (cartData?.items ?? []).filter(
        (i) => i.is_selected && i.line_status === 'AVAILABLE',
      ),
    [cartData?.items],
  );

  const selectedAddress = useMemo(
    () => addresses.find((a) => a.id === selectedAddressId) ?? null,
    [addresses, selectedAddressId],
  );

  const subtotal = useMemo(
    () => selectedItems.reduce((sum, i) => sum + i.current_price * i.quantity, 0),
    [selectedItems],
  );

  // Query authoritative GHN shipping fee whenever address or selected items change
  useEffect(() => {
    if (
      authState !== 'authenticated' ||
      !selectedAddressId ||
      selectedItems.length === 0
    ) {
      setShippingQuote(null);
      return;
    }

    let active = true;
    setQuotingShipping(true);
    calculateShippingFeeRequest({
      address_id: selectedAddressId,
      items: selectedItems.map((i) => ({
        sku_id: i.sku_id,
        quantity: i.quantity,
      })),
    })
      .then((quote) => {
        if (active) setShippingQuote(quote);
      })
      .catch(() => {
        if (active) setShippingQuote(null);
      })
      .finally(() => {
        if (active) setQuotingShipping(false);
      });

    return () => {
      active = false;
    };
  }, [authState, selectedAddressId, selectedItems]);

  const shippingFee = useMemo(
    () =>
      shippingQuote
        ? shippingQuote.shipping_fee
        : estimateFallbackShippingFee(subtotal, selectedAddress?.province_id),
    [shippingQuote, subtotal, selectedAddress?.province_id],
  );

  const productDiscount = summary.productDiscount;
  const freeshipCoupon = (cartData?.applied_coupons ?? []).find(
    (c) => c.type === 'FREE_SHIPPING',
  );
  const shippingDiscount = freeshipCoupon
    ? freeshipCoupon.max_discount_amount != null
      ? Math.min(shippingFee, freeshipCoupon.max_discount_amount)
      : freeshipCoupon.discount_amount > 0
        ? Math.min(shippingFee, freeshipCoupon.discount_amount)
        : shippingFee
    : 0;
  const grandTotal = Math.max(
    0,
    subtotal - productDiscount + Math.max(0, shippingFee - shippingDiscount),
  );
  const codDisabled = grandTotal > ORDER_COD_MAX_AMOUNT;

  useEffect(() => {
    if (codDisabled && paymentMethod === 'COD') {
      setPaymentMethod('ZALOPAY');
    }
  }, [codDisabled, paymentMethod]);

  const handleSaveNewAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProvinceId || !newWardCode) {
      setErrorMsg('Vui lòng chọn Tỉnh/Thành phố và Phường/Xã.');
      return;
    }
    setSavingAddress(true);
    setErrorMsg(null);
    try {
      const created = await createAddressRequest({
        recipient_name: newRecipientName.trim(),
        recipient_phone: newRecipientPhone.trim(),
        province_id: Number(newProvinceId),
        ward_code: newWardCode,
        street_address: newStreetAddress.trim(),
        address_type: newAddressType,
        is_default: addresses.length === 0,
      });
      await loadAddresses();
      setSelectedAddressId(created.id);
      setShowNewAddress(false);
      setNewRecipientName('');
      setNewRecipientPhone('');
      setNewStreetAddress('');
      showToast('Đã lưu địa chỉ giao hàng mới.');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Không thể lưu địa chỉ giao hàng.',
      );
    } finally {
      setSavingAddress(false);
    }
  };

  const handleApplyCoupon = async () => {
    const code = couponInput.trim();
    if (!code) return;
    setCouponBusy(true);
    try {
      await applyCouponCode(code);
      setCouponInput('');
    } finally {
      setCouponBusy(false);
    }
  };

  const handleStartZaloPay = async () => {
    if (!createdOrder) return;
    setInitiatingPayment(true);
    setErrorMsg(null);
    try {
      const returnUrl = `${window.location.origin}/checkout/result?orderCode=${encodeURIComponent(createdOrder.order_code)}&era=${isClassic ? '1968' : '2026'}`;
      const intent = await initPaymentRequest(
        {
          order_code: createdOrder.order_code,
          payment_method: 'ZALOPAY',
          return_url: returnUrl,
        },
        generateIdempotencyKey(),
      );
      if (intent.payment_url) {
        window.location.assign(intent.payment_url);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Không thể khởi tạo liên kết thanh toán ZaloPay.',
      );
    } finally {
      setInitiatingPayment(false);
    }
  };

  const handlePlaceOrder = async () => {
    if (!selectedAddressId) {
      setErrorMsg('Vui lòng chọn hoặc thêm địa chỉ giao hàng.');
      return;
    }
    if (selectedItems.length === 0) {
      setErrorMsg('Không có sản phẩm hợp lệ nào được chọn trong giỏ hàng.');
      return;
    }

    const payload = {
      address_id: selectedAddressId,
      payment_method: paymentMethod,
      items: selectedItems.map((i) => ({
        sku_id: i.sku_id,
        quantity: i.quantity,
      })),
      coupon_codes: (cartData?.applied_coupons ?? []).map((c) => c.code),
      expected_total: grandTotal,
      ...(customerNote.trim() ? { customer_note: customerNote.trim() } : {}),
    };

    const fingerprint = JSON.stringify(payload);
    if (payloadFingerprintRef.current !== fingerprint) {
      payloadFingerprintRef.current = fingerprint;
      idempotencyKeyRef.current = generateIdempotencyKey();
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const order = await createOrderRequest(payload, idempotencyKeyRef.current);
      setCreatedOrder(order);
      await refreshCart();
      showToast(`Đặt hàng thành công: ${order.order_code}`);
    } catch (err) {
      if (err instanceof AuthApiError && err.code === 'PRICE_CHANGED') {
        await refreshCart();
        idempotencyKeyRef.current = generateIdempotencyKey();
        setErrorMsg(
          'Giá hoặc tổng đơn hàng vừa thay đổi. Giỏ hàng đã được cập nhật, vui lòng kiểm tra lại và bấm Đặt hàng.',
        );
      } else if (err instanceof AuthApiError && err.code === 'INVENTORY_INSUFFICIENT_STOCK') {
        await refreshCart();
        idempotencyKeyRef.current = generateIdempotencyKey();
        setErrorMsg(err.message);
      } else {
        setErrorMsg(
          err instanceof Error ? err.message : 'Không thể tạo đơn hàng.',
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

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
          <div className="flex items-center gap-3">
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
            <span className="hidden font-mono text-[10px] uppercase tracking-wider text-subtle sm:inline">
              {isClassic ? '1968 · Hóa Đơn Đặt Hàng' : '2026 · Flagship Checkout'}
            </span>
          </div>
          <Link
            href={isClassic ? '/cart?era=1968' : '/cart'}
            className={
              isClassic
                ? 'font-label text-label-md uppercase text-primary hover:underline'
                : 'font-label text-label-md uppercase text-ink hover:underline'
            }
          >
            ← Quay lại giỏ hàng
          </Link>
        </div>
      </header>

      <div className="mx-auto max-w-[1280px] px-4 py-8 sm:px-gutter-lg">
        {authState === 'checking' ? (
          <div
            className={
              isClassic
                ? 'border-2 border-roast bg-foam p-8 font-mono text-sm'
                : 'border border-media-bg bg-surface p-8 font-mono text-sm'
            }
          >
            Đang kiểm tra phiên đăng nhập và tải sổ địa chỉ...
          </div>
        ) : authState === 'guest' ? (
          <section
            className={
              isClassic
                ? 'border-2 border-roast bg-foam p-8'
                : 'border border-ink bg-bg p-8'
            }
          >
            <p className="font-label text-label-lg uppercase text-primary">
              Yêu cầu đăng nhập · Không hỗ trợ Guest Checkout
            </p>
            <h1
              className={
                isClassic
                  ? 'mt-2 font-display text-headline-md text-roast'
                  : 'mt-2 font-headline text-headline-md text-ink'
              }
            >
              Đăng nhập để hoàn tất đặt hàng
            </h1>
            <p className="mt-2 max-w-xl font-body text-body-md text-muted">
              Giỏ hàng của bạn sẽ được hợp nhất tự động sau khi đăng nhập để giữ tồn kho và áp mã giảm giá an toàn.
            </p>
            <Link
              href={`/login?returnUrl=${encodeURIComponent(isClassic ? '/checkout?era=1968' : '/checkout')}`}
              className={
                isClassic
                  ? 'mt-5 inline-block bg-primary px-6 py-3 font-label text-label-lg uppercase text-on-primary'
                  : 'mt-5 inline-block bg-ink px-6 py-3 font-label text-label-lg uppercase text-on-ink'
              }
            >
              Đăng nhập ngay
            </Link>
          </section>
        ) : createdOrder ? (
          <section
            className={
              isClassic
                ? 'receipt-torn border-2 border-roast bg-foam p-6 sm:p-8'
                : 'border border-ink bg-bg p-6 sm:p-8'
            }
          >
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-roast/20 pb-5">
              <div>
                <p className="font-label text-label-lg uppercase text-primary">
                  {isClassic ? 'BIÊN LAI XÁC NHẬN ĐƠN HÀNG' : 'ORDER CONFIRMED'}
                </p>
                <h1
                  className={
                    isClassic
                      ? 'mt-1 font-display text-headline-md text-roast'
                      : 'mt-1 font-headline text-headline-md text-ink'
                  }
                >
                  {createdOrder.order_code}
                </h1>
              </div>
              {createdOrder.payment_expires_at && (
                <div className="border border-primary bg-foam px-4 py-2 text-right">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-primary">
                    Giữ kho thanh toán ZaloPay
                  </p>
                  <p className="tabular-price font-mono text-lg font-bold text-primary">
                    {formatCountdown(remainingMs)}
                  </p>
                </div>
              )}
            </div>

            {/* 4 Independent Status Axes */}
            <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {[
                {
                  axis: 'Trạng thái đơn',
                  value:
                    ORDER_STATUS_LABELS[createdOrder.order_status] ??
                    createdOrder.order_status,
                },
                {
                  axis: 'Thanh toán',
                  value:
                    PAYMENT_STATUS_LABELS[createdOrder.payment_status] ??
                    createdOrder.payment_status,
                },
                {
                  axis: 'Vận chuyển',
                  value:
                    SHIPMENT_STATUS_LABELS[createdOrder.shipment_status] ??
                    createdOrder.shipment_status,
                },
                {
                  axis: 'Đổi / Trả hàng',
                  value:
                    RETURN_STATUS_LABELS[createdOrder.return_status] ??
                    createdOrder.return_status,
                },
              ].map((s) => (
                <div
                  key={s.axis}
                  className={
                    isClassic
                      ? 'border border-roast/30 bg-cream p-3'
                      : 'border border-media-bg bg-surface p-3'
                  }
                >
                  <p className="font-mono text-[10px] uppercase tracking-wider text-subtle">
                    {s.axis}
                  </p>
                  <p className="mt-1 font-label text-label-md uppercase">
                    {s.value}
                  </p>
                </div>
              ))}
            </div>

            {/* Immutable Snapshot Summary */}
            <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[1fr_340px]">
              <div className="space-y-3">
                <h2 className="font-label text-label-lg uppercase">
                  Chi tiết sản phẩm (Snapshot bất biến · Màu vải thật 100%)
                </h2>
                {createdOrder.items.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center gap-4 border border-roast/20 p-3"
                  >
                    <img
                      src={item.image_url_snapshot || '/images/look_blazer_sand.jpg'}
                      alt={item.product_name_snapshot}
                      className="h-20 w-16 shrink-0 bg-media-bg object-cover"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-title font-medium">
                        {item.product_name_snapshot}
                      </p>
                      <p className="font-mono text-[11px] text-subtle">
                        {item.variant_label_snapshot} · {item.sku_snapshot} · SL: {item.quantity}
                      </p>
                      {item.allocated_discount > 0 && (
                        <p className="font-mono text-[11px] text-primary">
                          Phân bổ giảm giá: -{formatVnd(item.allocated_discount)}
                        </p>
                      )}
                    </div>
                    <div className="text-right font-mono text-[13px]">
                      <p className="tabular-price font-semibold">
                        {formatVnd(item.line_total)}
                      </p>
                    </div>
                  </div>
                ))}
              </div>

              <div className="space-y-4 border border-roast/25 p-4">
                <div>
                  <p className="font-mono text-[10px] uppercase text-subtle">
                    Địa chỉ giao hàng (Snapshot)
                  </p>
                  <p className="mt-1 font-title text-sm font-medium">
                    {createdOrder.shipping_address_snapshot.recipient_name} ·{' '}
                    {createdOrder.shipping_address_snapshot.recipient_phone}
                  </p>
                  <p className="font-body text-xs text-muted">
                    {createdOrder.shipping_address_snapshot.street_address},{' '}
                    {createdOrder.shipping_address_snapshot.ward_name},{' '}
                    {createdOrder.shipping_address_snapshot.province_name}
                  </p>
                </div>

                <div className="space-y-1.5 border-t border-roast/20 pt-3 font-mono text-[13px]">
                  <div className="flex justify-between">
                    <span className="text-subtle">Tiền hàng</span>
                    <span className="tabular-price">
                      {formatVnd(createdOrder.subtotal_amount)}
                    </span>
                  </div>
                  {createdOrder.product_discount_amount > 0 && (
                    <div className="flex justify-between text-primary">
                      <span>Giảm giá Coupon</span>
                      <span className="tabular-price">
                        -{formatVnd(createdOrder.product_discount_amount)}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span className="text-subtle">Phí vận chuyển</span>
                    <span className="tabular-price">
                      {formatVnd(createdOrder.shipping_fee)}
                    </span>
                  </div>
                  {createdOrder.shipping_discount_amount > 0 && (
                    <div className="flex justify-between text-primary">
                      <span>Giảm phí ship</span>
                      <span className="tabular-price">
                        -{formatVnd(createdOrder.shipping_discount_amount)}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between border-t border-roast/20 pt-2 text-base font-semibold">
                    <span>Tổng thanh toán</span>
                    <span className="tabular-price">
                      {formatVnd(createdOrder.grand_total)}
                    </span>
                  </div>
                </div>

                <div className="flex flex-col gap-2 pt-2">
                  {createdOrder.payment_method === 'ZALOPAY' &&
                    createdOrder.order_status === 'PENDING_PAYMENT' && (
                      <>
                        <button
                          type="button"
                          disabled={initiatingPayment || remainingMs <= 0}
                          onClick={() => void handleStartZaloPay()}
                          className={
                            isClassic
                              ? 'block w-full bg-primary py-2.5 text-center font-label text-label-md uppercase text-on-primary disabled:opacity-50'
                              : 'block w-full bg-ink py-2.5 text-center font-label text-label-md uppercase text-on-ink disabled:opacity-50'
                          }
                        >
                          {initiatingPayment
                            ? 'Đang chuyển sang ZaloPay...'
                            : 'Thanh toán qua ZaloPay ngay'}
                        </button>
                        <Link
                          href={`/checkout/result?orderCode=${encodeURIComponent(createdOrder.order_code)}&era=${isClassic ? '1968' : '2026'}`}
                          className={
                            isClassic
                              ? 'block w-full border border-primary py-2.5 text-center font-label text-label-md uppercase text-primary'
                              : 'block w-full border border-ink py-2.5 text-center font-label text-label-md uppercase text-ink'
                          }
                        >
                          Theo dõi & Thanh toán lại
                        </Link>
                      </>
                    )}
                  <Link
                    href={isClassic ? '/catalog?era=1968' : '/catalog'}
                    className={
                      createdOrder.payment_method === 'ZALOPAY' &&
                      createdOrder.order_status === 'PENDING_PAYMENT'
                        ? 'block w-full border border-roast py-2.5 text-center font-label text-label-md uppercase'
                        : isClassic
                          ? 'block w-full bg-primary py-2.5 text-center font-label text-label-md uppercase text-on-primary'
                          : 'block w-full bg-ink py-2.5 text-center font-label text-label-md uppercase text-on-ink'
                    }
                  >
                    Tiếp tục mua sắm
                  </Link>
                  <Link
                    href={isClassic ? '/account?era=1968' : '/account'}
                    className="block w-full border border-roast py-2.5 text-center font-label text-label-md uppercase"
                  >
                    Về tài khoản
                  </Link>
                </div>
              </div>
            </div>
          </section>
        ) : (
          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[1fr_390px]">
            <section className="min-w-0 space-y-6">
              <div>
                <p className="font-label text-label-lg uppercase text-primary">
                  {isClassic
                    ? 'Thanh toán · Màu vải thật 100% · Giữ kho 15 phút'
                    : 'CHECKOUT · TRUE COLOR · 15-MIN HOLD'}
                </p>
                <h1
                  className={
                    isClassic
                      ? 'font-display text-headline-md text-roast'
                      : 'font-headline text-headline-md text-ink'
                  }
                >
                  {isClassic ? 'Hoàn tất hóa đơn đặt may' : 'Thanh toán đơn hàng'}
                </h1>
              </div>

              {errorMsg && (
                <div
                  role="alert"
                  className="border border-primary bg-foam px-4 py-3 font-mono text-[12px] text-primary"
                >
                  {errorMsg}
                </div>
              )}

              {/* Step 1: GHN 2-Level Address Book */}
              <div
                className={
                  isClassic
                    ? 'border-2 border-roast bg-foam p-5'
                    : 'border border-media-bg bg-surface p-5'
                }
              >
                <div className="flex items-center justify-between gap-3">
                  <h2 className="font-label text-label-lg uppercase">
                    1. Địa chỉ giao hàng (GHN 2 cấp)
                  </h2>
                  <button
                    type="button"
                    onClick={() => setShowNewAddress((v) => !v)}
                    className="font-label text-[11px] uppercase text-primary hover:underline"
                  >
                    {showNewAddress ? 'Đóng form mới' : '+ Thêm địa chỉ mới'}
                  </button>
                </div>

                {addresses.length > 0 && (
                  <div className="mt-4 space-y-2.5">
                    {addresses.map((addr) => {
                      const active = addr.id === selectedAddressId;
                      return (
                        <label
                          key={addr.id}
                          className={`flex cursor-pointer items-start gap-3 border p-3.5 transition-colors ${
                            active
                              ? isClassic
                                ? 'border-2 border-primary bg-cream'
                                : 'border-ink bg-bg'
                              : isClassic
                                ? 'border-roast/25 bg-foam'
                                : 'border-media-bg bg-bg'
                          }`}
                        >
                          <input
                            type="radio"
                            name="shipping_address"
                            checked={active}
                            onChange={() => setSelectedAddressId(addr.id)}
                            className="mt-1 accent-primary"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-title text-sm font-semibold">
                                {addr.recipient_name}
                              </span>
                              <span className="font-mono text-xs text-subtle">
                                {addr.recipient_phone}
                              </span>
                              <span className="border border-roast/30 px-1.5 py-0.5 font-mono text-[10px] uppercase">
                                {addr.address_type === 'OFFICE' ? 'Văn phòng' : 'Nhà riêng'}
                              </span>
                              {addr.is_default && (
                                <span className="font-mono text-[10px] uppercase text-primary">
                                  Mặc định
                                </span>
                              )}
                            </div>
                            <p className="mt-1 font-body text-xs text-muted">
                              {addr.street_address}, {addr.ward_name}, {addr.province_name}
                            </p>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                )}

                {showNewAddress && (
                  <form
                    onSubmit={(e) => void handleSaveNewAddress(e)}
                    className="mt-4 space-y-3 border-t border-roast/20 pt-4"
                  >
                    <p className="font-mono text-[11px] uppercase text-subtle">
                      Thêm địa chỉ giao hàng mới (Tỉnh/TP → Phường/Xã)
                    </p>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <input
                        type="text"
                        required
                        value={newRecipientName}
                        onChange={(e) => setNewRecipientName(e.target.value)}
                        placeholder="Họ tên người nhận"
                        className="border border-roast/40 bg-bg px-3 py-2 font-body text-sm"
                      />
                      <input
                        type="tel"
                        required
                        value={newRecipientPhone}
                        onChange={(e) => setNewRecipientPhone(e.target.value)}
                        placeholder="Số điện thoại (09xxxxxxxx)"
                        className="border border-roast/40 bg-bg px-3 py-2 font-mono text-sm"
                      />
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <select
                        required
                        value={newProvinceId}
                        onChange={(e) =>
                          setNewProvinceId(e.target.value ? Number(e.target.value) : '')
                        }
                        className="border border-roast/40 bg-bg px-3 py-2 font-body text-sm"
                      >
                        <option value="">Chọn Tỉnh / Thành phố</option>
                        {provinces.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                      <select
                        required
                        disabled={!newProvinceId}
                        value={newWardCode}
                        onChange={(e) => setNewWardCode(e.target.value)}
                        className="border border-roast/40 bg-bg px-3 py-2 font-body text-sm disabled:opacity-50"
                      >
                        <option value="">Chọn Phường / Xã</option>
                        {wards.map((w) => (
                          <option key={w.code ?? w.name} value={w.code ?? ''}>
                            {w.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <input
                      type="text"
                      required
                      value={newStreetAddress}
                      onChange={(e) => setNewStreetAddress(e.target.value)}
                      placeholder="Số nhà, tên đường, tòa nhà"
                      className="w-full border border-roast/40 bg-bg px-3 py-2 font-body text-sm"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex gap-3 font-mono text-xs">
                        <label className="flex items-center gap-1.5">
                          <input
                            type="radio"
                            checked={newAddressType === 'HOME'}
                            onChange={() => setNewAddressType('HOME')}
                          />
                          Nhà riêng
                        </label>
                        <label className="flex items-center gap-1.5">
                          <input
                            type="radio"
                            checked={newAddressType === 'OFFICE'}
                            onChange={() => setNewAddressType('OFFICE')}
                          />
                          Văn phòng
                        </label>
                      </div>
                      <button
                        type="submit"
                        disabled={savingAddress}
                        className={
                          isClassic
                            ? 'bg-roast px-4 py-2 font-label text-label-md uppercase text-on-roast disabled:opacity-50'
                            : 'bg-ink px-4 py-2 font-label text-label-md uppercase text-on-ink disabled:opacity-50'
                        }
                      >
                        {savingAddress ? 'Đang lưu...' : 'Lưu & Chọn địa chỉ'}
                      </button>
                    </div>
                  </form>
                )}
              </div>

              {/* Step 2: Payment Method */}
              <div
                className={
                  isClassic
                    ? 'border-2 border-roast bg-foam p-5'
                    : 'border border-media-bg bg-surface p-5'
                }
              >
                <h2 className="font-label text-label-lg uppercase">
                  2. Phương thức thanh toán
                </h2>
                <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label
                    className={`flex cursor-pointer items-start gap-3 border p-4 ${
                      codDisabled
                        ? 'cursor-not-allowed opacity-50'
                        : paymentMethod === 'COD'
                          ? isClassic
                            ? 'border-2 border-primary bg-cream'
                            : 'border-ink bg-bg'
                          : 'border-roast/25 bg-bg'
                    }`}
                  >
                    <input
                      type="radio"
                      name="payment_method"
                      disabled={codDisabled}
                      checked={paymentMethod === 'COD'}
                      onChange={() => setPaymentMethod('COD')}
                      className="mt-1 accent-primary"
                    />
                    <div>
                      <p className="font-label text-label-md uppercase">
                        Thanh toán khi nhận hàng (COD)
                      </p>
                      <p className="mt-1 font-body text-xs text-muted">
                        Giữ hàng ngay khi xác nhận đơn. Hạn mức tối đa 5.000.000₫.
                      </p>
                    </div>
                  </label>

                  <label
                    className={`flex cursor-pointer items-start gap-3 border p-4 ${
                      paymentMethod === 'ZALOPAY'
                        ? isClassic
                          ? 'border-2 border-primary bg-cream'
                          : 'border-ink bg-bg'
                        : 'border-roast/25 bg-bg'
                    }`}
                  >
                    <input
                      type="radio"
                      name="payment_method"
                      checked={paymentMethod === 'ZALOPAY'}
                      onChange={() => setPaymentMethod('ZALOPAY')}
                      className="mt-1 accent-primary"
                    />
                    <div>
                      <p className="font-label text-label-md uppercase">
                        Ví ZaloPay / QR trực tuyến
                      </p>
                      <p className="mt-1 font-body text-xs text-muted">
                        Khóa tồn kho 15:00 phút để hoàn tất thanh toán trực tuyến.
                      </p>
                    </div>
                  </label>
                </div>

                <div className="mt-4">
                  <label
                    htmlFor="checkout-note"
                    className="block font-mono text-[11px] uppercase text-subtle"
                  >
                    Ghi chú cho đơn hàng (tùy chọn)
                  </label>
                  <textarea
                    id="checkout-note"
                    rows={2}
                    maxLength={500}
                    value={customerNote}
                    onChange={(e) => setCustomerNote(e.target.value)}
                    placeholder="Ví dụ: Giao giờ hành chính, gọi trước khi đến..."
                    className="mt-1.5 w-full border border-roast/30 bg-bg px-3 py-2 font-body text-sm"
                  />
                </div>
              </div>
            </section>

            {/* Right Column: Torn-paper Receipt (1968) / Gallery Summary (2026) */}
            <aside
              className={
                isClassic
                  ? 'receipt-torn border-2 border-roast bg-foam p-5'
                  : 'border border-media-bg bg-surface p-5'
              }
            >
              <div className="flex items-center justify-between border-b border-roast/20 pb-3">
                <h2 className="font-label text-label-lg uppercase">
                  {isClassic ? 'Hóa đơn tạm tính' : 'Tóm tắt đơn hàng'}
                </h2>
                <span className="font-mono text-[11px] uppercase text-primary">
                  Giữ kho 15:00
                </span>
              </div>

              {cartLoading && selectedItems.length === 0 ? (
                <p className="py-6 font-mono text-xs text-subtle">
                  Đang đồng bộ giỏ hàng...
                </p>
              ) : selectedItems.length === 0 ? (
                <div className="py-6">
                  <p className="font-body text-sm text-muted">
                    Chưa có sản phẩm hợp lệ nào được chọn để thanh toán.
                  </p>
                  <Link
                    href={isClassic ? '/cart?era=1968' : '/cart'}
                    className="mt-3 inline-block font-label text-label-md uppercase text-primary underline"
                  >
                    Quay lại giỏ hàng
                  </Link>
                </div>
              ) : (
                <div className="mt-4 space-y-3">
                  {selectedItems.map((item) => (
                    <div
                      key={item.id}
                      className="flex gap-3 border-b border-roast/15 pb-3"
                    >
                      <img
                        src={item.thumbnail_url ?? '/images/look_blazer_sand.jpg'}
                        alt={item.product_name}
                        className="h-16 w-12 shrink-0 bg-media-bg object-cover"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-title text-xs font-medium">
                          {item.product_name}
                        </p>
                        <p className="font-mono text-[10px] uppercase text-subtle">
                          {item.variant_label} · x{item.quantity}
                        </p>
                      </div>
                      <p className="tabular-price font-mono text-xs font-medium">
                        {formatVnd(item.current_price * item.quantity)}
                      </p>
                    </div>
                  ))}
                </div>
              )}

              {/* Coupon Box */}
              <div className="mt-4 space-y-2 border-b border-roast/20 pb-4">
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={couponInput}
                    onChange={(e) => setCouponInput(e.target.value)}
                    placeholder="Mã giảm giá / Freeship"
                    className="min-w-0 flex-1 border border-roast/30 bg-bg px-3 py-1.5 font-mono text-xs uppercase"
                  />
                  <button
                    type="button"
                    disabled={couponBusy}
                    onClick={() => void handleApplyCoupon()}
                    className={
                      isClassic
                        ? 'bg-roast px-3 py-1.5 font-label text-xs uppercase text-on-roast disabled:opacity-50'
                        : 'bg-ink px-3 py-1.5 font-label text-xs uppercase text-on-ink disabled:opacity-50'
                    }
                  >
                    Áp dụng
                  </button>
                </div>
                {(cartData?.applied_coupons ?? []).length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {cartData!.applied_coupons.map((c) => (
                      <span
                        key={c.code}
                        className="inline-flex items-center gap-1.5 border border-roast/30 bg-bg px-2 py-0.5 font-mono text-[10px] uppercase"
                      >
                        {c.code}
                        <button
                          type="button"
                          onClick={() => void removeCouponCode(c.code)}
                          className="text-primary"
                          aria-label={`Gỡ ${c.code}`}
                        >
                          ✕
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* BIGINT VND Breakdown */}
              <div className="mt-4 space-y-2 font-mono text-[13px]">
                <div className="flex justify-between">
                  <span className="text-subtle">Tiền hàng</span>
                  <span className="tabular-price">{formatVnd(subtotal)}</span>
                </div>
                {productDiscount > 0 && (
                  <div className="flex justify-between text-primary">
                    <span>Giảm giá Coupon</span>
                    <span className="tabular-price">
                      -{formatVnd(productDiscount)}
                    </span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-subtle">
                    Phí vận chuyển{' '}
                    {quotingShipping
                      ? '(đang tính...)'
                      : shippingQuote?.fee_source === 'FALLBACK'
                        ? '(Tạm tính)'
                        : shippingQuote
                          ? '(GHN)'
                          : ''}
                  </span>
                  <span className="tabular-price">
                    {shippingFee === 0 ? 'Miễn phí' : formatVnd(shippingFee)}
                  </span>
                </div>
                {shippingQuote?.expected_delivery_date && (
                  <div className="flex justify-between text-[11px] text-subtle">
                    <span>Dự kiến giao ({shippingQuote.total_weight_gram}g)</span>
                    <span>
                      {new Intl.DateTimeFormat('vi-VN', {
                        day: '2-digit',
                        month: '2-digit',
                        year: 'numeric',
                      }).format(new Date(shippingQuote.expected_delivery_date))}
                    </span>
                  </div>
                )}
                {shippingDiscount > 0 && (
                  <div className="flex justify-between text-primary">
                    <span>Giảm phí ship</span>
                    <span className="tabular-price">
                      -{formatVnd(shippingDiscount)}
                    </span>
                  </div>
                )}
                <div className="flex justify-between border-t border-roast/25 pt-3 text-base font-semibold">
                  <span>Tổng thanh toán</span>
                  <span className="tabular-price">{formatVnd(grandTotal)}</span>
                </div>
              </div>

              <button
                type="button"
                disabled={
                  submitting ||
                  selectedItems.length === 0 ||
                  !selectedAddressId
                }
                onClick={() => void handlePlaceOrder()}
                className={
                  isClassic
                    ? 'mt-5 w-full bg-primary py-3 font-label text-label-lg uppercase text-on-primary disabled:cursor-not-allowed disabled:opacity-45'
                    : 'mt-5 w-full bg-ink py-3 font-label text-label-lg uppercase text-on-ink disabled:cursor-not-allowed disabled:opacity-45'
                }
              >
                {submitting
                  ? 'Đang tạo đơn hàng...'
                  : paymentMethod === 'COD'
                    ? 'Đặt hàng COD'
                    : 'Đặt hàng & Giữ kho ZaloPay'}
              </button>
              <p className="mt-3 font-mono text-[10px] text-subtle">
                Mọi đơn giá, tồn kho và mã giảm giá đều được xác thực nguyên tử trên máy chủ (Idempotency-Key).
              </p>
            </aside>
          </div>
        )}
      </div>

      <EraSwitcherDock />
      <CartDrawer />
      <CartFlightLayer />
      <EraTransitionOverlay />

      <div
        role="status"
        aria-live="polite"
        className={`pointer-events-none fixed bottom-20 right-4 z-[90] border border-ink bg-ink px-gutter-lg py-gutter-sm font-label text-label-md uppercase text-on-ink transition-opacity duration-200 sm:right-6 ${
          toastMsg ? 'opacity-100' : 'opacity-0'
        }`}
      >
        {toastMsg ?? ''}
      </div>
    </main>
  );
}

export function CheckoutPageClient({
  initialEra = 'modern',
}: {
  initialEra?: Era;
}) {
  return (
    <StorefrontProvider initialEra={initialEra}>
      <CheckoutPageInner />
    </StorefrontProvider>
  );
}
