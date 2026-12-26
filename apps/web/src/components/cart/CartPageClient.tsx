'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { CartDrawer } from '@/components/storefront/CartDrawer';
import { CartFlightLayer } from '@/components/storefront/CartFlightLayer';
import { EraSwitcherDock } from '@/components/storefront/EraSwitcherDock';
import { EraTransitionOverlay } from '@/components/storefront/EraTransitionOverlay';
import {
  StorefrontProvider,
  useStorefront,
} from '@/components/storefront/StorefrontProvider';
import {
  fetchAvailableCoupons,
  type PublicAvailableCoupon,
} from '@/lib/cart-api';
import { fetchProductDetail, type ProductDetailData } from '@/lib/catalog-api';
import {
  formatVnd,
  FREESHIP_THRESHOLD,
  type Era,
} from '@/lib/storefront-data';

function CartPageInner() {
  const {
    era,
    cartData,
    cartLoading,
    summary,
    updateCartQty,
    removeCartItem,
    toggleCartLineSelected,
    capCartLineToAvailable,
    clearInvalidCartLines,
    changeCartVariant,
    applyCouponCode,
    removeCouponCode,
    refreshCart,
    toastMsg,
  } = useStorefront();

  const isClassic = era === 'classic';
  const [couponInput, setCouponInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [availableCoupons, setAvailableCoupons] = useState<
    PublicAvailableCoupon[]
  >([]);
  const [variantOptions, setVariantOptions] = useState<
    Record<string, ProductDetailData | null>
  >({});
  const [loadingVariantFor, setLoadingVariantFor] = useState<string | null>(
    null,
  );

  useEffect(() => {
    void refreshCart();
  }, [refreshCart]);

  useEffect(() => {
    let active = true;
    fetchAvailableCoupons(summary.subtotal)
      .then((list) => {
        if (active) setAvailableCoupons(list);
      })
      .catch(() => {
        if (active) setAvailableCoupons([]);
      });
    return () => {
      active = false;
    };
  }, [summary.subtotal]);

  const items = cartData?.items ?? [];

  const loadVariants = async (slug: string) => {
    if (!slug || variantOptions[slug] !== undefined) return;
    setLoadingVariantFor(slug);
    try {
      const detail = await fetchProductDetail(slug);
      setVariantOptions((prev) => ({ ...prev, [slug]: detail }));
    } catch {
      setVariantOptions((prev) => ({ ...prev, [slug]: null }));
    } finally {
      setLoadingVariantFor(null);
    }
  };

  const onApplyCoupon = async (explicitCode?: string) => {
    const code = (explicitCode ?? couponInput).trim();
    if (!code) return;
    setBusy(true);
    try {
      await applyCouponCode(code);
      if (!explicitCode) setCouponInput('');
    } finally {
      setBusy(false);
    }
  };

  const validSelectedCount = useMemo(
    () =>
      items.filter((i) => i.is_selected && i.line_status === 'AVAILABLE').length,
    [items],
  );
  const hasInvalidLines = useMemo(
    () => items.some((i) => i.line_status !== 'AVAILABLE'),
    [items],
  );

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
              {isClassic ? '1968 · Báo In' : '2026 · Flagship'}
            </span>
          </div>
          <Link
            href={isClassic ? '/catalog?era=1968' : '/catalog'}
            className={
              isClassic
                ? 'font-label text-label-md uppercase text-primary hover:underline'
                : 'font-label text-label-md uppercase text-ink hover:underline'
            }
          >
            ← Tiếp tục xem hàng
          </Link>
        </div>
      </header>

      <div className="mx-auto grid max-w-[1280px] grid-cols-1 gap-6 px-4 py-8 sm:px-gutter-lg lg:grid-cols-[1fr_360px]">
        <section>
          <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="font-label text-label-lg uppercase text-primary">
                {isClassic ? 'Giỏ hàng · Màu vải thật 100%' : 'YOUR CART · TRUE COLOR'}
              </p>
              <h1
                className={
                  isClassic
                    ? 'font-display text-headline-md text-roast'
                    : 'font-headline text-headline-md text-ink'
                }
              >
                {isClassic ? 'Hóa đơn đặt may' : 'Giỏ hàng của bạn'}
              </h1>
            </div>
            <div className="flex items-center gap-3">
              <p className="font-mono text-[12px] text-subtle">
                {items.length} dòng · {validSelectedCount} dòng hợp lệ đã chọn
              </p>
              {hasInvalidLines && (
                <button
                  type="button"
                  onClick={() => void clearInvalidCartLines()}
                  className="border border-primary px-2.5 py-1 font-label text-[11px] uppercase text-primary hover:bg-primary hover:text-on-primary"
                >
                  Dọn sản phẩm hết hàng
                </button>
              )}
            </div>
          </div>

          <div
            className={
              isClassic
                ? 'border-2 border-roast bg-foam'
                : 'border border-media-bg bg-bg'
            }
          >
            {cartLoading && items.length === 0 ? (
              <p className="p-8 font-mono text-sm text-subtle">
                Đang tải giỏ hàng...
              </p>
            ) : items.length === 0 ? (
              <div className="p-10 text-center">
                <p className="font-body text-body-md text-muted">
                  Giỏ hàng đang trống.
                </p>
                <Link
                  href={isClassic ? '/catalog?era=1968' : '/catalog'}
                  className={
                    isClassic
                      ? 'mt-4 inline-block border border-roast px-5 py-2 font-label text-label-md uppercase text-roast'
                      : 'mt-4 inline-block border border-ink bg-ink px-5 py-2 font-label text-label-md uppercase text-on-ink'
                  }
                >
                  Khám phá bộ sưu tập
                </Link>
              </div>
            ) : (
              <ul>
                {items.map((item, idx) => {
                  const unavailable = item.line_status !== 'AVAILABLE';
                  const detail = item.product_slug
                    ? variantOptions[item.product_slug]
                    : null;
                  return (
                    <li
                      key={item.id}
                      className={
                        isClassic
                          ? 'grid grid-cols-[24px_96px_1fr] items-start gap-3 border-b border-roast/20 p-4 sm:grid-cols-[28px_120px_1fr]'
                          : 'grid grid-cols-[24px_96px_1fr] items-start gap-3 border-b border-media-bg p-4 sm:grid-cols-[28px_120px_1fr]'
                      }
                    >
                      <div className="pt-1">
                        <input
                          type="checkbox"
                          checked={item.is_selected}
                          disabled={
                            item.line_status === 'OUT_OF_STOCK' ||
                            item.line_status === 'UNAVAILABLE'
                          }
                          onChange={(e) =>
                            void toggleCartLineSelected(item.id, e.target.checked)
                          }
                          aria-label={`Chọn ${item.product_name}`}
                          className="h-4 w-4 cursor-pointer accent-ink disabled:cursor-not-allowed disabled:opacity-40"
                        />
                      </div>

                      <img
                        src={item.thumbnail_url ?? '/images/look_blazer_sand.jpg'}
                        alt={item.product_name}
                        className="aspect-[3/4] w-full bg-media-bg object-cover"
                      />

                      <div className="min-w-0">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <Link
                              href={
                                item.product_slug
                                  ? `/products/${item.product_slug}${isClassic ? '?era=1968' : ''}`
                                  : '/catalog'
                              }
                              className={
                                isClassic
                                  ? 'font-display text-title-md text-roast hover:text-primary'
                                  : 'font-title text-title-md text-ink hover:underline'
                              }
                            >
                              {item.product_name}
                            </Link>
                            <p className="mt-0.5 font-mono text-[11px] uppercase text-subtle">
                              {item.variant_label} · {item.sku}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => removeCartItem(idx)}
                            className="font-label text-[11px] uppercase text-subtle hover:text-primary"
                          >
                            Xóa
                          </button>
                        </div>

                        {item.product_slug && (
                          <div className="mt-2 flex flex-wrap items-center gap-2">
                            <span className="font-mono text-[10px] uppercase text-subtle">
                              Đổi phân loại:
                            </span>
                            <button
                              type="button"
                              onClick={() => void loadVariants(item.product_slug)}
                              className={
                                isClassic
                                  ? 'border border-roast/40 px-2 py-1 font-mono text-[10px] uppercase text-roast hover:bg-cream'
                                  : 'border border-ink/20 px-2 py-1 font-mono text-[10px] uppercase text-ink hover:bg-surface'
                              }
                            >
                              {loadingVariantFor === item.product_slug
                                ? 'Đang tải...'
                                : 'Chọn màu/size'}
                            </button>
                          </div>
                        )}

                        {detail?.variants && (
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {detail.variants
                              .filter(
                                (v) => v.is_active && v.id !== item.sku_id,
                              )
                              .slice(0, 12)
                              .map((v) => (
                                <button
                                  key={v.id}
                                  type="button"
                                  disabled={v.available_qty <= 0}
                                  onClick={() =>
                                    void changeCartVariant(item.id, v.id)
                                  }
                                  className={`border px-2 py-1 font-mono text-[10px] uppercase disabled:cursor-not-allowed disabled:opacity-40 ${
                                    v.available_qty <= 0
                                      ? isClassic
                                        ? 'border-roast/20 text-subtle'
                                        : 'border-ink/15 text-subtle'
                                      : isClassic
                                        ? 'border-roast/50 text-roast hover:bg-cream'
                                        : 'border-ink/30 text-ink hover:bg-surface'
                                  }`}
                                  title={
                                    v.available_qty <= 0
                                      ? 'Hết hàng'
                                      : `Còn ${v.available_qty}`
                                  }
                                >
                                  {v.variant_label}
                                </button>
                              ))}
                          </div>
                        )}

                        {item.price_changed && (
                          <p className="mt-2 font-mono text-[11px] text-primary">
                            {item.price_change_note}
                          </p>
                        )}
                        {unavailable && (
                          <div className="mt-2 flex flex-wrap items-center gap-2">
                            <p className="font-mono text-[11px] uppercase text-primary">
                              {item.line_status === 'OUT_OF_STOCK'
                                ? 'Hết hàng - vui lòng đổi phân loại hoặc xóa'
                                : item.line_status === 'INSUFFICIENT_STOCK'
                                  ? `Chỉ còn ${item.available_qty} sản phẩm trong kho`
                                  : 'Sản phẩm hiện không còn kinh doanh'}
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
                                className="border border-primary px-2 py-0.5 font-mono text-[10px] uppercase text-primary hover:bg-primary hover:text-on-primary"
                              >
                                Giảm về {item.available_qty}
                              </button>
                            )}
                          </div>
                        )}

                        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                          <div
                            className={`flex items-center border ${
                              isClassic ? 'border-roast' : 'border-ink'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => updateCartQty(idx, -1)}
                              aria-label={`Giảm ${item.product_name}`}
                              className="flex h-8 w-8 items-center justify-center hover:bg-surface"
                            >
                              -
                            </button>
                            <span className="w-10 text-center font-mono text-[13px] tabular-price">
                              {item.quantity}
                            </span>
                            <button
                              type="button"
                              disabled={
                                item.line_status === 'OUT_OF_STOCK' ||
                                item.line_status === 'UNAVAILABLE'
                              }
                              onClick={() => updateCartQty(idx, 1)}
                              aria-label={`Tăng ${item.product_name}`}
                              className="flex h-8 w-8 items-center justify-center hover:bg-surface disabled:opacity-35"
                            >
                              +
                            </button>
                          </div>
                          <div className="text-right">
                            {item.price_changed ? (
                              <p className="font-mono text-[11px] text-subtle line-through">
                                {formatVnd(
                                  item.unit_price_at_added * item.quantity,
                                )}
                              </p>
                            ) : item.compare_at_price &&
                              item.compare_at_price > item.current_price ? (
                              <p className="font-mono text-[11px] text-subtle line-through">
                                {formatVnd(
                                  item.compare_at_price * item.quantity,
                                )}
                              </p>
                            ) : null}
                            <p className="font-mono text-title-md tabular-price">
                              {formatVnd(item.line_total)}
                            </p>
                          </div>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>

        <aside
          className={
            isClassic
              ? 'h-fit border-2 border-roast bg-foam p-5'
              : 'h-fit border border-media-bg bg-surface p-5'
          }
        >
          <h2
            className={
              isClassic
                ? 'font-display text-title-md text-roast'
                : 'font-headline text-title-md uppercase text-ink'
            }
          >
            Tóm tắt đơn
          </h2>

          <div
            className={`mt-4 border-b pb-4 ${
              isClassic ? 'border-roast/20' : 'border-media-bg'
            }`}
          >
            <p className="mb-2 font-sans text-body-md">
              {summary.isFreeshipUnlocked
                ? `Đủ điều kiện miễn phí giao hàng toàn quốc (>= ${formatVnd(FREESHIP_THRESHOLD)})`
                : `Thêm ${formatVnd(summary.freeshipRemaining)} để được miễn phí giao hàng`}
            </p>
            <div
              className={`h-1.5 w-full overflow-hidden ${
                isClassic ? 'bg-cream' : 'bg-media-bg'
              }`}
            >
              <div
                className={
                  isClassic
                    ? 'h-full bg-primary transition-all'
                    : 'h-full bg-ink transition-all'
                }
                style={{ width: `${summary.freeshipProgressPct}%` }}
              />
            </div>
          </div>

          <div className="mt-4 space-y-2">
            <label className="font-label text-[11px] uppercase tracking-wider text-subtle">
              Mã giảm giá
            </label>
            <div className="flex gap-2">
              <input
                value={couponInput}
                onChange={(e) => setCouponInput(e.target.value)}
                placeholder="FAWN1968"
                className={
                  isClassic
                    ? 'min-w-0 flex-1 border border-roast/40 bg-cream px-3 py-2 font-mono text-[12px] uppercase outline-none'
                    : 'min-w-0 flex-1 border border-ink/20 bg-bg px-3 py-2 font-mono text-[12px] uppercase outline-none'
                }
              />
              <button
                type="button"
                disabled={busy || !couponInput.trim()}
                onClick={() => void onApplyCoupon()}
                className={
                  isClassic
                    ? 'border border-roast bg-foam px-3 py-2 font-label text-[11px] uppercase text-roast disabled:opacity-50'
                    : 'border border-ink bg-bg px-3 py-2 font-label text-[11px] uppercase text-ink disabled:opacity-50'
                }
              >
                Áp dụng
              </button>
            </div>

            {availableCoupons.length > 0 && (
              <div className="space-y-1 pt-1">
                <p className="font-mono text-[10px] uppercase text-subtle">
                  Mã ưu đãi công khai:
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {availableCoupons.slice(0, 6).map((cp) => (
                    <button
                      key={cp.id}
                      type="button"
                      disabled={busy}
                      onClick={() => void onApplyCoupon(cp.code)}
                      title={
                        cp.remaining_to_min_order > 0
                          ? `Mua thêm ${formatVnd(cp.remaining_to_min_order)} để đạt đơn tối thiểu`
                          : cp.name
                      }
                      className={`border px-2 py-1 font-mono text-[10px] uppercase ${
                        isClassic
                          ? 'border-roast/40 bg-cream text-roast hover:border-roast'
                          : 'border-ink/25 bg-bg text-ink hover:border-ink'
                      }`}
                    >
                      {cp.code}
                      {cp.remaining_to_min_order > 0
                        ? ` (thiếu ${formatVnd(cp.remaining_to_min_order)})`
                        : ''}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {(cartData?.applied_coupons ?? []).length > 0 && (
              <div className="flex flex-wrap gap-2 pt-1">
                {cartData!.applied_coupons.map((c) => (
                  <span
                    key={c.code}
                    className={
                      isClassic
                        ? 'inline-flex items-center gap-2 border border-roast/40 bg-cream px-2 py-1 font-mono text-[10px] uppercase'
                        : 'inline-flex items-center gap-2 border border-ink/20 bg-bg px-2 py-1 font-mono text-[10px] uppercase'
                    }
                  >
                    {c.code} (-{formatVnd(c.discount_amount)})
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
            {(cartData?.coupon_messages ?? []).map((msg, i) => (
              <p key={`${i}-${msg}`} className="font-mono text-[11px] text-primary">
                {msg}
              </p>
            ))}
            <p className="font-mono text-[10px] text-subtle">
              Có thể cộng dồn tối đa 1 mã giảm giá hàng + 1 mã freeship.
            </p>
          </div>

          <div className="mt-5 space-y-2 font-mono text-[13px]">
            <div className="flex justify-between">
              <span className="text-subtle">Tạm tính</span>
              <span className="tabular-price">{formatVnd(summary.subtotal)}</span>
            </div>
            {summary.productDiscount > 0 && (
              <div className="flex justify-between text-primary">
                <span>Giảm giá hàng</span>
                <span className="tabular-price">
                  -{formatVnd(summary.productDiscount)}
                </span>
              </div>
            )}
            {summary.shippingDiscount > 0 && (
              <div className="flex justify-between text-primary">
                <span>Giảm phí vận chuyển</span>
                <span className="tabular-price">
                  -{formatVnd(summary.shippingDiscount)}
                </span>
              </div>
            )}
            <div
              className={`flex justify-between border-t pt-3 text-base font-semibold ${
                isClassic ? 'border-roast/20' : 'border-media-bg'
              }`}
            >
              <span>Ước tính</span>
              <span className="tabular-price">
                {formatVnd(summary.estimatedTotal)}
              </span>
            </div>
          </div>

          {validSelectedCount === 0 ||
          Boolean(cartData?.summary.has_blocking_issues) ? (
            <button
              type="button"
              disabled
              className={
                isClassic
                  ? 'mt-5 w-full cursor-not-allowed bg-primary py-3 font-label text-label-lg uppercase text-on-primary opacity-45'
                  : 'mt-5 w-full cursor-not-allowed bg-ink py-3 font-label text-label-lg uppercase text-on-ink opacity-45'
              }
            >
              Tiến hành đặt hàng
            </button>
          ) : (
            <Link
              href={isClassic ? '/checkout?era=1968' : '/checkout'}
              className={
                isClassic
                  ? 'mt-5 block w-full bg-primary py-3 text-center font-label text-label-lg uppercase text-on-primary'
                  : 'mt-5 block w-full bg-ink py-3 text-center font-label text-label-lg uppercase text-on-ink'
              }
            >
              Tiến hành đặt hàng
            </Link>
          )}
          <p className="mt-3 font-mono text-[10px] text-subtle">
            Giá và tồn kho được kiểm tra lại theo thời gian thực khi đặt hàng.
          </p>
        </aside>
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

export function CartPageClient({ initialEra = 'modern' }: { initialEra?: Era }) {
  return (
    <StorefrontProvider initialEra={initialEra}>
      <CartPageInner />
    </StorefrontProvider>
  );
}
