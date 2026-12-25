'use client';

import Link from 'next/link';
import { useMemo, useRef, useState } from 'react';
import {
  CATEGORY_TABS,
  FAWN_PRODUCTS,
  filterProductsByCategory,
  formatVnd,
} from '@/lib/storefront-data';
import { useStorefront } from './StorefrontProvider';

export function WorldClassic1968() {
  const {
    activeCat,
    setActiveCat,
    openQuickView,
    addToCart,
    switchEra,
  } = useStorefront();

  const carTrackRef = useRef<HTMLDivElement | null>(null);
  const [carProgress, setCarProgress] = useState(0.25);

  const filteredProducts = useMemo(
    () => filterProductsByCategory(FAWN_PRODUCTS, activeCat),
    [activeCat],
  );

  const scrollCarousel = (delta: number) => {
    carTrackRef.current?.scrollBy({ left: delta, behavior: 'smooth' });
  };

  return (
    <div className="np-paper min-h-screen pb-28 text-on-cream">
      {/* Top Metadata Strip */}
      <div className="border-b border-roast bg-foam">
        <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-gutter-sm px-4 py-gutter-sm font-mono text-[11px] text-crema sm:px-gutter-lg">
          <span>Sài Gòn · Mùa Thu Năm 1968</span>
          <span>Ấn bản Di sản Fawn · Tiệm May Đo Thủ Công</span>
          <span>24 Nguyễn Văn Tráng · Q.1</span>
        </div>
      </div>

      {/* Masthead 3 Columns */}
      <header className="mx-auto max-w-[1280px] border-b-4 border-double border-roast px-4 py-gutter-lg sm:px-gutter-lg">
        <div className="grid grid-cols-1 items-center gap-gutter-md md:grid-cols-12">
          <div className="hidden border border-roast bg-foam p-gutter-sm text-center md:col-span-2 md:block">
            <p className="font-label text-label-md uppercase text-crema">Bản in số</p>
            <p className="font-mono text-mono-md tabular-price text-primary">N° 04 / 68</p>
          </div>

          <div className="flex flex-col items-center text-center md:col-span-8">
            <div className="mb-gutter-xs flex items-center justify-center gap-gutter-md">
              <img
                src="/images/fawn_logo_v7a_heritage_1968.jpg"
                alt="Logo Fawn 1968 V7A"
                className="h-12 w-12 rounded-xs border-2 border-roast object-cover"
              />
              <h1 className="vi-reveal-safe font-display text-display-lg-mobile tracking-tight text-roast sm:text-display-lg">
                FAWN
              </h1>
            </div>
            <p className="font-body text-body-lg italic text-crema">
              Nhật Báo Thời Trang Di Sản &amp; Tiệm May Đo Thủ Công
            </p>
          </div>

          <div className="hidden border border-roast bg-foam p-gutter-sm text-center md:col-span-2 md:block">
            <p className="font-label text-label-md uppercase text-crema">Mở cửa hằng ngày</p>
            <p className="font-mono text-mono-md tabular-price text-roast">08:30 – 21:00</p>
          </div>
        </div>
      </header>

      {/* Nav Strip */}
      <nav
        aria-label="Điều hướng báo in 1968"
        className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-gutter-md border-b border-roast px-4 py-gutter-sm sm:px-gutter-lg"
      >
        <div className="flex flex-wrap items-center gap-4 sm:gap-gutter-lg">
          <a href="#np-front" className="font-label text-label-lg uppercase text-roast hover:text-primary">
            Trang nhất
          </a>
          <a href="#np-carousel" className="font-label text-label-lg uppercase text-roast hover:text-primary">
            Lookbook ngang
          </a>
          <a href="#np-catalog" className="font-label text-label-lg uppercase text-roast hover:text-primary">
            Tem thư
          </a>
          <Link href="/catalog" className="font-label text-label-lg uppercase text-roast hover:text-primary">
            Danh mục &amp; Tìm kiếm
          </Link>
          <Link href="/story" className="font-label text-label-lg uppercase text-roast hover:text-primary">
            Giấc mơ 1968–2026
          </Link>
        </div>

        <button
          type="button"
          onClick={() => switchEra('modern')}
          className="rounded-xs bg-primary px-gutter-md py-gutter-xs font-label text-label-lg uppercase text-on-primary transition-colors hover:bg-primary-deep"
        >
          Lật sang 2026 Flagship →
        </button>
      </nav>

      {/* Classified Marquee Ticker */}
      <div className="np-ticker overflow-hidden border-b border-roast bg-roast py-gutter-xs text-on-roast">
        <div className="np-marquee-track font-mono text-[11px] uppercase tracking-wider">
          <span className="px-gutter-lg">
            ✦ FAWN SÀI GÒN 1968: RA MẮT BỘ SƯU TẬP THU ĐÔNG — CHẤT LIỆU LEN PHA 320GSM &amp; LANH BỈ 280GSM
          </span>
          <span className="px-gutter-lg">
            ✦ MIỄN PHÍ GIAO HÀNG TOÀN QUỐC CHO HÓA ĐƠN TỪ 3.000.000₫
          </span>
          <span className="px-gutter-lg">
            ✦ MAY ĐO RIÊNG THEO SỐ ĐO TẠI 24 NGUYỄN VĂN TRÁNG · QUẬN 1
          </span>
          <span className="px-gutter-lg">
            ✦ FAWN SÀI GÒN 1968: RA MẮT BỘ SƯU TẬP THU ĐÔNG — CHẤT LIỆU LEN PHA 320GSM &amp; LANH BỈ 280GSM
          </span>
          <span className="px-gutter-lg">
            ✦ MIỄN PHÍ GIAO HÀNG TOÀN QUỐC CHO HÓA ĐƠN TỪ 3.000.000₫
          </span>
        </div>
      </div>

      {/* Front Page 2 Columns — Static Sepia Editorial Hero (NO 3D Ring!) */}
      <main
        id="np-front"
        className="mx-auto grid max-w-[1280px] grid-cols-1 gap-gutter-xl border-b-2 border-roast px-4 py-gutter-xl sm:px-gutter-lg lg:grid-cols-12"
      >
        <article className="flex flex-col gap-gutter-md lg:col-span-8 lg:border-r lg:border-roast lg:pr-gutter-xl">
          <p className="font-label text-label-lg uppercase text-primary">
            PHÓNG SỰ ĐẶC BIỆT · MÙA THU 1968
          </p>
          <h2 className="vi-reveal-safe font-display text-display-lg-mobile text-roast sm:text-display-lg">
            Nét cắt Sài Gòn xưa trong dáng áo Fawn
          </h2>
          <p className="font-body text-title-md italic text-crema sm:text-headline-md">
            Từ những thước vải dạ cát đến đường kim mũi chỉ chậm rãi, câu chuyện về một tiệm may nhỏ
            mang biểu trưng chú nai mảnh mai đội bông hoa đỏ son.
          </p>

          {/* Static Sepia Hero Photo */}
          <figure className="np-hero-frame relative overflow-hidden border-2 border-roast bg-foam p-gutter-sm">
            <span className="np-stamp">MẪU ĐẶC BIỆT</span>
            <img
              src="/images/hero_1968_editorial.jpg"
              alt="Ảnh bìa báo in 1968 Fawn"
              className="newsprint aspect-[16/9] w-full object-cover"
            />
            <figcaption className="flex items-center justify-between pt-gutter-xs font-mono text-[11px] text-crema">
              <span>ẢNH TƯ LIỆU TIỆM MAY FAWN · SÀI GÒN</span>
              <span>PHIM 35MM</span>
            </figcaption>
          </figure>

          {/* 2-Column Drop-Cap Article */}
          <div className="np-dropcap columns-1 gap-gutter-lg font-body text-body-lg text-roast md:columns-2">
            <p className="mb-gutter-md">
              Sáng sớm trên đường Nguyễn Văn Tráng, nắng xiên qua khung cửa chớp gỗ rọi xuống xấp
              vải len pha vừa khui kiện. Người thợ cả tại Fawn vẫn giữ thói quen phấn may vạch tay
              trước khi đặt kéo, để từng vạt áo blazer giữ được độ rủ tự nhiên mà không cần độn vai
              cứng nhắc.
            </p>
            <p>
              Biểu trưng chữ F uốn thành đầu nai thanh mảnh đội bông hoa đỏ son được đóng dấu mực
              lên từng phiếu giao hàng giấy ngà — như lời hẹn giữa nét thanh lịch cổ điển năm 1968
              và nhịp sống tối giản của năm 2026.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-gutter-md pt-gutter-sm">
            <button
              type="button"
              onClick={() => switchEra('modern')}
              className="rounded-xs bg-primary px-gutter-lg py-gutter-md font-label text-label-lg uppercase text-on-primary transition-colors hover:bg-primary-deep"
            >
              Lật sang 2026 Flagship →
            </button>
            <a
              href="#np-catalog"
              className="rounded-xs border-2 border-roast bg-foam px-gutter-lg py-gutter-md font-label text-label-lg uppercase text-on-foam transition-colors hover:bg-cream"
            >
              Xem 6 mẫu tem thư
            </a>
          </div>
        </article>

        {/* Right Sidebar */}
        <aside className="flex flex-col gap-gutter-lg lg:col-span-4">
          <div className="border-2 border-roast bg-foam p-gutter-lg">
            <h3 className="mb-gutter-md border-b-2 border-roast pb-gutter-sm font-display text-headline-md text-roast">
              Thực đơn vải &amp; áo
            </h3>
            <ul className="flex flex-col gap-gutter-sm">
              {FAWN_PRODUCTS.map((product) => (
                <li key={product.id}>
                  <button
                    type="button"
                    onClick={() => openQuickView(product.id)}
                    className="flex w-full items-baseline justify-between gap-2 text-left transition-colors hover:text-primary"
                  >
                    <span className="font-body text-body-lg">{product.name}</span>
                    <span className="flex-1 border-b border-dotted border-crema" />
                    <span className="font-mono text-mono-md tabular-price">
                      {formatVnd(product.price)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>

          <blockquote className="border-b-4 border-t-4 border-double border-roast px-gutter-sm py-gutter-md text-center font-body text-body-lg italic text-roast">
            “Áo đẹp không cần phô trương; chỉ cần vừa vặn khi bạn bước chậm giữa phố chiều.”
          </blockquote>

          <button
            type="button"
            onClick={() => switchEra('modern')}
            className="w-full rounded-xs bg-primary py-gutter-md font-label text-label-lg uppercase text-on-primary transition-colors hover:bg-primary-deep"
          >
            Khám phá không gian 2026 Flagship →
          </button>
        </aside>
      </main>

      {/* Natural Horizontal Lookbook Carousel (snap-x snap-mandatory, NO vertical scroll-jacking) */}
      <section
        id="np-carousel"
        className="mx-auto max-w-[1280px] border-b-2 border-roast px-4 py-gutter-xl sm:px-gutter-lg"
      >
        <div className="mb-gutter-md flex items-center justify-between gap-4">
          <div>
            <p className="font-label text-label-lg uppercase text-primary">DẢI LOOKBOOK NGANG</p>
            <h2 className="vi-reveal-safe font-display text-headline-md text-roast">
              Cuộn ảnh phim 35mm
            </h2>
          </div>
          <div className="flex items-center gap-gutter-sm">
            <button
              type="button"
              onClick={() => scrollCarousel(-280)}
              aria-label="Cuộn trái"
              className="flex h-9 w-9 items-center justify-center border border-roast bg-foam text-roast hover:bg-roast hover:text-on-roast"
            >
              ←
            </button>
            <button
              type="button"
              onClick={() => scrollCarousel(280)}
              aria-label="Cuộn phải"
              className="flex h-9 w-9 items-center justify-center border border-roast bg-foam text-roast hover:bg-roast hover:text-on-roast"
            >
              →
            </button>
          </div>
        </div>

        <div
          ref={carTrackRef}
          onScroll={(e) => {
            const el = e.currentTarget;
            const max = el.scrollWidth - el.clientWidth;
            setCarProgress(max > 0 ? 0.25 + 0.75 * (el.scrollLeft / max) : 1);
          }}
          className="flex snap-x snap-mandatory gap-gutter-lg overflow-x-auto scroll-smooth pb-gutter-md"
        >
          {FAWN_PRODUCTS.map((product) => (
            <figure
              key={product.id}
              onClick={() => openQuickView(product.id)}
              className="group w-64 shrink-0 cursor-pointer snap-start border border-roast bg-foam p-gutter-sm"
            >
              <div className="mb-gutter-xs aspect-[3/4] overflow-hidden">
                <img
                  src={product.img}
                  alt={product.name}
                  className="newsprint h-full w-full object-cover"
                />
              </div>
              <figcaption className="flex items-baseline justify-between font-mono text-[11px] text-roast">
                <span className="truncate pr-2">
                  {product.num} · {product.name}
                </span>
                <span className="shrink-0 tabular-price text-primary">
                  {formatVnd(product.price)}
                </span>
              </figcaption>
            </figure>
          ))}
        </div>

        <div className="h-1 w-full overflow-hidden border border-roast bg-foam">
          <div
            className="h-full origin-left bg-primary transition-transform duration-150"
            style={{ transform: `scaleX(${carProgress.toFixed(3)})` }}
          />
        </div>
      </section>

      {/* Postage Stamp Catalog */}
      <section
        id="np-catalog"
        className="mx-auto max-w-[1280px] border-b-2 border-roast px-4 py-gutter-xl sm:px-gutter-lg"
      >
        <div className="mb-gutter-lg flex flex-wrap items-end justify-between gap-gutter-md">
          <div>
            <p className="font-label text-label-lg uppercase text-primary">TỦ MẪU TEM THƯ</p>
            <h2 className="vi-reveal-safe font-display text-headline-md text-roast">
              Chọn mẫu theo danh mục
            </h2>
          </div>

          <div
            role="tablist"
            aria-label="Lọc tủ mẫu tem thư"
            className="flex flex-wrap items-center gap-gutter-sm"
          >
            {CATEGORY_TABS.map((tab) => {
              const active = activeCat === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveCat(tab.id)}
                  className={`border border-roast px-gutter-md py-gutter-xs font-label text-label-lg uppercase transition-colors ${
                    active
                      ? 'bg-roast text-on-roast'
                      : 'bg-foam text-roast hover:bg-cream'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-gutter-xl sm:grid-cols-2 lg:grid-cols-3">
          {filteredProducts.map((product) => (
            <article key={product.id} className="postage">
              <div className="postage-inner flex flex-col gap-gutter-sm">
                <div
                  onClick={() => openQuickView(product.id)}
                  className="aspect-[3/4] cursor-pointer overflow-hidden bg-cream"
                >
                  <img
                    src={product.img}
                    alt={product.name}
                    className="menu-print h-full w-full object-cover"
                  />
                </div>
                <div className="flex items-baseline justify-between gap-gutter-xs border-b border-roast pb-gutter-xs">
                  <button
                    type="button"
                    onClick={() => openQuickView(product.id)}
                    className="text-left font-display text-title-md text-roast hover:text-primary"
                  >
                    {product.name}
                  </button>
                  <span className="shrink-0 font-mono text-mono-md tabular-price text-primary">
                    {formatVnd(product.price)}
                  </span>
                </div>
                <p className="font-body text-body-md text-crema">
                  {product.mat} · {product.sub}
                </p>
                <div className="flex items-center gap-gutter-xs pt-gutter-xs">
                  <button
                    type="button"
                    onClick={(e) =>
                      addToCart(product.id, 'M', e.currentTarget, {
                        slug: product.slug,
                        preferredColorSlug: product.preferredColorSlug,
                      })
                    }
                    className="flex-1 bg-primary py-gutter-sm font-label text-label-lg uppercase text-on-primary transition-colors hover:bg-primary-deep"
                  >
                    Chọn mua
                  </button>
                  <button
                    type="button"
                    onClick={() => openQuickView(product.id)}
                    className="border border-roast bg-foam px-gutter-md py-gutter-sm font-label text-label-lg uppercase text-roast hover:bg-cream"
                  >
                    Phiếu
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* Archive Index Table */}
      <section id="np-index" className="mx-auto max-w-[1280px] px-4 py-gutter-xl sm:px-gutter-lg">
        <div className="mb-gutter-lg">
          <p className="font-label text-label-lg uppercase text-primary">MỤC LỤC LƯU TRỮ</p>
          <h2 className="vi-reveal-safe font-display text-headline-md text-roast">
            Bảng kê thiết kế niên khóa 1968
          </h2>
        </div>

        <div className="overflow-x-auto border-2 border-roast bg-foam p-gutter-md">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b-2 border-roast">
                <th className="py-gutter-sm pr-gutter-md font-label text-label-lg uppercase text-crema">
                  Số
                </th>
                <th className="py-gutter-sm pr-gutter-md font-label text-label-lg uppercase text-crema">
                  Thiết kế
                </th>
                <th className="hidden py-gutter-sm pr-gutter-md font-label text-label-lg uppercase text-crema md:table-cell">
                  Chất liệu
                </th>
                <th className="py-gutter-sm text-right font-label text-label-lg uppercase text-crema">
                  Giá niêm yết
                </th>
              </tr>
            </thead>
            <tbody>
              {FAWN_PRODUCTS.map((product) => (
                <tr
                  key={product.id}
                  onClick={() => openQuickView(product.id)}
                  className="cursor-pointer border-b border-roast/30 transition-colors hover:bg-cream"
                >
                  <td className="py-gutter-md pr-gutter-md font-mono text-mono-md tabular-price text-primary">
                    {product.num}
                  </td>
                  <td className="py-gutter-md pr-gutter-md font-display text-title-md text-roast">
                    {product.name}
                  </td>
                  <td className="hidden py-gutter-md pr-gutter-md font-body text-body-md text-crema md:table-cell">
                    {product.mat}
                  </td>
                  <td className="py-gutter-md text-right font-mono text-mono-md tabular-price text-roast">
                    {formatVnd(product.price)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
