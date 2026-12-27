'use client';

import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import type { OrderData, OrderItemData } from '@/lib/orders-api';
import {
  createReviewRequest,
  fetchMyReviews,
  updateReviewRequest,
  uploadReviewImageFile,
  type ReviewData,
  type ReviewMediaUploadPayload,
} from '@/lib/reviews-api';

const REVIEW_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

export function OrderReviewsPanel({
  order,
  isClassic,
}: {
  order: OrderData;
  isClassic: boolean;
}) {
  const isDelivered =
    order.order_status === 'DELIVERED' || order.order_status === 'COMPLETED';
  const deliveredTs = order.delivered_at ? new Date(order.delivered_at).getTime() : 0;
  const within30Days =
    deliveredTs > 0 && Date.now() - deliveredTs <= REVIEW_WINDOW_MS;

  const [myReviews, setMyReviews] = useState<ReviewData[]>([]);
  const [activeItem, setActiveItem] = useState<OrderItemData | null>(null);
  const [editingReview, setEditingReview] = useState<ReviewData | null>(null);

  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [isAnonymous, setIsAnonymous] = useState(false);
  const [media, setMedia] = useState<ReviewMediaUploadPayload[]>([]);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null,
  );

  const loadMyReviews = useCallback(async () => {
    if (!isDelivered) return;
    try {
      const list = await fetchMyReviews(order.id);
      setMyReviews(list);
    } catch {
      // Ignore if not loaded
    }
  }, [isDelivered, order.id]);

  useEffect(() => {
    void loadMyReviews();
  }, [loadMyReviews]);

  if (!isDelivered) return null;

  const openCreateForm = (item: OrderItemData) => {
    setActiveItem(item);
    setEditingReview(null);
    setRating(5);
    setComment('');
    setIsAnonymous(false);
    setMedia([]);
    setFeedback(null);
  };

  const openEditForm = (item: OrderItemData, rev: ReviewData) => {
    setActiveItem(item);
    setEditingReview(rev);
    setRating(rev.rating);
    setComment(rev.comment ?? '');
    setIsAnonymous(rev.is_anonymous);
    setMedia(
      rev.images.map((img) => ({
        object_key: img.object_key,
        image_url: img.image_url,
      })),
    );
    setFeedback(null);
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;
    const remainingSlots = Math.max(0, 5 - media.length);
    const toUpload = files.slice(0, remainingSlots);
    if (toUpload.length === 0) {
      setFeedback({ type: 'err', text: 'Tối đa 5 ảnh cho mỗi đánh giá.' });
      return;
    }

    setUploading(true);
    setFeedback(null);
    try {
      const uploaded: ReviewMediaUploadPayload[] = [];
      for (const file of toUpload) {
        const res = await uploadReviewImageFile(file);
        uploaded.push(res);
      }
      setMedia((prev) => [...prev, ...uploaded].slice(0, 5));
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Không thể tải ảnh đánh giá.',
      });
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeItem) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      if (editingReview) {
        await updateReviewRequest(editingReview.id, {
          rating,
          comment: comment.trim() || undefined,
          media,
          is_anonymous: isAnonymous,
        });
        setFeedback({
          type: 'ok',
          text: 'Đã cập nhật đánh giá thành công (đã dùng 1/1 lượt sửa trong 24h).',
        });
      } else {
        await createReviewRequest({
          order_id: order.id,
          sku_id: activeItem.variant_id,
          rating,
          comment: comment.trim() || undefined,
          media,
          is_anonymous: isAnonymous,
        });
        setFeedback({
          type: 'ok',
          text: 'Cảm ơn bạn đã gửi đánh giá sản phẩm.',
        });
      }
      setActiveItem(null);
      setEditingReview(null);
      await loadMyReviews();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Không thể gửi đánh giá.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const primaryBtn = isClassic
    ? 'bg-primary px-4 py-2 font-label text-xs uppercase text-on-primary'
    : 'bg-ink px-4 py-2 font-label text-xs uppercase text-on-ink';

  return (
    <section
      className={
        isClassic
          ? 'border-2 border-roast bg-foam p-5 text-roast'
          : 'border border-ink/15 bg-bg p-5 text-ink'
      }
    >
      <div className="border-b border-ink/15 pb-3">
        <p
          className={`font-mono text-[10px] uppercase ${
            isClassic ? 'text-primary' : 'text-subtle'
          }`}
        >
          VERIFIED BUYER REVIEW · 30 NGÀY SAU GIAO
        </p>
        <h2
          className={
            isClassic
              ? 'mt-0.5 font-display text-xl text-roast'
              : 'mt-0.5 font-headline text-xl text-ink'
          }
        >
          Đánh giá sản phẩm trong đơn
        </h2>
      </div>

      {feedback && (
        <div
          className={`mt-4 border p-3 font-mono text-xs ${
            isClassic
              ? 'border-roast bg-cream text-roast'
              : 'border-ink bg-surface text-ink'
          }`}
        >
          {feedback.text}
        </div>
      )}

      <div className="mt-4 divide-y divide-ink/10">
        {order.items.map((item) => {
          const existing = myReviews.find((r) => r.variant_id === item.variant_id);
          return (
            <div
              key={item.id}
              className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
            >
              <div className="flex min-w-0 items-center gap-3">
                <img
                  src={item.image_url_snapshot || '/images/look_blazer_sand.jpg'}
                  alt={item.product_name_snapshot}
                  className="h-14 w-12 shrink-0 bg-media-bg object-cover"
                />
                <div className="min-w-0">
                  <p className="truncate font-title text-sm font-medium">
                    {item.product_name_snapshot}
                  </p>
                  <p className="font-mono text-[11px] text-subtle">
                    {item.variant_label_snapshot} · SKU: {item.sku_snapshot}
                  </p>
                  {existing && (
                    <p className="mt-0.5 font-mono text-[11px]">
                      {'★'.repeat(existing.rating)}
                      {'☆'.repeat(5 - existing.rating)}
                      {existing.edited_at ? ' · Đã chỉnh sửa' : ''}
                    </p>
                  )}
                </div>
              </div>

              <div>
                {!existing ? (
                  within30Days ? (
                    <button
                      type="button"
                      onClick={() => openCreateForm(item)}
                      className={primaryBtn}
                    >
                      Viết đánh giá
                    </button>
                  ) : (
                    <span className="font-mono text-[11px] text-subtle">
                      Hết hạn 30 ngày
                    </span>
                  )
                ) : existing.can_edit ? (
                  <button
                    type="button"
                    onClick={() => openEditForm(item, existing)}
                    className={`border px-3 py-1.5 font-label text-xs uppercase ${
                      isClassic
                        ? 'border-roast text-roast hover:bg-roast hover:text-on-roast'
                        : 'border-ink text-ink hover:bg-ink hover:text-on-ink'
                    }`}
                  >
                    Sửa đánh giá (1 lần / 24h)
                  </button>
                ) : (
                  <span className="border border-ink/25 px-2.5 py-1 font-mono text-[11px] uppercase text-subtle">
                    Đã đánh giá
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Inline Write / Edit Review Form */}
      {activeItem && (
        <form
          onSubmit={handleSubmit}
          className={`mt-5 space-y-4 border p-4 ${
            isClassic
              ? 'border-roast bg-cream/60'
              : 'border-ink/25 bg-surface'
          }`}
        >
          <div className="flex items-center justify-between">
            <h3 className="font-label text-xs font-semibold uppercase">
              {editingReview ? 'Chỉnh sửa đánh giá (1 lần duy nhất trong 24h)' : 'Viết đánh giá'}:{' '}
              {activeItem.product_name_snapshot} ({activeItem.variant_label_snapshot})
            </h3>
            <button
              type="button"
              onClick={() => {
                setActiveItem(null);
                setEditingReview(null);
              }}
              className="font-mono text-xs underline"
            >
              Đóng
            </button>
          </div>

          <div>
            <span className="block font-label text-[11px] uppercase text-subtle">
              Mức đánh giá (1–5 sao)
            </span>
            <div className="mt-1 flex items-center gap-1">
              {[1, 2, 3, 4, 5].map((star) => (
                <button
                  key={star}
                  type="button"
                  onClick={() => setRating(star)}
                  aria-label={`${star} sao`}
                  className={`border px-2.5 py-1 font-mono text-sm ${
                    star <= rating
                      ? isClassic
                        ? 'border-primary bg-primary text-on-primary'
                        : 'border-ink bg-ink text-on-ink'
                      : 'border-ink/20 bg-bg text-subtle'
                  }`}
                >
                  ★ {star}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block font-label text-[11px] uppercase text-subtle">
              Nhận xét (tùy chọn, 5–1.000 ký tự)
            </label>
            <textarea
              rows={3}
              maxLength={1000}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder="Chia sẻ cảm nhận về chất liệu, phom dáng, độ chuẩn size..."
              className={`mt-1 w-full border p-2.5 font-body text-sm ${
                isClassic
                  ? 'border-roast/50 bg-foam text-roast'
                  : 'border-ink/20 bg-bg text-ink'
              }`}
            />
          </div>

          <div>
            <label className="block font-label text-[11px] uppercase text-subtle">
              Hình ảnh thực tế (tối đa 5 ảnh · JPG/PNG/WebP ≤ 5MB)
            </label>
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              disabled={uploading || media.length >= 5}
              onChange={handleFileChange}
              className="mt-1 block font-mono text-xs"
            />
            {uploading && (
              <p className="mt-1 font-mono text-[11px] text-subtle">
                Đang tải ảnh lên Cloudinary...
              </p>
            )}
            {media.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-2">
                {media.map((m, idx) => (
                  <div key={m.object_key} className="relative h-16 w-16 border border-ink/20">
                    <img
                      src={m.image_url}
                      alt={`Ảnh ${idx + 1}`}
                      className="h-full w-full object-cover"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setMedia((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="absolute right-0 top-0 bg-ink px-1 font-mono text-[10px] text-on-ink"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <label className="flex items-center gap-2 font-body text-xs">
            <input
              type="checkbox"
              checked={isAnonymous}
              onChange={(e) => setIsAnonymous(e.target.checked)}
            />
            <span>Ẩn tên hiển thị công khai (hiển thị dạng che ký tự)</span>
          </label>

          <div className="flex items-center gap-3">
            <button type="submit" disabled={submitting || uploading} className={primaryBtn}>
              {submitting
                ? 'Đang gửi...'
                : editingReview
                  ? 'Lưu chỉnh sửa'
                  : 'Gửi đánh giá'}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
