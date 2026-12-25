'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CATEGORY_TABS,
  DIPTYCH_SPOTS,
  FAWN_PRODUCTS,
  filterProductsByCategory,
  formatVnd,
  getProductById,
  RING_PRODUCTS,
  type DiptychSpot,
} from '@/lib/storefront-data';
import { useStorefront } from './StorefrontProvider';

export function WorldModern2026() {
  const {
    era,
    activeCat,
    favs,
    summary,
    recentlyAddedIds,
    setActiveCat,
    setCartOpen,
    openQuickView,
    toggleFav,
    addToCart,
    switchEra,
  } = useStorefront();

  const [activeSpotKey, setActiveSpotKey] = useState<DiptychSpot['key']>('blazer');
  const [frontRingIdx, setFrontRingIdx] = useState(0);
  const [cursorPreview, setCursorPreview] = useState<{
    img: string;
    label: string;
    x: number;
    y: number;
  } | null>(null);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const plateRefs = useRef<(HTMLDivElement | null)[]>([]);
  const ringStateRef = useRef({
    angle: 0,
    velocity: 0,
    hovered: false,
    dragging: false,
    startX: 0,
    lastX: 0,
    startAngle: 0,
  });

  const filteredProducts = useMemo(
    () => filterProductsByCategory(FAWN_PRODUCTS, activeCat),
    [activeCat],
  );

  // 3D Rotating Lookbook Ring (4 poses, rack focus, drag with inertia)
  useEffect(() => {
    if (era !== 'modern') return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let rafId = 0;

    const tick = () => {
      const st = ringStateRef.current;
      if (!st.hovered && !st.dragging && !reduced) {
        st.angle -= 0.14;
      } else if (!st.dragging && Math.abs(st.velocity) > 0.02) {
        st.angle += st.velocity;
        st.velocity *= 0.92;
      }

      const isNarrow = window.innerWidth <= 600;
      const rx = isNarrow ? 132 : 200;
      const rz = isNarrow ? 88 : 120;

      let bestIdx = 0;
      let bestCos = -2;

      plateRefs.current.forEach((plate, i) => {
        if (!plate) return;
        const deg = st.angle + i * 90;
        const rad = (deg * Math.PI) / 180;
        const x = Math.sin(rad) * rx;
        const z = Math.cos(rad) * rz;
        const d = (z + rz) / (2 * rz);
        const scale = 0.72 + d * 0.31;
        const opacity = 0.46 + d * 0.54;
        const blur = reduced ? 0 : (1 - d) * 2.2;
        const bright = 0.76 + d * 0.26;
        const rotY = Math.sin(rad) * -14;

        plate.style.transform = `translate3d(${x.toFixed(1)}px, 0, ${z.toFixed(1)}px) rotateY(${rotY.toFixed(1)}deg) scale(${scale.toFixed(3)})`;
        plate.style.filter = `blur(${blur.toFixed(2)}px) brightness(${bright.toFixed(2)})`;
        plate.style.zIndex = String(Math.round(d * 20));
        const img = plate.querySelector('img');
        if (img) img.style.opacity = opacity.toFixed(3);

        if (Math.cos(rad) > bestCos) {
          bestCos = Math.cos(rad);
          bestIdx = i;
        }
      });

      setFrontRingIdx((prev) => (prev === bestIdx ? prev : bestIdx));
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [era]);

  const snapRingBy = (deltaDeg: number) => {
    const st = ringStateRef.current;
    st.velocity = 0;
    st.angle = Math.round((st.angle + deltaDeg) / 90) * 90;
  };

  const activeSpot = DIPTYCH_SPOTS[activeSpotKey];
  const activeSpotProduct = getProductById(activeSpot.productId) ?? FAWN_PRODUCTS[0];
  const activeRingProduct = RING_PRODUCTS[frontRingIdx] ?? RING_PRODUCTS[0];

  return (
    <div className="min-h-screen bg-bg pb-28 text-ink">
      {/* Sticky Minimal Header */}
      <header className="sticky top-0 z-40 border-b border-surface bg-bg">
        <div className="mx-auto grid h-14 max-w-[1280px] grid-cols-2 items-center px-4 sm:px-gutter-lg lg:grid-cols-3">
          <nav
            className="hidden items-center gap-gutter-lg lg:flex"
            aria-label="Điều hướng chính 2026"
          >
            <a
              href="#md-lookbook"
              className="font-label text-label-md uppercase text-muted transition-colors hover:text-ink"
            >
              LOOKBOOK
            </a>
            <a
              href="#md-shop"
              className="font-label text-label-md uppercase text-muted transition-colors hover:text-ink"
            >
              BỘ SƯU TẬP
            </a>
            <Link
              href="/catalog"
              className="font-label text-label-md uppercase text-muted transition-colors hover:text-ink"
            >
              DANH MỤC
            </Link>
            <Link
              href="/story"
              className="font-label text-label-md uppercase text-muted transition-colors hover:text-ink"
            >
              CÂU CHUYỆN
            </Link>
            <button
              type="button"
              onClick={() => switchEra('classic')}
              className="font-label text-label-md uppercase text-primary transition-colors hover:text-primary-deep"
            >
              BÁO 1968
            </button>
          </nav>

          <a
            href="#top-2026"
            className="flex items-center gap-gutter-sm lg:justify-self-center"
          >
            <img
              src="/images/fawn_logo_v7b_modern_2026.jpg"
              alt="Biểu trưng Fawn 2026"
              className="h-8 w-8 border border-ink/20 object-cover"
            />
            <span className="font-headline text-title-md uppercase tracking-[0.22em] text-ink">
              FAWN
            </span>
          </a>

          <div className="flex items-center justify-self-end gap-4 sm:gap-gutter-lg">
            <Link
              href="/story"
              className="font-label text-label-md uppercase text-muted hover:text-ink lg:hidden"
            >
              STORY
            </Link>
            <span className="font-label text-label-md uppercase text-ink">
              LƯU (<span className="tabular-price">{favs.size}</span>)
            </span>
            <button
              type="button"
              onClick={() => setCartOpen(true)}
              className="border-b border-ink pb-0.5 font-label text-label-md uppercase text-ink"
            >
              GIỎ (<span className="tabular-price">{summary.totalQty}</span>)
            </button>
          </div>
        </div>
      </header>

      {/* Asymmetric Hero + 3D Rotating Lookbook Ring */}
      <section id="top-2026" className="border-b border-media-bg bg-surface">
        <div className="mx-auto grid min-h-[640px] max-w-[1280px] grid-cols-1 items-center gap-gutter-xl px-4 py-10 sm:px-gutter-lg lg:grid-cols-12 lg:py-section">
          {/* Left Copy */}
          <div className="flex flex-col gap-gutter-lg lg:col-span-5">
            <p className="font-label text-label-md uppercase text-subtle">
              FAWN · FLAGSHIP 2026
            </p>
            <h1 className="vi-reveal-safe font-headline text-headline-lg-mobile text-ink sm:text-headline-lg">
              Tối giản.
              <br />
              Tĩnh lặng.
              <br />
              Sâu sắc.
            </h1>
            <p className="max-w-prose font-sans text-body-md text-muted">
              Lấy cảm hứng từ dáng vẻ thanh mảnh của chú nai nhỏ đội bông hoa tinh tế, Fawn chưng
              cất phom may đo Sài Gòn 1968 vào những đường cắt phẳng lặng — giữ trọn độ rủ tự nhiên
              trên nền vải dạ và lanh Bỉ 280gsm.
            </p>
            <div className="flex flex-wrap items-center gap-gutter-lg pt-gutter-sm">
              <a
                href="#md-shop"
                className="inline-flex items-center justify-center bg-ink px-gutter-lg py-gutter-md font-label text-label-lg uppercase text-on-ink transition-colors duration-editorial hover:bg-muted"
              >
                Xem bộ sưu tập
              </a>
              <Link
                href="/story"
                className="border-b border-ink pb-1 font-label text-label-md uppercase text-ink transition-colors hover:text-muted"
              >
                Giấc mơ Hai Thời Đại →
              </Link>
            </div>
          </div>

          {/* Right 3D Ring */}
          <div className="flex min-w-0 flex-col items-center lg:col-span-7">
            <div className="relative flex h-[380px] w-full items-center justify-center overflow-hidden border border-ink/15 bg-media-bg sm:h-[440px]">
              <img
                src="/images/hero_luxury_backdrop.jpg"
                alt=""
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 h-full w-full select-none object-cover opacity-55"
              />
              <div className="pointer-events-none absolute inset-0 bg-surface/35" />
              <svg
                viewBox="0 0 420 420"
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 h-full w-full opacity-30"
              >
                <path
                  d="M 85 400 L 85 170 A 125 125 0 0 1 335 170 L 335 400"
                  fill="none"
                  stroke="#0e0e0e"
                  strokeWidth="0.9"
                />
                <path
                  d="M 101 400 L 101 174 A 109 109 0 0 1 319 174 L 319 400"
                  fill="none"
                  stroke="#0e0e0e"
                  strokeWidth="0.5"
                />
                <line x1="210" y1="24" x2="210" y2="52" stroke="#0e0e0e" strokeWidth="0.8" />
                <text
                  x="210"
                  y="72"
                  textAnchor="middle"
                  fill="#0e0e0e"
                  fontSize="9"
                  letterSpacing="4"
                >
                  ATELIER FAWN · N° 04
                </text>
              </svg>

              <div
                ref={stageRef}
                aria-label="Vòng xoay 3D 4 dáng mẫu Fawn"
                onMouseEnter={() => {
                  ringStateRef.current.hovered = true;
                }}
                onMouseLeave={() => {
                  ringStateRef.current.hovered = false;
                  ringStateRef.current.dragging = false;
                }}
                onPointerDown={(e) => {
                  const st = ringStateRef.current;
                  st.dragging = true;
                  st.velocity = 0;
                  st.startX = e.clientX;
                  st.lastX = e.clientX;
                  st.startAngle = st.angle;
                  e.currentTarget.setPointerCapture(e.pointerId);
                }}
                onPointerMove={(e) => {
                  const st = ringStateRef.current;
                  if (!st.dragging) return;
                  const dx = e.clientX - st.lastX;
                  st.lastX = e.clientX;
                  st.velocity = dx * 0.35;
                  st.angle = st.startAngle + (e.clientX - st.startX) * 0.35;
                }}
                onPointerUp={(e) => {
                  const st = ringStateRef.current;
                  if (!st.dragging) return;
                  const moved = Math.abs(e.clientX - st.startX);
                  st.dragging = false;
                  if (moved < 6) {
                    const target = (e.target as HTMLElement).closest<HTMLElement>('[data-ring-idx]');
                    if (target) {
                      const idx = Number(target.dataset.ringIdx);
                      const pid = target.dataset.productId;
                      if (idx === frontRingIdx && pid) {
                        openQuickView(pid);
                      } else {
                        st.angle = -idx * 90;
                        st.velocity = 0;
                      }
                    }
                  }
                }}
                className="md-ring-stage relative z-10 h-[360px] w-full cursor-grab select-none active:cursor-grabbing sm:h-[420px]"
              >
                {RING_PRODUCTS.map((product, idx) => (
                  <div
                    key={product.id}
                    ref={(el) => {
                      plateRefs.current[idx] = el;
                    }}
                    data-ring-idx={idx}
                    data-product-id={product.id}
                    className="md-ring-plate cursor-pointer select-none overflow-hidden border border-ink/20 bg-media-bg"
                  >
                    <img
                      src={product.img}
                      alt={product.name}
                      draggable={false}
                      className="h-full w-full object-cover"
                    />
                    <div className="absolute inset-x-0 bottom-0 flex items-center justify-between border-t border-ink/15 bg-bg/95 px-2.5 py-1.5">
                      <span className="font-label text-[11px] uppercase text-ink">
                        LOOK 0{idx + 1}
                      </span>
                      <span className="font-mono text-[11px] tabular-price text-ink">
                        {formatVnd(product.price)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="mt-gutter-md flex items-center gap-gutter-lg border-t border-media-bg pt-gutter-md">
              <button
                type="button"
                onClick={() => snapRingBy(90)}
                aria-label="Mẫu trước"
                className="flex h-9 w-9 items-center justify-center border border-ink text-ink transition-colors hover:bg-ink hover:text-on-ink"
              >
                ←
              </button>
              <div className="min-w-[200px] text-center sm:min-w-[240px]">
                <p className="font-title text-title-md text-ink">{activeRingProduct.name}</p>
                <p className="font-mono text-mono-md tabular-price text-subtle">
                  LOOK 0{frontRingIdx + 1} · {formatVnd(activeRingProduct.price)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => snapRingBy(-90)}
                aria-label="Mẫu tiếp theo"
                className="flex h-9 w-9 items-center justify-center border border-ink text-ink transition-colors hover:bg-ink hover:text-on-ink"
              >
                →
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Lookbook Diptych — strictly items-start, min-w-0, w-full aspect-[3/4] */}
      <section
        id="md-lookbook"
        className="mx-auto max-w-[1280px] border-b border-surface px-4 py-section sm:px-gutter-lg"
      >
        <div className="mb-gutter-xl flex items-end justify-between gap-4">
          <div>
            <p className="mb-gutter-xs font-label text-label-md uppercase text-subtle">
              LOOKBOOK DIPTYCH
            </p>
            <h2 className="vi-reveal-safe font-headline text-headline-md text-ink">
              Chạm điểm neo cận cảnh trang phục
            </h2>
          </div>
          <p className="hidden font-sans text-body-md text-muted md:block">
            Rê chuột hoặc chạm chấm số 1, 2, 3 để xem chi tiết từng món.
          </p>
        </div>

        <div className="grid grid-cols-1 items-start gap-gutter-lg lg:grid-cols-12">
          {/* Portrait 1 */}
          <div className="md-portrait relative min-w-0 overflow-visible bg-media-bg lg:col-span-4">
            <img
              src="/images/look_blazer_sand.jpg"
              alt="Lookbook Blazer Dạ Cát Fawn"
              className="aspect-[3/4] w-full object-cover"
            />
            {(['blazer', 'skirt'] as const).map((key) => {
              const spot = DIPTYCH_SPOTS[key];
              const p = getProductById(spot.productId)!;
              return (
                <div
                  key={spot.key}
                  className="md-spot-anchor"
                  style={{ top: spot.top, left: spot.left }}
                  onMouseEnter={() => setActiveSpotKey(spot.key)}
                >
                  <button
                    type="button"
                    onClick={() => setActiveSpotKey(spot.key)}
                    aria-label={`Xem điểm neo ${spot.num}: ${p.name}`}
                    className={`flex h-7 w-7 items-center justify-center rounded-full border border-on-ink font-mono text-[11px] transition-transform hover:scale-110 ${
                      activeSpotKey === spot.key
                        ? 'bg-primary text-on-primary'
                        : 'bg-ink text-on-ink'
                    }`}
                  >
                    {spot.num}
                  </button>
                  <div className="md-hover-card left-10 top-0 hidden border border-ink bg-bg p-gutter-sm sm:block">
                    <div className="flex gap-gutter-sm">
                      <img
                        src={p.img}
                        alt={p.name}
                        className="h-20 w-14 shrink-0 bg-media-bg object-cover"
                      />
                      <div className="flex min-w-0 flex-col justify-between">
                        <div>
                          <p className="font-title text-body-md font-medium text-ink">{p.name}</p>
                          <p className="font-mono text-[11px] tabular-price text-muted">
                            {formatVnd(p.price)}
                          </p>
                          <p className="mt-1 font-sans text-[11px] text-subtle">{p.mat}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => openQuickView(p.id)}
                          className="mt-1 self-start border-b border-ink font-label text-[11px] uppercase text-ink"
                        >
                          XEM CHI TIẾT →
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Portrait 2 */}
          <div className="md-portrait relative min-w-0 overflow-visible bg-media-bg lg:col-span-4">
            <img
              src="/images/look_ivory_vest.jpg"
              alt="Lookbook Vest Ngà Cổ Điển Fawn"
              className="aspect-[3/4] w-full object-cover"
            />
            {(() => {
              const spot = DIPTYCH_SPOTS.ivory;
              const p = getProductById(spot.productId)!;
              return (
                <div
                  className="md-spot-anchor"
                  style={{ top: spot.top, left: spot.left }}
                  onMouseEnter={() => setActiveSpotKey(spot.key)}
                >
                  <button
                    type="button"
                    onClick={() => setActiveSpotKey(spot.key)}
                    aria-label={`Xem điểm neo ${spot.num}: ${p.name}`}
                    className={`flex h-7 w-7 items-center justify-center rounded-full border border-on-ink font-mono text-[11px] transition-transform hover:scale-110 ${
                      activeSpotKey === spot.key
                        ? 'bg-primary text-on-primary'
                        : 'bg-ink text-on-ink'
                    }`}
                  >
                    {spot.num}
                  </button>
                  <div className="md-hover-card right-10 top-0 hidden border border-ink bg-bg p-gutter-sm sm:block">
                    <div className="flex gap-gutter-sm">
                      <img
                        src={p.img}
                        alt={p.name}
                        className="h-20 w-14 shrink-0 bg-media-bg object-cover"
                      />
                      <div className="flex min-w-0 flex-col justify-between">
                        <div>
                          <p className="font-title text-body-md font-medium text-ink">{p.name}</p>
                          <p className="font-mono text-[11px] tabular-price text-muted">
                            {formatVnd(p.price)}
                          </p>
                          <p className="mt-1 font-sans text-[11px] text-subtle">{p.mat}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => openQuickView(p.id)}
                          className="mt-1 self-start border-b border-ink font-label text-[11px] uppercase text-ink"
                        >
                          XEM CHI TIẾT →
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>

          {/* Right Info Panel */}
          <aside className="flex min-w-0 flex-col gap-gutter-md border border-media-bg bg-surface p-gutter-lg lg:col-span-4">
            <p className="font-label text-label-md uppercase text-subtle">{activeSpot.tag}</p>
            <h3 className="font-headline text-headline-md text-ink">{activeSpotProduct.name}</h3>
            <p className="font-mono text-mono-md tabular-price text-ink">
              {formatVnd(activeSpotProduct.price)}
            </p>
            <p className="font-sans text-body-md text-muted">{activeSpotProduct.desc}</p>
            <div className="flex flex-col gap-gutter-xs border-t border-media-bg pt-gutter-md">
              <p className="font-sans text-body-md text-ink">
                <span className="text-subtle">Chất liệu:</span> {activeSpotProduct.mat}
              </p>
              <p className="font-sans text-body-md text-ink">
                <span className="text-subtle">Phom dáng:</span> {activeSpotProduct.fit}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-gutter-sm pt-gutter-sm">
              <button
                type="button"
                onClick={(e) =>
                  addToCart(activeSpotProduct.id, 'M', e.currentTarget, {
                    slug: activeSpotProduct.slug,
                    preferredColorSlug: activeSpotProduct.preferredColorSlug,
                  })
                }
                className="flex-1 bg-ink px-gutter-md py-gutter-md font-label text-label-lg uppercase text-on-ink transition-colors hover:bg-muted"
              >
                {recentlyAddedIds[activeSpotProduct.id]
                  ? 'ĐÃ THÊM ✓'
                  : 'THÊM VÀO GIỎ · SIZE M'}
              </button>
              <button
                type="button"
                onClick={() => openQuickView(activeSpotProduct.id)}
                className="border border-ink px-gutter-md py-gutter-md font-label text-label-lg uppercase text-ink transition-colors hover:bg-ink hover:text-on-ink"
              >
                CHI TIẾT
              </button>
            </div>
          </aside>
        </div>
      </section>

      {/* Flat Gallery Grid */}
      <section
        id="md-shop"
        className="mx-auto max-w-[1280px] border-b border-surface px-4 py-section sm:px-gutter-lg"
      >
        <div className="mb-gutter-xl flex flex-wrap items-end justify-between gap-gutter-md">
          <div>
            <p className="mb-gutter-xs font-label text-label-md uppercase text-subtle">
              BỘ SƯU TẬP FAWN
            </p>
            <h2 className="vi-reveal-safe font-headline text-headline-md text-ink">
              6 Thiết kế Hai Thời Đại
            </h2>
          </div>

          <div role="tablist" aria-label="Lọc bộ sưu tập" className="flex flex-wrap gap-gutter-lg">
            {CATEGORY_TABS.map((tab) => {
              const active = activeCat === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveCat(tab.id)}
                  className={`pb-1 font-label text-label-md uppercase transition-colors ${
                    active
                      ? 'border-b-2 border-ink text-ink'
                      : 'text-muted hover:text-ink'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 items-stretch gap-gutter-xl sm:grid-cols-2 lg:grid-cols-3">
          {filteredProducts.map((product) => {
            const isFav = favs.has(product.id);
            const justAdded = Boolean(recentlyAddedIds[product.id]);
            return (
              <article key={product.id} className="group flex flex-col bg-bg">
                <div className="relative mb-gutter-sm aspect-[3/4] overflow-hidden bg-media-bg">
                  <img
                    src={product.img}
                    alt={product.name}
                    onClick={() => openQuickView(product.id)}
                    className="h-full w-full cursor-pointer object-cover transition-transform duration-500 group-hover:scale-105"
                  />
                  <span className="absolute left-3 top-3 bg-bg px-2 py-0.5 font-label text-[11px] uppercase text-ink">
                    {product.badge}
                  </span>
                  <button
                    type="button"
                    onClick={() => toggleFav(product.id)}
                    aria-label={`Yêu thích ${product.name}`}
                    aria-pressed={isFav}
                    className="absolute right-3 top-3 flex h-8 w-8 items-center justify-center bg-bg/90 text-ink"
                  >
                    <svg
                      width="16"
                      height="16"
                      viewBox="0 0 24 24"
                      fill={isFav ? '#b3261e' : 'none'}
                      stroke={isFav ? '#b3261e' : 'currentColor'}
                      strokeWidth="1.6"
                      aria-hidden="true"
                    >
                      <path d="M12 20.5s-7.5-4.7-9.5-9A5.4 5.4 0 0 1 12 6a5.4 5.4 0 0 1 9.5 5.5c-2 4.3-9.5 9-9.5 9Z" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    onClick={(e) =>
                      addToCart(product.id, 'M', e.currentTarget, {
                        slug: product.slug,
                        preferredColorSlug: product.preferredColorSlug,
                      })
                    }
                    className={`absolute bottom-0 left-0 right-0 py-2.5 font-label text-label-md uppercase transition-transform duration-300 sm:translate-y-full sm:group-hover:translate-y-0 ${
                      justAdded ? 'translate-y-0 bg-primary text-on-primary' : 'bg-ink text-on-ink hover:bg-muted'
                    }`}
                  >
                    {justAdded ? 'ĐÃ THÊM ✓' : 'THÊM NHANH · SIZE M'}
                  </button>
                </div>

                <div className="flex items-baseline justify-between gap-gutter-sm">
                  <button
                    type="button"
                    onClick={() => openQuickView(product.id)}
                    className="text-left font-title text-title-md text-ink hover:underline"
                  >
                    {product.name}
                  </button>
                  <span className="font-mono text-mono-md tabular-price text-ink">
                    {formatVnd(product.price)}
                  </span>
                </div>
                <p className="font-sans text-body-md text-subtle">
                  {product.mat} · {product.fit}
                </p>
              </article>
            );
          })}
        </div>
      </section>

      {/* Editorial Index Table */}
      <section id="md-index" className="mx-auto max-w-[1280px] px-4 py-section sm:px-gutter-lg">
        <div className="mb-gutter-lg">
          <p className="mb-gutter-xs font-label text-label-md uppercase text-subtle">
            MỤC LỤC LƯU TRỮ
          </p>
          <h2 className="vi-reveal-safe font-headline text-headline-md text-ink">
            Danh mục vải &amp; phom mẫu
          </h2>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b-2 border-ink">
                <th className="py-gutter-sm pr-gutter-md font-label text-label-md uppercase text-subtle">
                  Số
                </th>
                <th className="py-gutter-sm pr-gutter-md font-label text-label-md uppercase text-subtle">
                  Thiết kế
                </th>
                <th className="hidden py-gutter-sm pr-gutter-md font-label text-label-md uppercase text-subtle md:table-cell">
                  Chất liệu
                </th>
                <th className="py-gutter-sm text-right font-label text-label-md uppercase text-subtle">
                  Giá niêm yết
                </th>
              </tr>
            </thead>
            <tbody onMouseLeave={() => setCursorPreview(null)}>
              {FAWN_PRODUCTS.map((product) => (
                <tr
                  key={product.id}
                  onClick={() => openQuickView(product.id)}
                  onMouseMove={(e) =>
                    setCursorPreview({
                      img: product.img,
                      label: `${product.num} · ${product.name}`,
                      x: e.clientX + 20,
                      y: e.clientY - 40,
                    })
                  }
                  className="cursor-pointer border-b border-surface transition-colors hover:bg-surface"
                >
                  <td className="py-gutter-md pr-gutter-md font-mono text-mono-md tabular-price text-subtle">
                    {product.num}
                  </td>
                  <td className="py-gutter-md pr-gutter-md font-title text-title-md text-ink">
                    {product.name}
                  </td>
                  <td className="hidden py-gutter-md pr-gutter-md font-sans text-body-md text-muted md:table-cell">
                    {product.mat}
                  </td>
                  <td className="py-gutter-md text-right font-mono text-mono-md tabular-price text-ink">
                    {formatVnd(product.price)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Heritage Statement Band */}
      <section className="border-t border-media-bg bg-surface py-section">
        <div className="mx-auto grid max-w-[1280px] grid-cols-1 items-center gap-gutter-xl px-4 sm:px-gutter-lg lg:grid-cols-12">
          <div className="lg:col-span-7">
            <p className="font-body text-headline-md text-ink">
              “Mỗi đường chiết eo của Fawn đều giữ lại nhịp thở chậm rãi của hiệu may Sài Gòn năm
              1968 — thanh mảnh, tĩnh lặng và bền bỉ qua thời gian.”
            </p>
          </div>
          <div className="flex flex-col gap-gutter-md lg:col-span-5">
            <div className="grid grid-cols-3 gap-gutter-md border-b border-media-bg pb-gutter-md">
              <div>
                <p className="font-label text-label-md uppercase text-subtle">Khởi nguồn</p>
                <p className="font-mono text-title-md tabular-price text-ink">1968</p>
              </div>
              <div>
                <p className="font-label text-label-md uppercase text-subtle">Thiết kế</p>
                <p className="font-mono text-title-md tabular-price text-ink">06 mẫu</p>
              </div>
              <div>
                <p className="font-label text-label-md uppercase text-subtle">Đã lưu</p>
                <p className="font-mono text-title-md tabular-price text-ink">{favs.size}</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-6">
              <button
                type="button"
                onClick={() => switchEra('classic')}
                className="border-b border-primary pb-1 font-label text-label-md uppercase text-primary hover:text-primary-deep"
              >
                Lật lại ấn bản báo 1968 →
              </button>
              <Link
                href="/story"
                className="border-b border-ink pb-1 font-label text-label-md uppercase text-ink hover:text-muted"
              >
                Xem Landing Page →
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* Desktop Floating Cursor Preview on Archive Index */}
      {cursorPreview && (
        <div
          aria-hidden="true"
          style={{ transform: `translate3d(${cursorPreview.x}px, ${cursorPreview.y}px, 0)` }}
          className="pointer-events-none fixed left-0 top-0 z-40 hidden w-44 border border-ink bg-bg p-1.5 lg:block"
        >
          <img
            src={cursorPreview.img}
            alt=""
            className="aspect-[3/4] w-full bg-media-bg object-cover"
          />
          <p className="truncate pt-1 font-mono text-[11px] text-ink">{cursorPreview.label}</p>
        </div>
      )}
    </div>
  );
}
