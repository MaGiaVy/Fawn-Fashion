'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import {
  fetchProductReviews,
  type ProductReviewsResponse,
  type ReviewData,
} from '@/lib/reviews-api';

function renderStars(rating: number): string {
  const clamped = Math.max(0, Math.min(5, Math.round(rating)));
  return '★'.repeat(clamped) + '☆'.repeat(5 - clamped);
}

function formatDateVi(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(d);
}

export function ProductReviewsSection({
  slug,
  isClassic,
}: {
  slug: string;
  isClassic: boolean;
}) {
  const [data, setData] = useState<ProductReviewsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [ratingFilter, setRatingFilter] = useState<number | undefined>(undefined);
  const [hasImagesOnly, setHasImagesOnly] = useState(false);
  const [sort, setSort] = useState<'newest' | 'rating_desc' | 'rating_asc'>('newest');
  const [page, setPage] = useState(1);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchProductReviews(slug, {
        page,
        limit: 10,
        rating: ratingFilter,
        has_images: hasImagesOnly,
        sort,
      });
      setData(res);
    } finally {
      setLoading(false);
    }
  }, [slug, page, ratingFilter, hasImagesOnly, sort]);

  useEffect(() => {
    void load();
  }, [load]);

  const summary = data?.summary ?? {
    avg_rating: 0,
    review_count: 0,
    distribution: { '5': 0, '4': 0, '3': 0, '2': 0, '1': 0 },
  };
  const items: ReviewData[] = data?.items ?? [];

  const activeChipClass = isClassic
    ? 'border-roast bg-primary text-on-primary'
    : 'border-ink bg-ink text-on-ink';
  const idleChipClass = isClassic
    ? 'border-roast/40 bg-foam text-roast hover:border-roast'
    : 'border-ink/20 bg-bg text-ink hover:border-ink';

  return (
    <section
      aria-label="Đánh giá khách hàng"
      className={`mt-12 border-t pt-10 ${
        isClassic ? 'border-roast' : 'border-ink/15'
      }`}
    >
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p
            className={`font-mono text-[11px] uppercase tracking-widest ${
              isClassic ? 'text-primary' : 'text-subtle'
            }`}
          >
            {isClassic
              ? 'MỤC BÌNH PHẨM · KHÁCH ĐÃ MUA HÀNG'
              : 'VERIFIED BUYER REVIEWS'}
          </p>
          <h2
            className={`mt-1 ${
              isClassic
                ? 'font-display text-headline-md text-roast'
                : 'font-headline text-headline-md text-ink'
            }`}
          >
            Đánh giá từ khách hàng đã mua ({summary.review_count})
          </h2>
        </div>

        <Link
          href={isClassic ? '/orders?era=1968' : '/orders'}
          className={`px-4 py-2 font-label text-label-md uppercase transition-colors ${
            isClassic
              ? 'border border-roast bg-foam text-roast hover:bg-roast hover:text-on-roast'
              : 'border border-ink bg-bg text-ink hover:bg-ink hover:text-on-ink'
          }`}
        >
          Viết đánh giá từ đơn đã giao
        </Link>
      </div>

      {/* Summary Strip + Star Distribution */}
      <div
        className={`mt-6 grid grid-cols-1 gap-6 border p-5 md:grid-cols-[220px_1fr] ${
          isClassic
            ? 'border-roast bg-foam text-roast'
            : 'border-ink/15 bg-surface text-ink'
        }`}
      >
        <div className="flex flex-col justify-center border-b border-line pb-4 md:border-b-0 md:border-r md:pb-0 md:pr-6">
          <p className="tabular-price font-mono text-4xl font-semibold leading-none">
            {summary.avg_rating.toFixed(2)}
            <span className="text-base font-normal text-subtle"> / 5</span>
          </p>
          <p
            className={`mt-2 text-lg tracking-wider ${
              isClassic ? 'text-primary' : 'text-ink'
            }`}
            aria-label={`${summary.avg_rating.toFixed(1)} trên 5 sao`}
          >
            {renderStars(summary.avg_rating)}
          </p>
          <p className="mt-1 font-mono text-[11px] uppercase text-subtle">
            {summary.review_count} đánh giá xác thực
          </p>
        </div>

        <div className="space-y-2">
          {[5, 4, 3, 2, 1].map((star) => {
            const count = summary.distribution[String(star)] ?? 0;
            const pct =
              summary.review_count > 0
                ? Math.round((count / summary.review_count) * 100)
                : 0;
            return (
              <div key={star} className="flex items-center gap-3 font-mono text-xs">
                <span className="w-12 shrink-0">{star} sao</span>
                <div
                  className={`h-2 flex-1 ${
                    isClassic ? 'bg-cream' : 'bg-ink/10'
                  }`}
                >
                  <div
                    className={`h-full ${isClassic ? 'bg-primary' : 'bg-ink'}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <span className="tabular-price w-10 text-right text-subtle">
                  {count}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Filters & Sort */}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setRatingFilter(undefined);
              setPage(1);
            }}
            className={`border px-3 py-1 font-label text-[11px] uppercase ${
              ratingFilter === undefined ? activeChipClass : idleChipClass
            }`}
          >
            Tất cả
          </button>
          {[5, 4, 3, 2, 1].map((star) => (
            <button
              key={star}
              type="button"
              onClick={() => {
                setRatingFilter(star);
                setPage(1);
              }}
              className={`border px-3 py-1 font-label text-[11px] uppercase ${
                ratingFilter === star ? activeChipClass : idleChipClass
              }`}
            >
              {star} ★
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              setHasImagesOnly((v) => !v);
              setPage(1);
            }}
            className={`border px-3 py-1 font-label text-[11px] uppercase ${
              hasImagesOnly ? activeChipClass : idleChipClass
            }`}
          >
            Có hình ảnh
          </button>
        </div>

        <label className="flex items-center gap-2 font-mono text-[11px] uppercase text-subtle">
          <span>Sắp xếp:</span>
          <select
            value={sort}
            onChange={(e) => {
              setSort(e.target.value as 'newest' | 'rating_desc' | 'rating_asc');
              setPage(1);
            }}
            className={`border px-2.5 py-1 font-mono text-xs ${
              isClassic
                ? 'border-roast bg-foam text-roast'
                : 'border-ink/20 bg-bg text-ink'
            }`}
          >
            <option value="newest">Mới nhất</option>
            <option value="rating_desc">Sao cao → thấp</option>
            <option value="rating_asc">Sao thấp → cao</option>
          </select>
        </label>
      </div>

      {/* Review List */}
      <div className="mt-6 space-y-4">
        {loading && (
          <p className="font-mono text-xs text-subtle">Đang tải đánh giá...</p>
        )}

        {!loading && items.length === 0 && (
          <div
            className={`border p-6 text-center font-body text-sm ${
              isClassic
                ? 'border-roast/40 bg-foam text-crema'
                : 'border-ink/15 bg-surface text-muted'
            }`}
          >
            Chưa có đánh giá nào khớp bộ lọc hiện tại.
          </div>
        )}

        {!loading &&
          items.map((rev) => (
            <article
              key={rev.id}
              className={`border p-5 ${
                isClassic
                  ? 'border-roast/50 bg-foam text-roast'
                  : 'border-ink/15 bg-bg text-ink'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="font-title text-sm font-semibold">
                    {rev.reviewer_name}
                  </span>
                  <span
                    className={`border px-2 py-0.5 font-mono text-[10px] uppercase ${
                      isClassic
                        ? 'border-primary text-primary'
                        : 'border-ink text-ink'
                    }`}
                  >
                    Đã mua hàng
                  </span>
                  {rev.edited_at && (
                    <span className="font-mono text-[10px] uppercase text-subtle">
                      · Đã chỉnh sửa
                    </span>
                  )}
                </div>
                <span className="font-mono text-[11px] text-subtle">
                  {formatDateVi(rev.created_at)}
                </span>
              </div>

              <div className="mt-2 flex flex-wrap items-center gap-3">
                <span
                  className={`text-sm tracking-wider ${
                    isClassic ? 'text-primary' : 'text-ink'
                  }`}
                >
                  {renderStars(rev.rating)}
                </span>
                <span className="font-mono text-[11px] text-subtle">
                  Phân loại: {rev.variant_snapshot}
                </span>
              </div>

              {rev.comment && (
                <p className="mt-3 whitespace-pre-line font-body text-body-md leading-relaxed">
                  {rev.comment}
                </p>
              )}

              {/* 100% True Fabric Color Review Photos */}
              {rev.images.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {rev.images.map((img) => (
                    <button
                      key={img.id}
                      type="button"
                      onClick={() => setLightboxUrl(img.image_url)}
                      className="h-20 w-20 overflow-hidden border border-ink/20 bg-media-bg"
                    >
                      <img
                        src={img.image_url}
                        alt="Ảnh đánh giá thực tế"
                        className="h-full w-full object-cover"
                      />
                    </button>
                  ))}
                </div>
              )}

              {rev.shop_reply && (
                <div
                  className={`mt-4 border-l-2 pl-4 ${
                    isClassic
                      ? 'border-primary bg-cream/60 py-2 pr-3'
                      : 'border-ink bg-surface py-2 pr-3'
                  }`}
                >
                  <p className="font-label text-[11px] uppercase text-subtle">
                    Phản hồi từ Fawn
                  </p>
                  <p className="mt-1 font-body text-sm">{rev.shop_reply}</p>
                </div>
              )}
            </article>
          ))}
      </div>

      {/* Pagination */}
      {data && data.meta.total_pages > 1 && (
        <div className="mt-6 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={!data.meta.has_prev}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="border border-ink/25 px-3 py-1 font-mono text-xs disabled:opacity-40"
          >
            ← Trước
          </button>
          <span className="font-mono text-xs text-subtle">
            Trang {data.meta.page} / {data.meta.total_pages}
          </span>
          <button
            type="button"
            disabled={!data.meta.has_next}
            onClick={() => setPage((p) => p + 1)}
            className="border border-ink/25 px-3 py-1 font-mono text-xs disabled:opacity-40"
          >
            Sau →
          </button>
        </div>
      )}

      {/* Opaque Lightbox Modal */}
      {lightboxUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Xem ảnh đánh giá"
          className="fixed inset-0 z-[90] flex items-center justify-center bg-ink/75 p-4"
          onClick={() => setLightboxUrl(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`max-w-2xl border p-3 ${
              isClassic ? 'border-roast bg-foam' : 'border-ink bg-bg'
            }`}
          >
            <div className="mb-2 flex justify-end">
              <button
                type="button"
                onClick={() => setLightboxUrl(null)}
                className="border border-ink px-2 py-0.5 font-mono text-xs"
              >
                Đóng
              </button>
            </div>
            <img
              src={lightboxUrl}
              alt="Ảnh đánh giá phóng to"
              className="max-h-[75vh] w-auto object-contain"
            />
          </div>
        </div>
      )}
    </section>
  );
}
