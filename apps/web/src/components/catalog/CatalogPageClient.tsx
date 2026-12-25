'use client';

import { motion } from 'motion/react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  addToWishlistApi,
  fetchAttributes,
  fetchBrands,
  fetchCatalogProducts,
  fetchCategories,
  fetchSearchSuggestions,
  removeFromWishlistApi,
  type AttributeFilterGroup,
  type BrandOption,
  type CatalogProductCard,
  type CatalogSearchResponse,
  type CategoryNode,
  type SearchSuggestResponse,
} from '@/lib/catalog-api';
import { formatVnd } from '@/lib/storefront-data';
import { useStorefront } from '@/components/storefront/StorefrontProvider';

type ViewMode = 'grid-4' | 'grid-2' | 'list';

const SORT_OPTIONS = [
  { value: 'newest', label: 'Mới nhất' },
  { value: 'relevance', label: 'Phù hợp nhất' },
  { value: 'best_selling', label: 'Bán chạy nhất' },
  { value: 'price_asc', label: 'Giá tăng dần' },
  { value: 'price_desc', label: 'Giá giảm dần' },
];

function flattenCategories(nodes: CategoryNode[], depth = 0): Array<{ node: CategoryNode; depth: number }> {
  const result: Array<{ node: CategoryNode; depth: number }> = [];
  for (const node of nodes) {
    result.push({ node, depth });
    if (node.children?.length) {
      result.push(...flattenCategories(node.children, depth + 1));
    }
  }
  return result;
}

