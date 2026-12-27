'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  addToWishlistApi,
  fetchProductDetail,
  removeFromWishlistApi,
  type ProductDetailData,
  type ProductDetailVariant,
} from '@/lib/catalog-api';
import { formatVnd, type ProductSize } from '@/lib/storefront-data';
import { useStorefront } from '@/components/storefront/StorefrontProvider';
import { ProductReviewsSection } from './ProductReviewsSection';

type GalleryMode = 'model' | 'split-2x2';
type FitPref = 'slim' | 'regular' | 'relaxed';

function recommendSize(heightCm: number, weightKg: number, pref: FitPref): string {
  const score = (heightCm - 155) * 0.4 + (weightKg - 45) * 0.9 + (pref === 'slim' ? -4 : pref === 'relaxed' ? 5 : 0);
  if (score < 10) return 'S';
  if (score < 22) return 'M';
  if (score < 36) return 'L';
  return 'May đo';
}

export function ProductDetailClient({ slug }: { slug: string }) {
  const { era, favs, toggleFav, addToCart, switchEra, recentlyAddedIds } = useStorefront();
  const isClassic = era === 'classic';

  const [product, setProduct] = useState<ProductDetailData | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  // Selected color & size (handles all 3 variant shapes)
  const [selectedColorId, setSelectedColorId] = useState<string | null>(null);
  const [selectedSizeId, setSelectedSizeId] = useState<string | null>(null);

  // Gallery modes: Default model view vs 2x2 split product grid
  const [galleryMode, setGalleryMode] = useState<GalleryMode>('model');
  const [activeImageIdx, setActiveImageIdx] = useState(0);

  // 2.2x Fabric Loupe
  const [loupeEnabled, setLoupeEnabled] = useState(false);
  const [loupePos, setLoupePos] = useState<{ xPct: number; yPct: number; visible: boolean }>({
    xPct: 50,
    yPct: 50,
    visible: false,
  });

  // 1-tap Fit Meter & Size Guide Modal
  const [heightCm, setHeightCm] = useState(164);
  const [weightKg, setWeightKg] = useState(54);
  const [fitPref, setFitPref] = useState<FitPref>('regular');
  const [sizeGuideOpen, setSizeGuideOpen] = useState(false);

  const addBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setNotFound(false);

    fetchProductDetail(slug)
      .then((data) => {
        if (!active) return;
        if (!data) {
          setNotFound(true);
          return;
        }
        setProduct(data);

        // Pre-select default active variant (UC-PRD-04)
        const defaultVar =
          data.variants.find((v) => v.is_default && v.available_qty > 0) ??
          data.variants.find((v) => v.available_qty > 0) ??
          data.variants[0];

        if (defaultVar) {
          const colorAttr = defaultVar.attributes.find((a) => a.attribute_code === 'color');
          const sizeAttr = defaultVar.attributes.find((a) => a.attribute_code === 'size');
          setSelectedColorId(colorAttr?.value_id ?? null);
          setSelectedSizeId(sizeAttr?.value_id ?? null);
        }
      })
      .catch(() => {
        if (active) setNotFound(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [slug]);

  const hasColors = (product?.colors.length ?? 0) > 0;
  const hasSizes = (product?.sizes.length ?? 0) > 0;

  // Cross-filter gallery images by selected color (fallback to all product images — BR-PRD-06/EC-4)
  const displayImages = useMemo(() => {
    if (!product) return [];
    if (!selectedColorId) return product.images;
    const colorMatched = product.images.filter(
      (img) => img.color_attribute_value_id === selectedColorId,
    );
    const shared = product.images.filter((img) => img.color_attribute_value_id === null);
    if (colorMatched.length > 0) return [...colorMatched, ...shared];
    return product.images;
  }, [product, selectedColorId]);

  useEffect(() => {
    setActiveImageIdx(0);
  }, [selectedColorId]);

  // Resolve exact SKU / Variant dynamically from selected color + size
  const activeVariant: ProductDetailVariant | null = useMemo(() => {
    if (!product || product.variants.length === 0) return null;
    if (!hasColors && !hasSizes) {
      return product.variants[0];
    }
    return (
      product.variants.find((v) => {
        const cMatch = !hasColors
          ? true
          : v.attributes.some(
              (a) => a.attribute_code === 'color' && a.value_id === selectedColorId,
            );
        const sMatch = !hasSizes
          ? true
          : v.attributes.some(
              (a) => a.attribute_code === 'size' && a.value_id === selectedSizeId,
            );
        return cMatch && sMatch;
      }) ?? null
    );
  }, [product, hasColors, hasSizes, selectedColorId, selectedSizeId]);

  // Cross-availability: which sizes are available for the currently selected color (FR-PRD-12)
  const isSizeAvailable = (sizeId: string): boolean => {
    if (!product) return false;
    return product.variants.some((v) => {
      if (!v.is_active || v.available_qty <= 0) return false;
      const hasSize = v.attributes.some(
        (a) => a.attribute_code === 'size' && a.value_id === sizeId,
      );
      if (!hasSize) return false;
      if (!hasColors || !selectedColorId) return true;
      return v.attributes.some(
        (a) => a.attribute_code === 'color' && a.value_id === selectedColorId,
      );
    });
  };

  const recommendedSizeLabel = useMemo(
    () => recommendSize(heightCm, weightKg, fitPref),
    [heightCm, weightKg, fitPref],
  );

  const applyRecommendedSize = () => {
    if (!product) return;
    const match = product.sizes.find(
      (s) => s.value.toLowerCase() === recommendedSizeLabel.toLowerCase(),
    );
    if (match && isSizeAvailable(match.id)) {
      setSelectedSizeId(match.id);
    }
  };

  if (loading) {
    return (
      <div className={`min-h-screen p-10 font-mono text-sm ${isClassic ? 'np-paper' : 'bg-bg'}`}>
        Đang tải chi tiết sản phẩm...
      </div>
    );
  }

  if (notFound || !product) {
    return (
      <div className={`min-h-screen p-12 text-center ${isClassic ? 'np-paper' : 'bg-bg'}`}>
        <h1 className="font-display text-headline-md">Không tìm thấy sản phẩm</h1>
        <p className="mt-2 text-body-md text-subtle">
          Thiết kế bạn tìm hiện không còn mở bán hoặc đường dẫn không tồn tại.
        </p>
        <Link
          href="/catalog"
          className="mt-6 inline-block border border-ink bg-ink px-6 py-2.5 font-label text-label-md uppercase text-on-ink"
        >
          ← Quay lại Danh mục
        </Link>
      </div>
    );
  }

  const mainImg = displayImages[activeImageIdx] ?? product.images[0];
  const effectivePrice = activeVariant?.effective_price ?? product.min_price;
  const compareAt = activeVariant?.compare_at_price ?? product.base_compare_at_price;
  const discountPct =
    compareAt && compareAt > effectivePrice
      ? Math.round((1 - effectivePrice / compareAt) * 100)
      : 0;
  const isFav = favs.has(product.id);
  const justAdded = Boolean(recentlyAddedIds[product.id]);

  const handleAddToCart = () => {
    if (!activeVariant || activeVariant.available_qty <= 0) return;
    const sizeAttr = activeVariant.attributes.find((a) => a.attribute_code === 'size');
    const sizeLabel = (sizeAttr?.value as ProductSize) ?? 'M';
    addToCart(product.id, sizeLabel, addBtnRef.current, {
      name: product.name,
      price: effectivePrice,
      img: mainImg?.image_url ?? '/images/look_blazer_sand.jpg',
      sku: activeVariant.sku,
      variantLabel: activeVariant.variant_label,
      skuId: activeVariant.id,
    });
  };

  return (
    <div
      className={`min-h-screen pb-28 ${
        isClassic ? 'np-paper text-on-cream' : 'bg-bg text-ink'
      }`}
    >
      {/* Top Bar */}
      <header
        className={`border-b ${
          isClassic
            ? 'border-b-4 border-double border-roast bg-foam'
            : 'border-media-bg bg-bg'
        }`}
      >
        <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-gutter-lg">
          <div className="flex items-center gap-3">
            <Link href="/" className="flex items-center gap-2.5">
              <img
                src={
                  isClassic
                    ? '/images/fawn_logo_v7a_heritage_1968.jpg'
                    : '/images/fawn_logo_v7b_modern_2026.jpg'
                }
                alt="Fawn Logo"
                className={`h-9 w-9 object-cover ${
                  isClassic ? 'rounded-xs border border-roast' : 'border border-ink'
                }`}
              />
              <span
                className={
                  isClassic
                    ? 'font-display text-headline-md text-roast'
                    : 'font-headline text-title-md uppercase tracking-[0.18em] text-ink'
                }
              >
                FAWN
              </span>
            </Link>
            <nav aria-label="Breadcrumb" className="hidden items-center gap-1.5 font-mono text-[11px] text-subtle sm:flex">
              <span>/</span>
              <Link href="/catalog" className="hover:text-primary">
                Danh mục
              </Link>
              {product.breadcrumb.map((b) => (
                <span key={b.id} className="flex items-center gap-1.5">
                  <span>/</span>
                  <Link href={`/catalog?category=${b.slug}`} className="hover:text-primary">
                    {b.name}
                  </Link>
                </span>
              ))}
            </nav>
          </div>

          <div className="flex items-center gap-3">
            <span className="border border-line px-2 py-1 font-mono text-[10px] uppercase text-subtle">
              Màu vải thật 100%
            </span>
            <button
              type="button"
              onClick={() => switchEra(isClassic ? 'modern' : 'classic')}
              className={`px-3 py-1.5 font-label text-[11px] uppercase ${
                isClassic ? 'rounded-xs bg-primary text-on-primary' : 'bg-ink text-on-ink'
              }`}
            >
              {isClassic ? '2026 Flagship' : '1968 Báo In'}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1280px] px-4 py-gutter-lg sm:px-gutter-lg">
        <div className="grid grid-cols-1 items-start gap-gutter-xl lg:grid-cols-12">
          {/* LEFT: Gallery (100% TRUE FABRIC COLOR — NEVER SEPIA) */}
          <section className="min-w-0 lg:col-span-7">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div
                role="group"
                aria-label="Chế độ xem ảnh sản phẩm"
                className={`flex border ${isClassic ? 'border-roast' : 'border-ink'}`}
              >
                <button
                  type="button"
                  onClick={() => setGalleryMode('model')}
                  aria-pressed={galleryMode === 'model'}
                  className={`px-3 py-1.5 font-label text-[11px] uppercase ${
                    galleryMode === 'model'
                      ? isClassic
                        ? 'bg-primary text-on-primary'
                        : 'bg-ink text-on-ink'
                      : 'bg-transparent'
                  }`}
                >
                  Mẫu mặc mặc định
                </button>
                <button
                  type="button"
                  onClick={() => setGalleryMode('split-2x2')}
                  aria-pressed={galleryMode === 'split-2x2'}
                  className={`px-3 py-1.5 font-label text-[11px] uppercase ${
                    galleryMode === 'split-2x2'
                      ? isClassic
                        ? 'bg-primary text-on-primary'
                        : 'bg-ink text-on-ink'
                      : 'bg-transparent'
                  }`}
                >
                  Lưới 2×2 tách SP
                </button>
              </div>

              <button
                type="button"
                onClick={() => setLoupeEnabled((v) => !v)}
                aria-pressed={loupeEnabled}
                className={`border px-3 py-1.5 font-mono text-[11px] uppercase ${
                  loupeEnabled
                    ? 'border-primary bg-primary text-on-primary'
                    : isClassic
                      ? 'border-roast bg-foam text-roast'
                      : 'border-ink bg-bg text-ink'
                }`}
              >
                🔍 Kính lúp vải 2.2× {loupeEnabled ? '(BẬT)' : '(TẮT)'}
              </button>
            </div>

            {galleryMode === 'split-2x2' ? (
              <div className="grid grid-cols-2 gap-gutter-sm">
                {(displayImages.length >= 4
                  ? displayImages.slice(0, 4)
                  : [...displayImages, ...product.images].slice(0, 4)
                ).map((img, i) => (
                  <div
                    key={`${img.id}-${i}`}
                    className={`aspect-[3/4] w-full overflow-hidden border bg-media-bg ${
                      isClassic ? 'border-roast' : 'border-media-bg'
                    }`}
                  >
                    <img
                      src={img.image_url}
                      alt={img.alt_text ?? `${product.name} góc ${i + 1}`}
                      className="h-full w-full object-cover"
                    />
                  </div>
                ))}
              </div>
            ) : (
              <div>
                {/* Main Image Stage with 2.2x Fabric Loupe */}
                <div
                  onMouseMove={(e) => {
                    if (!loupeEnabled) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    const xPct = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
                    const yPct = Math.max(0, Math.min(100, ((e.clientY - rect.top) / rect.height) * 100));
                    setLoupePos({ xPct, yPct, visible: true });
                  }}
                  onMouseLeave={() => setLoupePos((p) => ({ ...p, visible: false }))}
                  className={`relative aspect-[3/4] w-full overflow-hidden border bg-media-bg ${
                    loupeEnabled ? 'cursor-crosshair' : ''
                  } ${isClassic ? 'border-roast' : 'border-media-bg'}`}
                >
                  {mainImg && (
                    <img
                      src={mainImg.image_url}
                      alt={mainImg.alt_text ?? product.name}
                      className="h-full w-full object-cover"
                    />
                  )}

                  {/* 2.2x Fabric Loupe Lens (220% zoom, true fabric color) */}
                  {loupeEnabled && loupePos.visible && mainImg && (
                    <div
                      aria-label="Kính lúp phóng đại thớ vải 2.2 lần"
                      className="pointer-events-none absolute h-44 w-44 -translate-x-1/2 -translate-y-1/2 border-2 border-ink bg-no-repeat"
                      style={{
                        left: `${loupePos.xPct}%`,
                        top: `${loupePos.yPct}%`,
                        backgroundImage: `url(${mainImg.image_url})`,
                        backgroundSize: '220%',
                        backgroundPosition: `${loupePos.xPct}% ${loupePos.yPct}%`,
                      }}
                    >
                      <span className="absolute bottom-1 right-1 bg-ink px-1 py-0.5 font-mono text-[9px] text-on-ink">
                        2.2×
                      </span>
                    </div>
                  )}
                </div>

                {/* Thumbnails */}
                {displayImages.length > 1 && (
                  <div className="mt-3 grid grid-cols-5 gap-2">
                    {displayImages.map((img, idx) => (
                      <button
                        key={img.id}
                        type="button"
                        onClick={() => setActiveImageIdx(idx)}
                        className={`aspect-[3/4] overflow-hidden border bg-media-bg ${
                          idx === activeImageIdx
                            ? isClassic
                              ? 'border-2 border-primary'
                              : 'border-2 border-ink'
                            : 'border-line opacity-75 hover:opacity-100'
                        }`}
                      >
                        <img
                          src={img.image_url}
                          alt={img.alt_text ?? product.name}
                          className="h-full w-full object-cover"
                        />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* RIGHT: Info, Dynamic Variant/SKU, Fit Meter 1-tap, Actions */}
          <section className="min-w-0 lg:col-span-5">
            <div
              className={`border p-gutter-lg ${
                isClassic ? 'border-roast bg-foam' : 'border-media-bg bg-surface'
              }`}
            >
              <div className="flex items-center justify-between gap-2 font-mono text-[11px] uppercase text-subtle">
                <span>{product.brand?.name ?? 'Fawn Atelier'}</span>
                <span>SKU: {activeVariant?.sku ?? product.style_code}</span>
              </div>

              <h1
                className={`vi-reveal-safe mt-2 ${
                  isClassic
                    ? 'font-display text-headline-md text-roast'
                    : 'font-headline text-headline-lg-mobile text-ink'
                }`}
              >
                {product.name}
              </h1>

              {/* Dynamic Effective Price */}
              <div className="mt-3 flex items-baseline gap-3">
                <span className="font-mono text-headline-md font-semibold tabular-price">
                  {formatVnd(effectivePrice)}
                </span>
                {compareAt && compareAt > effectivePrice && (
                  <>
                    <span className="font-mono text-body-md text-subtle line-through tabular-price">
                      {formatVnd(compareAt)}
                    </span>
                    <span className="bg-primary px-1.5 py-0.5 font-mono text-[11px] text-on-primary">
                      -{discountPct}%
                    </span>
                  </>
                )}
              </div>

              {product.description && (
                <p className="mt-4 font-body text-body-md leading-relaxed text-muted">
                  {product.description}
                </p>
              )}

              {/* Case (a) & (b): Color Swatch Selector */}
              {hasColors && (
                <div className="mt-6">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="font-label text-label-md uppercase">Màu sắc</span>
                    <span className="font-mono text-[11px] text-subtle">
                      {product.colors.find((c) => c.id === selectedColorId)?.value ?? 'Chọn màu'}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {product.colors.map((c) => {
                      const active = c.id === selectedColorId;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => setSelectedColorId(c.id)}
                          aria-pressed={active}
                          className={`flex items-center gap-2 border px-3 py-1.5 text-[12px] ${
                            active
                              ? isClassic
                                ? 'border-primary bg-primary text-on-primary'
                                : 'border-ink bg-ink text-on-ink'
                              : 'border-line bg-bg text-ink'
                          }`}
                        >
                          <span
                            className="h-3.5 w-3.5 border border-ink/40"
                            style={{ backgroundColor: c.hex_color ?? '#cccccc' }}
                          />
                          <span>{c.value}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Case (a): Size Selector with Cross-Availability */}
              {hasSizes && (
                <div className="mt-5">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="font-label text-label-md uppercase">Kích thước</span>
                    {product.size_guide && (
                      <button
                        type="button"
                        onClick={() => setSizeGuideOpen(true)}
                        className="font-mono text-[11px] underline hover:text-primary"
                      >
                        Bảng thông số size
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {product.sizes.map((s) => {
                      const available = isSizeAvailable(s.id);
                      const active = s.id === selectedSizeId;
                      return (
                        <button
                          key={s.id}
                          type="button"
                          disabled={!available}
                          onClick={() => setSelectedSizeId(s.id)}
                          aria-pressed={active}
                          className={`min-w-[52px] border px-3 py-2 font-mono text-[12px] transition-colors disabled:cursor-not-allowed disabled:opacity-35 disabled:line-through ${
                            active
                              ? isClassic
                                ? 'border-primary bg-primary text-on-primary'
                                : 'border-ink bg-ink text-on-ink'
                              : 'border-line bg-bg text-ink hover:border-ink'
                          }`}
                        >
                          {s.value}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Fit Meter 1 chạm (only when product has sizes) */}
              {hasSizes && (
                <div
                  className={`mt-5 border p-3.5 ${
                    isClassic ? 'border-roast/30 bg-cream' : 'border-line bg-bg'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-label text-[11px] uppercase tracking-wider">
                      Fit Meter 1 chạm
                    </span>
                    <span className="font-mono text-[11px] font-semibold text-primary">
                      Gợi ý: Size {recommendedSizeLabel}
                    </span>
                  </div>

                  <div className="mt-2.5 grid grid-cols-2 gap-3 text-[12px]">
                    <label className="flex flex-col gap-1">
                      <span className="font-mono text-[11px] text-subtle">
                        Chiều cao: {heightCm} cm
                      </span>
                      <input
                        type="range"
                        min={148}
                        max={185}
                        value={heightCm}
                        onChange={(e) => setHeightCm(Number(e.target.value))}
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="font-mono text-[11px] text-subtle">
                        Cân nặng: {weightKg} kg
                      </span>
                      <input
                        type="range"
                        min={40}
                        max={85}
                        value={weightKg}
                        onChange={(e) => setWeightKg(Number(e.target.value))}
                      />
                    </label>
                  </div>

                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex gap-1">
                      {(
                        [
                          { id: 'slim', label: 'Ôm gọn' },
                          { id: 'regular', label: 'Vừa vặn' },
                          { id: 'relaxed', label: 'Rộng rãi' },
                        ] as const
                      ).map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setFitPref(f.id)}
                          className={`border px-2 py-1 font-label text-[10px] uppercase ${
                            fitPref === f.id
                              ? isClassic
                                ? 'border-primary bg-primary text-on-primary'
                                : 'border-ink bg-ink text-on-ink'
                              : 'border-line bg-transparent'
                          }`}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={applyRecommendedSize}
                      className="font-mono text-[11px] underline hover:text-primary"
                    >
                      Chọn ngay {recommendedSizeLabel}
                    </button>
                  </div>
                </div>
              )}

              {/* Stock & Action Buttons */}
              <div className="mt-6 flex flex-col gap-2.5">
                <p className="font-mono text-[11px] text-subtle">
                  {activeVariant && activeVariant.available_qty > 0
                    ? `Còn hàng · Phiên bản: ${activeVariant.variant_label} (${activeVariant.weight_grams}g)`
                    : 'Tạm hết hàng cho tổ hợp này'}
                </p>

                <div className="flex gap-2">
                  <button
                    ref={addBtnRef}
                    type="button"
                    disabled={!activeVariant || activeVariant.available_qty <= 0}
                    onClick={handleAddToCart}
                    className={`flex-1 py-3.5 font-label text-label-lg uppercase transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                      isClassic
                        ? 'rounded-xs bg-primary text-on-primary hover:bg-primary-deep'
                        : 'bg-ink text-on-ink hover:bg-muted'
                    }`}
                  >
                    {justAdded ? 'ĐÃ THÊM ✓' : 'Thêm vào giỏ hàng'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const removing = favs.has(product.id);
                      toggleFav(product.id);
                      void (removing
                        ? removeFromWishlistApi(product.id)
                        : addToWishlistApi(product.id));
                    }}
                    aria-label={isFav ? 'Bỏ yêu thích' : 'Lưu yêu thích'}
                    className={`w-12 border font-mono text-lg ${
                      isFav
                        ? 'border-primary bg-primary text-on-primary'
                        : isClassic
                          ? 'border-roast bg-foam text-roast'
                          : 'border-ink bg-bg text-ink'
                    }`}
                  >
                    {isFav ? '♥' : '♡'}
                  </button>
                </div>
              </div>

              {/* Material, Fit, Care specs */}
              <dl className="mt-6 space-y-2 border-t border-line pt-4 text-body-md">
                {product.material && (
                  <div className="flex justify-between gap-4">
                    <dt className="font-label text-[11px] uppercase text-subtle">Chất liệu</dt>
                    <dd className="text-right">{product.material}</dd>
                  </div>
                )}
                {product.fit_style && (
                  <div className="flex justify-between gap-4">
                    <dt className="font-label text-[11px] uppercase text-subtle">Phom dáng</dt>
                    <dd className="text-right">{product.fit_style}</dd>
                  </div>
                )}
                {product.care_instructions && (
                  <div className="flex justify-between gap-4">
                    <dt className="font-label text-[11px] uppercase text-subtle">Bảo quản</dt>
                    <dd className="text-right">{product.care_instructions}</dd>
                  </div>
                )}
              </dl>
            </div>
          </section>

          <ProductReviewsSection slug={product.slug} isClassic={isClassic} />
        </div>
      </main>

      {/* Size Guide Modal (100% opaque background) */}
      {sizeGuideOpen && product.size_guide && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={product.size_guide.name}
          className="fixed inset-0 z-[85] flex items-center justify-center bg-ink/50 p-4"
          onClick={() => setSizeGuideOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-lg border p-gutter-lg ${
              isClassic ? 'border-roast bg-foam text-roast' : 'border-ink bg-bg text-ink'
            }`}
          >
            <div className="mb-4 flex items-center justify-between border-b border-line pb-2">
              <h2 className="font-display text-title-md">{product.size_guide.name}</h2>
              <button
                type="button"
                onClick={() => setSizeGuideOpen(false)}
                className="border border-ink px-2 py-0.5 font-mono text-xs"
              >
                Đóng
              </button>
            </div>
            {product.size_guide.chart_data?.columns && product.size_guide.chart_data?.rows && (
              <table className="w-full border-collapse font-mono text-[12px]">
                <thead>
                  <tr className="border-b border-ink">
                    {product.size_guide.chart_data.columns.map((col) => (
                      <th key={col} className="py-2 text-left font-semibold">
                        {col}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {product.size_guide.chart_data.rows.map((row, rIdx) => (
                    <tr key={rIdx} className="border-b border-line">
                      {row.map((cell, cIdx) => (
                        <td key={cIdx} className="py-2">
                          {cell}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {product.size_guide.notes && (
              <p className="mt-3 text-body-md text-subtle">{product.size_guide.notes}</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
