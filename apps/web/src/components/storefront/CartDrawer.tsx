'use client';

import { AnimatePresence, motion } from 'motion/react';
import Link from 'next/link';
import { useState } from 'react';
import { formatVnd } from '@/lib/storefront-data';
import { useStorefront } from './StorefrontProvider';

export function CartDrawer() {
  const {
    era,
    cartData,
    cartLoading,
    cartOpen,
    summary,
    setCartOpen,
    updateCartQty,
    removeCartItem,
    capCartLineToAvailable,
    applyCouponCode,
    removeCouponCode,
  } = useStorefront();

  const [couponInput, setCouponInput] = useState('');
  const [couponBusy, setCouponBusy] = useState(false);
  const isClassic = era === 'classic';
  const items = cartData?.items ?? [];

  const onApplyCoupon = async () => {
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

  return (
    <AnimatePresence>
      {cartOpen && (
        <>
          <motion.div
            key="cart-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25 }}
            onClick={() => setCartOpen(false)}
            aria-hidden="true"
            className="fixed inset-0 z-[70] bg-ink/45"
          />

          {/* 100% opaque panel, zero box-shadow, true fabric color 100% (DESIGN.md) */}
          <motion.aside
            key="cart-panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby="cart-drawer-title"
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
            className={`fixed bottom-0 right-0 top-0 z-[80] flex w-[min(460px,92vw)] flex-col border-l ${
              isClassic
                ? 'border-roast bg-foam text-roast'
                : 'border-ink bg-bg text-ink'
            }`}
          >
            <div
              className={`flex items-start justify-between border-b px-gutter-lg py-gutter-lg ${
                isClassic
                  ? 'border-roast/25 bg-cream'
                  : 'border-media-bg bg-surface'
              }`}
            >
              <div>
                <h2
                  id="cart-drawer-title"
                  className={
                    isClassic
                      ? 'font-display text-headline-md text-roast'
                      : 'font-headline text-title-md uppercase tracking-wide text-ink'
                  }
                >
                  {isClassic ? 'Hóa đơn giỏ' : 'GIỎ HÀNG'}
                </h2>
                <p className="mt-0.5 font-mono text-[11px] uppercase tracking-wider text-subtle">
                  {items.reduce((sum, item) => sum + item.quantity, 0)} sản phẩm · Màu vải thật 100%
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCartOpen(false)}
                aria-label="Đóng giỏ hàng"
                className={`flex h-9 w-9 items-center justify-center border transition-colors ${
                  isClassic
                    ? 'border-roast text-roast hover:bg-roast hover:text-on-roast'
                    : 'border-ink text-ink hover:bg-ink hover:text-on-ink'
                }`}
              >
                ✕
              </button>
            </div>

            <div
              className={`border-b px-gutter-lg py-3 ${
                isClassic ? 'border-roast/15' : 'border-media-bg'
              }`}
            >
              <p className="font-mono text-[11px] uppercase tracking-wider text-subtle">
                {summary.freeshipRemaining <= 0
                  ? 'Bạn đã được miễn phí giao hàng'
                  : `Thêm ${formatVnd(summary.freeshipRemaining)} để được miễn phí giao hàng`}
              </p>
              <div
                className={`mt-2 h-1.5 w-full overflow-hidden ${
                  isClassic ? 'bg-cream' : 'bg-media-bg'
                }`}
              >
                <div
                  className={`h-full transition-all duration-300 ${
                    isClassic ? 'bg-primary' : 'bg-ink'
                  }`}
                  style={{ width: `${summary.freeshipProgressPct}%` }}
                />
              </div>
            </div>

            <div className="flex flex-1 flex-col gap-gutter-md overflow-y-auto p-gutter-lg">
              {cartLoading && items.length === 0 ? (
                <p className="font-mono text-[12px] text-subtle">
                  Đang tải giỏ hàng...
                </p>
              ) : items.length === 0 ? (
                <div className="py-12 text-center">
                  <p className="font-body text-body-md text-muted">
                    Giỏ hàng đang trống. Hãy chọn một thiết kế từ bộ sưu tập Fawn.
                  </p>
                </div>
              ) : (
                items.map((item, idx) => {
                  const unavailable = item.line_status !== 'AVAILABLE';
                  const oldLineTotal = item.unit_price_at_added * item.quantity;
                  return (
                    <div
                      key={item.id}
                      className={`flex gap-gutter-md border-b pb-gutter-md ${
                        isClassic ? 'border-roast/20' : 'border-media-bg'
                      }`}
                    >
                      <img
                        src={item.thumbnail_url ?? '/images/look_blazer_sand.jpg'}
                        alt={item.product_name}
                        className="h-24 w-16 shrink-0 bg-media-bg object-cover"
                      />
                      <div className="flex min-w-0 flex-1 flex-col justify-between">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate font-title text-body-md font-medium">
                              {item.product_name}
                            </p>
                            <p className="font-mono text-[11px] uppercase text-subtle">
                              {item.variant_label} · {item.sku}
                            </p>
                            {item.price_changed && item.price_change_note && (
                              <p className="mt-1 font-mono text-[10px] text-primary">
                                {item.price_change_note}
                              </p>
                            )}
                            {unavailable && (
                              <div className="mt-1 flex flex-wrap items-center gap-2">
                                <p className="font-mono text-[10px] uppercase text-primary">
                                  {item.line_status === 'OUT_OF_STOCK'
                                    ? 'Hết hàng'
                                    : item.line_status === 'INSUFFICIENT_STOCK'
                                      ? `Chỉ còn ${item.available_qty} sản phẩm`
                                      : 'Ngừng kinh doanh'}
                                </p>
                                {item.line_status === 'INSUFFICIENT_STOCK' && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void capCartLineToAvailable(
                                        item.id,
                                        item.available_qty,
                                      )
                                    }
                                    className="border border-primary px-1.5 py-0.5 font-mono text-[10px] uppercase text-primary hover:bg-primary hover:text-on-primary"
                                  >
                                    Giảm về {item.available_qty}
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => removeCartItem(idx)}
                            className="font-label text-[11px] uppercase tracking-wider text-subtle hover:text-primary"
                          >
                            Xóa
                          </button>
                        </div>

                        <div className="flex items-center justify-between pt-2">
                          <div
                            className={`flex items-center border ${
                              isClassic ? 'border-roast' : 'border-ink'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => updateCartQty(idx, -1)}
                              aria-label={`Giảm số lượng ${item.product_name}`}
                              className="flex h-7 w-7 items-center justify-center hover:bg-surface"
                            >
                              -
                            </button>
                            <span className="w-8 text-center font-mono text-[12px] tabular-price">
                              {item.quantity}
                            </span>
                            <button
                              type="button"
                              disabled={
                                item.line_status === 'OUT_OF_STOCK' ||
                                item.line_status === 'UNAVAILABLE'
                              }
                              onClick={() => updateCartQty(idx, 1)}
                              aria-label={`Tăng số lượng ${item.product_name}`}
                              className="flex h-7 w-7 items-center justify-center hover:bg-surface disabled:opacity-35"
                            >
                              +
                            </button>
                          </div>
                          <div className="text-right">
                            {item.price_changed && (
                              <p className="font-mono text-[10px] text-subtle line-through">
                                {formatVnd(oldLineTotal)}
                              </p>
                            )}
                            <span className="font-mono text-mono-md tabular-price">
                              {formatVnd(item.line_total)}
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div
              className={`flex flex-col gap-gutter-md border-t p-gutter-lg ${
                isClassic
                  ? 'border-roast/25 bg-cream'
                  : 'border-media-bg bg-surface'
              }`}
            >
              <div className="space-y-2">
                <label className="font-label text-[11px] uppercase tracking-wider text-subtle">
                  Mã giảm giá
                </label>
                <div className="flex gap-2">
                  <input
                    value={couponInput}
                    onChange={(e) => setCouponInput(e.target.value)}
                    placeholder="FAWN1968"
                    className={`min-w-0 flex-1 border px-3 py-2 font-mono text-[12px] uppercase outline-none ${
                      isClassic
                        ? 'border-roast/40 bg-foam text-roast'
                        : 'border-ink/20 bg-bg text-ink'
                    }`}
                  />
                  <button
                    type="button"
                    disabled={couponBusy || !couponInput.trim()}
                    onClick={() => void onApplyCoupon()}
                    className={`border px-3 py-2 font-label text-[11px] uppercase tracking-wider disabled:opacity-50 ${
                      isClassic
                        ? 'border-roast text-roast hover:bg-roast hover:text-on-roast'
                        : 'border-ink text-ink hover:bg-ink hover:text-on-ink'
                    }`}
                  >
                    Áp dụng
                  </button>
                </div>
                {(cartData?.applied_coupons ?? []).length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {cartData!.applied_coupons.map((c) => (
                      <span
                        key={c.code}
                        className={`inline-flex items-center gap-2 border px-2 py-1 font-mono text-[10px] uppercase ${
                          isClassic ? 'border-roast/40 bg-foam' : 'border-ink/20 bg-bg'
                        }`}
                      >
                        {c.code} (-{formatVnd(c.discount_amount)})
                        <button
                          type="button"
                          onClick={() => void removeCouponCode(c.code)}
                          aria-label={`Gỡ mã ${c.code}`}
                          className="text-primary"
                        >
                          ✕
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                {(cartData?.coupon_messages ?? []).map((msg, i) => (
                  <p key={`${i}-${msg}`} className="font-mono text-[10px] text-primary">
                    {msg}
                  </p>
                ))}
              </div>

              <div className="space-y-1.5 font-mono text-[13px]">
                <div className="flex justify-between gap-4">
                  <span className="text-muted">Tạm tính</span>
                  <span className="tabular-price">{formatVnd(summary.subtotal)}</span>
                </div>
                {summary.productDiscount > 0 && (
                  <div className="flex justify-between gap-4 text-primary">
                    <span>Giảm giá hàng</span>
                    <span className="tabular-price">
                      -{formatVnd(summary.productDiscount)}
                    </span>
                  </div>
                )}
                {summary.shippingDiscount > 0 && (
                  <div className="flex justify-between gap-4 text-primary">
                    <span>Giảm phí vận chuyển</span>
                    <span className="tabular-price">
                      -{formatVnd(summary.shippingDiscount)}
                    </span>
                  </div>
                )}
                <div
                  className={`flex justify-between gap-4 border-t pt-2 font-semibold ${
                    isClassic ? 'border-roast/20' : 'border-media-bg'
                  }`}
                >
                  <span>Ước tính</span>
                  <span className="tabular-price">
                    {formatVnd(summary.estimatedTotal)}
                  </span>
                </div>
              </div>

              {items.length === 0 ||
              Boolean(cartData?.summary.has_blocking_issues) ? (
                <button
                  type="button"
                  disabled
                  className={`w-full cursor-not-allowed py-gutter-md font-label text-label-lg uppercase opacity-45 ${
                    isClassic
                      ? 'bg-primary text-on-primary'
                      : 'bg-ink text-on-ink'
                  }`}
                >
                  Đặt hàng
                </button>
              ) : (
                <Link
                  href={isClassic ? '/checkout?era=1968' : '/checkout'}
                  onClick={() => setCartOpen(false)}
                  className={`block w-full py-gutter-md text-center font-label text-label-lg uppercase transition-colors ${
                    isClassic
                      ? 'bg-primary text-on-primary hover:bg-primary-deep'
                      : 'bg-ink text-on-ink hover:bg-muted'
                  }`}
                >
                  Đặt hàng
                </Link>
              )}

              <Link
                href={isClassic ? '/cart?era=1968' : '/cart'}
                onClick={() => setCartOpen(false)}
                className={`block w-full border py-gutter-md text-center font-label text-label-md uppercase transition-colors ${
                  isClassic
                    ? 'border-roast text-roast hover:bg-cream'
                    : 'border-ink text-ink hover:bg-surface'
                }`}
              >
                Xem giỏ hàng
              </Link>
              <p className="text-center font-mono text-[10px] uppercase tracking-wider text-subtle">
                Giá & tồn kho được kiểm tra lại theo thời gian thực.
              </p>
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}