export function CatalogPageClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { era, favs, toggleFav, switchEra, addToCart, recentlyAddedIds } = useStorefront();
  const isClassic = era === 'classic';

  // URL-synced filter state (FR-SRC-08)
  const [qInput, setQInput] = useState(searchParams.get('q') ?? '');
  const [activeQ, setActiveQ] = useState(searchParams.get('q') ?? '');
  const [category, setCategory] = useState(searchParams.get('category') ?? '');
  const [selectedColors, setSelectedColors] = useState<string[]>(() =>
    (searchParams.get('color') ?? '').split(',').filter(Boolean),
  );
  const [selectedSizes, setSelectedSizes] = useState<string[]>(() =>
    (searchParams.get('size') ?? '').split(',').filter(Boolean),
  );
  const [selectedBrands, setSelectedBrands] = useState<string[]>(() =>
    (searchParams.get('brand') ?? '').split(',').filter(Boolean),
  );
  const [selectedMaterials, setSelectedMaterials] = useState<string[]>(() =>
    (searchParams.get('material') ?? '').split(',').filter(Boolean),
  );
  const [minPrice, setMinPrice] = useState(searchParams.get('min_price') ?? '');
  const [maxPrice, setMaxPrice] = useState(searchParams.get('max_price') ?? '');
  const [inStockOnly, setInStockOnly] = useState(searchParams.get('in_stock_only') === 'true');
  const [sort, setSort] = useState(searchParams.get('sort') ?? (searchParams.get('q') ? 'relevance' : 'newest'));
  const [page, setPage] = useState(Math.max(1, Number(searchParams.get('page') ?? '1') || 1));

  // 3 FLIP View Modes + Cursor Preview
  const [viewMode, setViewMode] = useState<ViewMode>('grid-4');
  const [cursorPreview, setCursorPreview] = useState<{
    img: string;
    name: string;
    x: number;
    y: number;
  } | null>(null);

  // Live API Data
  const [catalog, setCatalog] = useState<CatalogSearchResponse | null>(null);
  const [categories, setCategories] = useState<CategoryNode[]>([]);
  const [attributes, setAttributes] = useState<AttributeFilterGroup[]>([]);
  const [brands, setBrands] = useState<BrandOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Autocomplete suggest (debounced 300ms)
  const [suggestions, setSuggestions] = useState<SearchSuggestResponse | null>(null);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const suggestRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([fetchCategories(), fetchAttributes(), fetchBrands()])
      .then(([cats, attrs, brs]) => {
        if (!active) return;
        setCategories(cats);
        setAttributes(attrs);
        setBrands(brs);
      })
      .catch(() => {
        // Non-fatal: filters degrade gracefully if metadata endpoint unavailable
      });
    return () => {
      active = false;
    };
  }, []);

  // Sync URL query params
  const syncUrl = useCallback(
    (next: {
      q: string;
      category: string;
      brands: string[];
      colors: string[];
      sizes: string[];
      materials: string[];
      minPrice: string;
      maxPrice: string;
      inStockOnly: boolean;
      sort: string;
      page: number;
    }) => {
      const qs = new URLSearchParams();
      if (next.q.trim()) qs.set('q', next.q.trim());
      if (next.category) qs.set('category', next.category);
      if (next.brands.length) qs.set('brand', next.brands.join(','));
      if (next.colors.length) qs.set('color', next.colors.join(','));
      if (next.sizes.length) qs.set('size', next.sizes.join(','));
      if (next.materials.length) qs.set('material', next.materials.join(','));
      if (next.minPrice) qs.set('min_price', next.minPrice);
      if (next.maxPrice) qs.set('max_price', next.maxPrice);
      if (next.inStockOnly) qs.set('in_stock_only', 'true');
      if (next.sort && next.sort !== 'newest') qs.set('sort', next.sort);
      if (next.page > 1) qs.set('page', String(next.page));
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      router.replace(`/catalog${suffix}`, { scroll: false });
    },
    [router],
  );

  useEffect(() => {
    let active = true;
    setLoading(true);
    setErrorMsg(null);

    syncUrl({
      q: activeQ,
      category,
      brands: selectedBrands,
      colors: selectedColors,
      sizes: selectedSizes,
      materials: selectedMaterials,
      minPrice,
      maxPrice,
      inStockOnly,
      sort,
      page,
    });

    fetchCatalogProducts({
      q: activeQ || undefined,
      category: category || undefined,
      brand: selectedBrands.length ? selectedBrands.join(',') : undefined,
      color: selectedColors.length ? selectedColors.join(',') : undefined,
      size: selectedSizes.length ? selectedSizes.join(',') : undefined,
      material: selectedMaterials.length ? selectedMaterials.join(',') : undefined,
      min_price: minPrice || undefined,
      max_price: maxPrice || undefined,
      in_stock_only: inStockOnly,
      sort,
      page,
      limit: 24,
    })
      .then((res) => {
        if (!active) return;
        setCatalog(res);
      })
      .catch(() => {
        if (!active) return;
        setErrorMsg('Không thể tải danh mục sản phẩm từ máy chủ API.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [activeQ, category, selectedBrands, selectedColors, selectedSizes, selectedMaterials, minPrice, maxPrice, inStockOnly, sort, page, syncUrl]);

  // Debounced autocomplete suggestions (300ms)
  useEffect(() => {
    const trimmed = qInput.trim();
    if (trimmed.length < 2) {
      setSuggestions(null);
      return;
    }
    const timer = setTimeout(() => {
      fetchSearchSuggestions(trimmed)
        .then((res) => setSuggestions(res))
        .catch(() => setSuggestions(null));
    }, 300);
    return () => clearTimeout(timer);
  }, [qInput]);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (suggestRef.current && !suggestRef.current.contains(e.target as Node)) {
        setSuggestOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, []);

  const flatCats = useMemo(() => flattenCategories(categories), [categories]);
  const colorGroup = useMemo(() => attributes.find((a) => a.code === 'color'), [attributes]);
  const sizeGroup = useMemo(() => attributes.find((a) => a.code === 'size'), [attributes]);

  const toggleMulti = (list: string[], value: string, setter: (next: string[]) => void) => {
    setPage(1);
    setter(list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);
  };

  const resetAllFilters = () => {
    setQInput('');
    setActiveQ('');
    setCategory('');
    setSelectedBrands([]);
    setSelectedColors([]);
    setSelectedSizes([]);
    setSelectedMaterials([]);
    setMinPrice('');
    setMaxPrice('');
    setInStockOnly(false);
    setSort('newest');
    setPage(1);
  };

  const handleWishlistToggle = (productId: string) => {
    const removing = favs.has(productId);
    toggleFav(productId);
    void (removing ? removeFromWishlistApi(productId) : addToWishlistApi(productId));
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setSuggestOpen(false);
    setPage(1);
    setActiveQ(qInput.trim());
    if (qInput.trim() && sort === 'newest') setSort('relevance');
  };

  const renderPrice = (p: CatalogProductCard) =>
    p.min_price === p.max_price
      ? formatVnd(p.min_price)
      : `${formatVnd(p.min_price)} – ${formatVnd(p.max_price)}`;

  return (
    <div
      className={`min-h-screen pb-28 ${
        isClassic ? 'np-paper text-on-cream' : 'bg-bg text-ink'
      }`}
    >
      {/* Top Dual-Era Header */}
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
                    ? 'font-display text-headline-md tracking-tight text-roast'
                    : 'font-headline text-title-md uppercase tracking-[0.18em] text-ink'
                }
              >
                FAWN
              </span>
            </Link>
            <span className="font-mono text-[11px] uppercase text-subtle">
              / Danh mục &amp; Tìm kiếm
            </span>
          </div>

          <div className="flex items-center gap-4">
            <Link
              href="/"
              className="font-label text-label-md uppercase hover:text-primary"
            >
              Trang chủ
            </Link>
            <Link
              href="/story"
              className="font-label text-label-md uppercase hover:text-primary"
            >
              Giấc mơ 1968–2026
            </Link>
            <button
              type="button"
              onClick={() => switchEra(isClassic ? 'modern' : 'classic')}
              className={`px-3 py-1.5 font-label text-[11px] uppercase tracking-wider transition-colors ${
                isClassic
                  ? 'rounded-xs bg-primary text-on-primary hover:bg-primary-deep'
                  : 'border border-ink bg-ink text-on-ink hover:bg-muted'
              }`}
            >
              {isClassic ? 'Sang 2026 Flagship' : 'Về 1968 Báo In'}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1280px] px-4 py-gutter-lg sm:px-gutter-lg">
        {/* Title & Search Bar */}
        <section
          className={`mb-gutter-lg border-b pb-gutter-lg ${
            isClassic ? 'border-roast/30' : 'border-media-bg'
          }`}
        >
          <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
            <div>
              <p className="font-mono text-[11px] uppercase tracking-widest text-subtle">
                {isClassic ? 'MỤC LỤC ẤN PHẨM · MÀU VẢI THẬT 100%' : 'CATALOG · TRUE FABRIC COLOR 100%'}
              </p>
              <h1
                className={`vi-reveal-safe mt-1 ${
                  isClassic
                    ? 'font-display text-display-lg-mobile text-roast sm:text-headline-md'
                    : 'font-headline text-headline-lg-mobile text-ink sm:text-headline-lg'
                }`}
              >
                Bộ Sưu Tập &amp; Tìm Kiếm
              </h1>
            </div>

            {/* Search input + autocomplete */}
            <div ref={suggestRef} className="relative w-full md:w-[420px]">
              <form onSubmit={handleSearchSubmit} className="flex">
                <input
                  type="search"
                  value={qInput}
                  onFocus={() => setSuggestOpen(true)}
                  onChange={(e) => {
                    setQInput(e.target.value);
                    setSuggestOpen(true);
                  }}
                  placeholder="Tìm áo blazer, chân váy, mã SKU (hỗ trợ không dấu)..."
                  aria-label="Tìm kiếm sản phẩm"
                  className={`w-full border px-3 py-2.5 text-body-md outline-none ${
                    isClassic
                      ? 'rounded-xs border-roast bg-foam text-roast placeholder:text-crema'
                      : 'border-ink bg-bg text-ink placeholder:text-subtle'
                  }`}
                />
                <button
                  type="submit"
                  className={`shrink-0 px-4 font-label text-label-md uppercase ${
                    isClassic
                      ? 'bg-primary text-on-primary hover:bg-primary-deep'
                      : 'bg-ink text-on-ink hover:bg-muted'
                  }`}
                >
                  Tìm
                </button>
              </form>

              {suggestOpen &&
                suggestions &&
                (suggestions.products.length > 0 || suggestions.categories.length > 0) && (
                  <div
                    className={`absolute left-0 right-0 top-full z-40 mt-1 border p-3 ${
                      isClassic ? 'border-roast bg-foam' : 'border-ink bg-bg'
                    }`}
                  >
                    {suggestions.categories.length > 0 && (
                      <div className="mb-2 border-b border-line pb-2">
                        <p className="mb-1 font-mono text-[10px] uppercase text-subtle">
                          Danh mục khớp
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {suggestions.categories.map((c) => (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => {
                                setCategory(c.slug);
                                setPage(1);
                                setSuggestOpen(false);
                              }}
                              className="border border-line px-2 py-0.5 font-label text-[11px] uppercase hover:border-ink"
                            >
                              {c.name}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                    {suggestions.products.length > 0 && (
                      <div className="flex flex-col gap-2">
                        <p className="font-mono text-[10px] uppercase text-subtle">
                          Sản phẩm gợi ý
                        </p>
                        {suggestions.products.map((p) => (
                          <Link
                            key={p.id}
                            href={`/products/${p.slug}`}
                            onClick={() => setSuggestOpen(false)}
                            className="flex items-center gap-2.5 py-1 hover:opacity-80"
                          >
                            {p.primary_image_url && (
                              <img
                                src={p.primary_image_url}
                                alt={p.name}
                                className="h-10 w-8 shrink-0 bg-media-bg object-cover"
                              />
                            )}
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-body-md font-medium">{p.name}</p>
                              <p className="font-mono text-[11px] tabular-price text-subtle">
                                {p.style_code} · {renderPrice(p)}
                              </p>
                            </div>
                          </Link>
                        ))}
                      </div>
                    )}
                  </div>
                )}
            </div>
          </div>
        </section>

        <div className="grid grid-cols-1 items-start gap-gutter-lg lg:grid-cols-12">
          {/* Sidebar Filters */}
          <aside
            className={`min-w-0 border p-gutter-md lg:col-span-3 ${
              isClassic ? 'border-roast bg-foam' : 'border-media-bg bg-surface'
            }`}
          >
            <div className="mb-4 flex items-center justify-between border-b border-line pb-2">
              <h2 className="font-label text-label-lg uppercase">Bộ lọc</h2>
              <button
                type="button"
                onClick={resetAllFilters}
                className="font-mono text-[11px] underline hover:text-primary"
              >
                Xóa tất cả
              </button>
            </div>

            {/* Categories */}
            <div className="mb-5">
              <p className="mb-2 font-label text-label-md uppercase text-subtle">Danh mục</p>
              <div className="flex flex-col gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setCategory('');
                    setPage(1);
                  }}
                  className={`text-left text-body-md py-1 ${
                    category === '' ? 'font-semibold text-primary' : 'hover:underline'
                  }`}
                >
                  Tất cả danh mục
                </button>
                {flatCats.map(({ node, depth }) => (
                  <button
                    key={node.id}
                    type="button"
                    onClick={() => {
                      setCategory(node.slug);
                      setPage(1);
                    }}
                    style={{ paddingLeft: `${depth * 14}px` }}
                    className={`text-left text-body-md py-1 ${
                      category === node.slug ? 'font-semibold text-primary' : 'hover:underline'
                    }`}
                  >
                    {depth > 0 ? '└ ' : ''}
                    {node.name}
                  </button>
                ))}
              </div>
            </div>

            {/* Color Swatches (True HEX) */}
            {colorGroup && colorGroup.values.length > 0 && (
              <div className="mb-5">
                <p className="mb-2 font-label text-label-md uppercase text-subtle">
                  Màu sắc (màu thật)
                </p>
                <div className="flex flex-wrap gap-2">
                  {colorGroup.values.map((c) => {
                    const active = selectedColors.includes(c.slug);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => toggleMulti(selectedColors, c.slug, setSelectedColors)}
                        aria-pressed={active}
                        className={`flex items-center gap-1.5 border px-2 py-1 text-[12px] ${
                          active
                            ? isClassic
                              ? 'border-primary bg-primary text-on-primary'
                              : 'border-ink bg-ink text-on-ink'
                            : 'border-line bg-bg text-ink'
                        }`}
                      >
                        <span
                          className="inline-block h-3 w-3 border border-ink/40"
                          style={{ backgroundColor: c.hex_color ?? '#cccccc' }}
                        />
                        <span>{c.value}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Size Pills */}
            {sizeGroup && sizeGroup.values.length > 0 && (
              <div className="mb-5">
                <p className="mb-2 font-label text-label-md uppercase text-subtle">Kích thước</p>
                <div className="flex flex-wrap gap-1.5">
                  {sizeGroup.values.map((s) => {
                    const active = selectedSizes.includes(s.slug);
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => toggleMulti(selectedSizes, s.slug, setSelectedSizes)}
                        aria-pressed={active}
                        className={`min-w-[40px] border px-2.5 py-1 font-mono text-[12px] ${
                          active
                            ? isClassic
                              ? 'border-primary bg-primary text-on-primary'
                              : 'border-ink bg-ink text-on-ink'
                            : 'border-line bg-bg text-ink'
                        }`}
                      >
                        {s.value}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Brand Filter (FR-SRC-04) */}
            {brands.length > 0 && (
              <div className="mb-5">
                <p className="mb-2 font-label text-label-md uppercase text-subtle">Thương hiệu</p>
                <div className="flex flex-col gap-1.5">
                  {brands.map((b) => {
                    const active = selectedBrands.includes(b.slug);
                    return (
                      <label key={b.id} className="flex cursor-pointer items-center gap-2 text-body-md">
                        <input
                          type="checkbox"
                          checked={active}
                          onChange={() => toggleMulti(selectedBrands, b.slug, setSelectedBrands)}
                        />
                        <span>{b.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Material Filter (FR-SRC-04) */}
            {catalog?.facets.materials && catalog.facets.materials.length > 0 && (
              <div className="mb-5">
                <p className="mb-2 font-label text-label-md uppercase text-subtle">Chất liệu</p>
                <div className="flex flex-wrap gap-1.5">
                  {catalog.facets.materials.map((m) => {
                    const active = selectedMaterials.includes(m.value);
                    return (
                      <button
                        key={m.value}
                        type="button"
                        onClick={() => toggleMulti(selectedMaterials, m.value, setSelectedMaterials)}
                        aria-pressed={active}
                        className={`border px-2 py-1 text-[11px] ${
                          active
                            ? isClassic
                              ? 'border-primary bg-primary text-on-primary'
                              : 'border-ink bg-ink text-on-ink'
                            : 'border-line bg-bg text-ink'
                        }`}
                      >
                        {m.value} ({m.count})
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Price Range */}
            <div className="mb-5">
              <p className="mb-2 font-label text-label-md uppercase text-subtle">Khoảng giá (₫)</p>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  min={0}
                  step={50000}
                  value={minPrice}
                  onChange={(e) => {
                    setMinPrice(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Từ"
                  aria-label="Giá tối thiểu"
                  className="border border-line bg-bg px-2 py-1.5 font-mono text-[12px] text-ink"
                />
                <input
                  type="number"
                  min={0}
                  step={50000}
                  value={maxPrice}
                  onChange={(e) => {
                    setMaxPrice(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Đến"
                  aria-label="Giá tối đa"
                  className="border border-line bg-bg px-2 py-1.5 font-mono text-[12px] text-ink"
                />
              </div>
            </div>

            <label className="flex cursor-pointer items-center gap-2 text-body-md">
              <input
                type="checkbox"
                checked={inStockOnly}
                onChange={(e) => {
                  setInStockOnly(e.target.checked);
                  setPage(1);
                }}
              />
              <span>Chỉ hiện sản phẩm còn hàng</span>
            </label>
          </aside>

          {/* Main Catalog Grid/List */}
          <section className="min-w-0 lg:col-span-9">
            {/* Toolbar: Count, Sort, and 3 FLIP View Modes */}
            <div
              className={`mb-gutter-md flex flex-wrap items-center justify-between gap-3 border-b pb-3 ${
                isClassic ? 'border-roast/30' : 'border-media-bg'
              }`}
            >
              <p className="font-mono text-[12px] tabular-price text-subtle">
                {loading
                  ? 'Đang tải...'
                  : `${catalog?.meta.total_items ?? 0} thiết kế`}
                {activeQ ? ` cho "${activeQ}"` : ''}
              </p>

              <div className="flex flex-wrap items-center gap-3">
                <select
                  aria-label="Sắp xếp sản phẩm"
                  value={sort}
                  onChange={(e) => {
                    setSort(e.target.value);
                    setPage(1);
                  }}
                  className={`border px-2.5 py-1.5 font-label text-[12px] uppercase ${
                    isClassic ? 'border-roast bg-foam text-roast' : 'border-ink bg-bg text-ink'
                  }`}
                >
                  {SORT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>

                {/* 3 FLIP Modes: 4-col / 2-col / List + Cursor Preview */}
                <div
                  role="group"
                  aria-label="Chế độ hiển thị FLIP"
                  className={`flex border ${isClassic ? 'border-roast' : 'border-ink'}`}
                >
                  {(
                    [
                      { id: 'grid-4', label: '4 Cột' },
                      { id: 'grid-2', label: '2 Cột' },
                      { id: 'list', label: 'Bảng giá' },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        setViewMode(m.id);
                        setCursorPreview(null);
                      }}
                      aria-pressed={viewMode === m.id}
                      className={`px-2.5 py-1.5 font-label text-[11px] uppercase transition-colors ${
                        viewMode === m.id
                          ? isClassic
                            ? 'bg-primary text-on-primary'
                            : 'bg-ink text-on-ink'
                          : 'bg-transparent hover:opacity-75'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {errorMsg && (
              <div className="mb-4 border border-primary bg-foam p-4 text-body-md text-primary">
                {errorMsg}
              </div>
            )}

            {!loading && catalog && catalog.items.length === 0 && (
              <div className="border border-line p-10 text-center">
                <p className="font-body text-body-lg">
                  Không tìm thấy sản phẩm phù hợp với bộ lọc hiện tại.
                </p>
                <button
                  type="button"
                  onClick={resetAllFilters}
                  className={`mt-4 px-5 py-2 font-label text-label-md uppercase ${
                    isClassic ? 'bg-primary text-on-primary' : 'bg-ink text-on-ink'
                  }`}
                >
                  Xóa bộ lọc
                </button>
              </div>
            )}

            {/* FLIP Animated Product Collection (100% True Fabric Color) */}
            {catalog && catalog.items.length > 0 && (
              <motion.div
                layout
                transition={{ duration: 0.36, ease: [0.22, 1, 0.36, 1] }}
                className={
                  viewMode === 'list'
                    ? 'flex flex-col divide-y divide-line border-y border-line'
                    : viewMode === 'grid-2'
                      ? 'grid grid-cols-1 gap-gutter-lg sm:grid-cols-2'
                      : 'grid grid-cols-2 gap-gutter-md md:grid-cols-3 xl:grid-cols-4'
                }
              >
                {catalog.items.map((item) => {
                  const isFav = favs.has(item.id);
                  if (viewMode === 'list') {
                    return (
                      <motion.div
                        layout
                        key={item.id}
                        onMouseMove={(e) => {
                          if (!item.primary_image_url) return;
                          setCursorPreview({
                            img: item.primary_image_url,
                            name: item.name,
                            x: e.clientX + 22,
                            y: e.clientY - 90,
                          });
                        }}
                        onMouseLeave={() => setCursorPreview(null)}
                        className="flex items-center justify-between gap-4 py-3.5 transition-colors hover:bg-surface/70"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <span className="hidden font-mono text-[11px] text-subtle sm:inline">
                            {item.style_code}
                          </span>
                          <Link
                            href={`/products/${item.slug}`}
                            className="truncate font-title text-body-lg font-medium hover:text-primary"
                          >
                            {item.name}
                          </Link>
                          <span className="hidden text-[12px] text-subtle md:inline">
                            {item.material ?? item.category.name}
                          </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-4">
                          <div className="hidden items-center gap-1 sm:flex">
                            {item.available_colors.map((c) => (
                              <span
                                key={c.slug}
                                title={c.name}
                                className="h-3 w-3 border border-ink/40"
                                style={{ backgroundColor: c.hex ?? '#cccccc' }}
                              />
                            ))}
                          </div>
                          <span className="font-mono text-mono-md tabular-price">
                            {renderPrice(item)}
                          </span>
                          <button
                            type="button"
                            disabled={!item.in_stock}
                            onClick={(e) =>
                              addToCart(item.id, 'M', e.currentTarget, {
                                name: item.name,
                                price: item.min_price,
                                img: item.primary_image_url ?? '/images/look_blazer_sand.jpg',
                                slug: item.slug,
                              })
                            }
                            className={`px-3 py-1 font-label text-[11px] uppercase disabled:cursor-not-allowed disabled:opacity-40 ${
                              isClassic
                                ? 'bg-primary text-on-primary'
                                : 'bg-ink text-on-ink hover:bg-muted'
                            }`}
                          >
                            {recentlyAddedIds[item.id] ? 'ĐÃ THÊM ✓' : '+ Giỏ'}
                          </button>
                          <Link
                            href={`/products/${item.slug}`}
                            className={`px-3 py-1 font-label text-[11px] uppercase ${
                              isClassic
                                ? 'border border-roast text-roast hover:bg-cream'
                                : 'border border-ink hover:bg-ink hover:text-on-ink'
                            }`}
                          >
                            Xem
                          </Link>
                        </div>
                      </motion.div>
                    );
                  }

                  return (
                    <motion.article
                      layout
                      key={item.id}
                      className={`group flex min-w-0 flex-col border ${
                        isClassic ? 'border-roast bg-foam' : 'border-media-bg bg-bg'
                      }`}
                    >
                      <div className="relative aspect-[3/4] w-full overflow-hidden bg-media-bg">
                        <Link href={`/products/${item.slug}`} className="block h-full w-full">
                          {item.primary_image_url && (
                            <img
                              src={item.primary_image_url}
                              alt={item.name}
                              className="h-full w-full object-cover transition-transform duration-editorial ease-editorial group-hover:scale-[1.03]"
                            />
                          )}
                        </Link>
                        {item.discount_percent > 0 && (
                          <span className="absolute left-2 top-2 bg-primary px-2 py-0.5 font-mono text-[11px] font-semibold text-on-primary">
                            -{item.discount_percent}%
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => handleWishlistToggle(item.id)}
                          aria-label={isFav ? 'Bỏ yêu thích' : 'Lưu yêu thích'}
                          className={`absolute right-2 top-2 flex h-8 w-8 items-center justify-center border ${
                            isFav
                              ? 'border-primary bg-primary text-on-primary'
                              : 'border-ink/30 bg-bg/90 text-ink hover:border-ink'
                          }`}
                        >
                          {isFav ? '♥' : '♡'}
                        </button>
                        <button
                          type="button"
                          disabled={!item.in_stock}
                          onClick={(e) =>
                            addToCart(item.id, 'M', e.currentTarget, {
                              name: item.name,
                              price: item.min_price,
                              img: item.primary_image_url ?? '/images/look_blazer_sand.jpg',
                              slug: item.slug,
                            })
                          }
                          className={`absolute bottom-0 left-0 right-0 py-2 font-label text-[11px] uppercase transition-transform duration-300 disabled:cursor-not-allowed disabled:opacity-45 sm:translate-y-full sm:group-hover:translate-y-0 ${
                            recentlyAddedIds[item.id]
                              ? 'translate-y-0 bg-primary text-on-primary'
                              : isClassic
                                ? 'bg-primary text-on-primary hover:bg-primary-deep'
                                : 'bg-ink text-on-ink hover:bg-muted'
                          }`}
                        >
                          {recentlyAddedIds[item.id]
                            ? 'ĐÃ THÊM ✓'
                            : item.in_stock
                              ? 'Thêm vào giỏ'
                              : 'Hết hàng'}
                        </button>
                      </div>

                      <div className="flex flex-1 flex-col justify-between gap-2 p-3">
                        <div>
                          <p className="font-mono text-[10px] uppercase text-subtle">
                            {item.style_code} · {item.category.name}
                          </p>
                          <Link
                            href={`/products/${item.slug}`}
                            className="mt-0.5 block font-title text-body-md font-medium hover:text-primary"
                          >
                            {item.name}
                          </Link>
                          {item.material && (
                            <p className="mt-0.5 text-[12px] text-subtle">{item.material}</p>
                          )}
                        </div>

                        <div className="flex items-end justify-between gap-2 pt-2">
                          <div>
                            <p className="font-mono text-mono-md font-semibold tabular-price">
                              {renderPrice(item)}
                            </p>
                            {item.compare_at_price && item.compare_at_price > item.min_price && (
                              <p className="font-mono text-[11px] text-subtle line-through tabular-price">
                                {formatVnd(item.compare_at_price)}
                              </p>
                            )}
                          </div>
                          <div className="flex items-center gap-1">
                            {item.available_colors.map((c) => (
                              <span
                                key={c.slug}
                                title={c.name}
                                className="h-3.5 w-3.5 border border-ink/40"
                                style={{ backgroundColor: c.hex ?? '#cccccc' }}
                              />
                            ))}
                          </div>
                        </div>
                      </div>
                    </motion.article>
                  );
                })}
              </motion.div>
            )}

            {/* Pagination */}
            {catalog && catalog.meta.total_pages > 1 && (
              <div className="mt-gutter-lg flex items-center justify-center gap-2">
                <button
                  type="button"
                  disabled={!catalog.meta.has_prev}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="border border-ink px-3 py-1.5 font-label text-[12px] uppercase disabled:opacity-35"
                >
                  ← Trang trước
                </button>
                <span className="px-3 font-mono text-[12px] tabular-price">
                  Trang {catalog.meta.page} / {catalog.meta.total_pages}
                </span>
                <button
                  type="button"
                  disabled={!catalog.meta.has_next}
                  onClick={() => setPage((p) => p + 1)}
                  className="border border-ink px-3 py-1.5 font-label text-[12px] uppercase disabled:opacity-35"
                >
                  Trang sau →
                </button>
              </div>
            )}
          </section>
        </div>
      </main>

      {/* Cursor Preview in List Mode (100% True Fabric Color) */}
      {viewMode === 'list' && cursorPreview && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed z-50 hidden w-40 border border-ink bg-bg p-1 md:block"
          style={{ left: cursorPreview.x, top: cursorPreview.y }}
        >
          <img
            src={cursorPreview.img}
            alt={cursorPreview.name}
            className="aspect-[3/4] w-full object-cover"
          />
          <p className="mt-1 truncate font-mono text-[10px] text-ink">{cursorPreview.name}</p>
        </div>
      )}
    </div>
  );
}
