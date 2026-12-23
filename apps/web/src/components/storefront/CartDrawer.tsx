'use client';

import { AnimatePresence, motion } from 'motion/react';
import { formatVnd, FREESHIP_THRESHOLD, getProductById } from '@/lib/storefront-data';
import { useStorefront } from './StorefrontProvider';

export function CartDrawer() {
  const {
    era,
    cart,
    cartOpen,
    summary,
    setCartOpen,
    updateCartQty,
    removeCartItem,
    showToast,
  } = useStorefront();

  const isClassic = era === 'classic';

  return (
    <AnimatePresence>
      {cartOpen && (
        <>
          <motion.div
            key="cart-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.22 }}
            onClick={() => setCartOpen(false)}
            aria-hidden="true"
            className="fixed inset-0 z-[70] bg-ink/45"
          />

          {/* 100% opaque solid background (DESIGN.md: zero transparency bleed-through) */}
          <motion.aside
            key="cart-panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby="fawn-cart-title"
            initial={{ x: '100%' }}
            animate={{ x: '0%' }}
            exit={{ x: '100%' }}
            transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
            className={`fixed bottom-0 right-0 top-0 z-[80] flex w-[min(420px,94vw)] flex-col border-l ${
              isClassic
                ? 'border-roast bg-foam text-roast'
                : 'border-ink bg-bg text-ink'
            }`}
          >
            {/* Header */}
            <div
              className={`flex items-center justify-between border-b p-gutter-lg ${
                isClassic ? 'border-roast/25' : 'border-media-bg'
              }`}
            >
              <div>
                <h2
                  id="fawn-cart-title"
                  className={
                    isClassic
                      ? 'font-display text-headline-md text-roast'
                      : 'font-headline text-title-md uppercase tracking-wide text-ink'
                  }
                >
                  {isClassic ? 'Hóa đơn giấy' : 'GIỎ HÀNG'}
                </h2>
                <p className="mt-0.5 font-mono text-[11px] uppercase tracking-wider text-subtle">
                  {summary.totalQty} sản phẩm · Màu vải thật 100%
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
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  aria-hidden="true"
                >
                  <path d="M5 5l14 14M19 5L5 19" />
                </svg>
              </button>
            </div>

            {/* Freeship progress bar (3.000.000₫) */}
            <div
              className={`border-b px-gutter-lg py-gutter-md ${
                isClassic
                  ? 'border-roast/20 bg-cream'
                  : 'border-media-bg bg-surface'
              }`}
            >
              <p className="mb-gutter-xs font-sans text-body-md">
                {summary.isFreeshipUnlocked
                  ? `Đủ điều kiện miễn phí giao hàng toàn quốc (≥ ${formatVnd(FREESHIP_THRESHOLD)})`
                  : `Thêm ${formatVnd(summary.freeshipRemaining)} để được miễn phí giao hàng`}
              </p>
              <div
                className={`h-1.5 w-full overflow-hidden ${
                  isClassic ? 'bg-foam' : 'bg-media-bg'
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

            {/* Cart items — ALWAYS true fabric color (no sepia filter) */}
            <div className="flex flex-1 flex-col gap-gutter-md overflow-y-auto p-gutter-lg">
              {cart.length === 0 ? (
                <div className="py-12 text-center">
                  <p className="font-body text-body-md text-muted">
                    Giỏ hàng đang trống. Hãy chọn một thiết kế từ bộ sưu tập Fawn.
                  </p>
                </div>
              ) : (
                cart.map((item, idx) => {
                  const product = getProductById(item.productId);
                  const name = item.name ?? product?.name;
                  const img = item.img ?? product?.img;
                  const price = item.price ?? product?.price;
                  if (!name || !img || price === undefined) return null;
                  return (
                    <div
                      key={`${item.sku ?? item.productId}-${item.size}`}
                      className={`flex gap-gutter-md border-b pb-gutter-md ${
                        isClassic ? 'border-roast/20' : 'border-media-bg'
                      }`}
                    >
                      <img
                        src={img}
                        alt={name}
                        className="h-20 w-16 shrink-0 bg-media-bg object-cover"
                      />
                      <div className="flex min-w-0 flex-1 flex-col justify-between">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate font-title text-body-md font-medium">
                              {name}
                            </p>
                            <p className="font-mono text-[11px] uppercase text-subtle">
                              {item.variantLabel ?? `Size ${item.size}`}
                              {item.sku ? ` · ${item.sku}` : ''}
                            </p>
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
                              aria-label={`Giảm số lượng ${name}`}
                              className="flex h-7 w-7 items-center justify-center hover:bg-surface"
                            >
                              −
                            </button>
                            <span className="w-8 text-center font-mono text-[12px] tabular-price">
                              {item.qty}
                            </span>
                            <button
                              type="button"
                              onClick={() => updateCartQty(idx, 1)}
                              aria-label={`Tăng số lượng ${name}`}
                              className="flex h-7 w-7 items-center justify-center hover:bg-surface"
                            >
                              +
                            </button>
                          </div>
                          <span className="font-mono text-mono-md tabular-price">
                            {formatVnd(price * item.qty)}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Footer */}
            <div
              className={`flex flex-col gap-gutter-md border-t p-gutter-lg ${
                isClassic
                  ? 'border-roast/25 bg-cream'
                  : 'border-media-bg bg-surface'
              }`}
            >
              <div className="flex items-baseline justify-between">
                <span className="font-label text-label-md uppercase text-subtle">
                  Tạm tính
                </span>
                <span className="font-mono text-title-md font-semibold tabular-price">
                  {formatVnd(summary.subtotal)}
                </span>
              </div>
              <button
                type="button"
                disabled={cart.length === 0}
                onClick={() => {
                  showToast('Đã ghi nhận đơn đặt may Fawn (bản mẫu #02)');
                  setCartOpen(false);
                }}
                className={`w-full py-gutter-md font-label text-label-lg uppercase transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                  isClassic
                    ? 'rounded-xs bg-primary text-on-primary hover:bg-primary-deep'
                    : 'rounded-none bg-ink text-on-ink hover:bg-muted'
                }`}
              >
                Đặt may &amp; Thanh toán
              </button>
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}
