'use client';

import { useCallback, useEffect, useState } from 'react';
import { useAdminAuth } from '@/components/admin/AdminShell';
import {
  deleteAdminReview,
  fetchAdminDeliveryLogs,
  fetchAdminReviews,
  moderateAdminReview,
  replyAdminReview,
  retryAdminNotificationDlq,
  type AdminDeliveryLog,
  type AdminReview,
} from '@/lib/admin-ops-api';

export default function AdminReviewsAndNotificationsPage() {
  const { can } = useAdminAuth();
  const [tab, setTab] = useState<'reviews' | 'notifications'>(
    can('reviews.read') ? 'reviews' : 'notifications',
  );

  // Reviews state
  const [reviews, setReviews] = useState<AdminReview[]>([]);
  const [reviewStatusFilter, setReviewStatusFilter] = useState('');
  const [ratingFilter, setRatingFilter] = useState('');

  // Delivery logs state
  const [logs, setLogs] = useState<AdminDeliveryLog[]>([]);
  const [logStatusFilter, setLogStatusFilter] = useState('');
  const [logEmailFilter, setLogEmailFilter] = useState('');

  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Modals
  const [replyTarget, setReplyTarget] = useState<AdminReview | null>(null);
  const [replyContent, setReplyContent] = useState('');

  const [moderateTarget, setModerateTarget] = useState<{
    review: AdminReview;
    mode: 'HIDE' | 'DELETE';
  } | null>(null);
  const [moderationReason, setModerationReason] = useState('');

  const loadReviews = useCallback(async () => {
    if (!can('reviews.read')) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAdminReviews({
        status: reviewStatusFilter || undefined,
        rating: ratingFilter ? Number(ratingFilter) : undefined,
        page: 1,
        limit: 40,
      });
      setReviews(res.items);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Không thể tải danh sách đánh giá.',
      );
    } finally {
      setLoading(false);
    }
  }, [can, reviewStatusFilter, ratingFilter]);

  const loadLogs = useCallback(async () => {
    if (!can('notifications.logs.read')) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAdminDeliveryLogs({
        delivery_status: logStatusFilter || undefined,
        recipient_email: logEmailFilter.trim() || undefined,
        page: 1,
        limit: 40,
      });
      setLogs(res.items);
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : 'Không thể tải nhật ký gửi thông báo.',
      );
    } finally {
      setLoading(false);
    }
  }, [can, logStatusFilter, logEmailFilter]);

  useEffect(() => {
    if (tab === 'reviews') {
      void loadReviews();
    } else {
      void loadLogs();
    }
  }, [tab, loadReviews, loadLogs]);

  const handleShowReview = async (review: AdminReview) => {
    setBusyId(review.id);
    setError(null);
    setFeedback(null);
    try {
      await moderateAdminReview(review.id, { status: 'VISIBLE' });
      setFeedback('Đã khôi phục hiển thị đánh giá và tính lại điểm trung bình.');
      await loadReviews();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Khôi phục thất bại.');
    } finally {
      setBusyId(null);
    }
  };

  const handleModerateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!moderateTarget) return;
    const reason = moderationReason.trim();
    if (reason.length < 10) {
      setError('Lý do kiểm duyệt tối thiểu 10 ký tự.');
      return;
    }
    setBusyId(moderateTarget.review.id);
    setError(null);
    setFeedback(null);
    try {
      if (moderateTarget.mode === 'HIDE') {
        await moderateAdminReview(moderateTarget.review.id, {
          status: 'HIDDEN',
          moderation_reason: reason,
        });
        setFeedback('Đã ẩn đánh giá và ghi nhận Audit Log.');
      } else {
        await deleteAdminReview(moderateTarget.review.id, reason);
        setFeedback('Đã xóa mềm đánh giá vi phạm.');
      }
      setModerateTarget(null);
      setModerationReason('');
      await loadReviews();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Kiểm duyệt thất bại.');
    } finally {
      setBusyId(null);
    }
  };

  const handleReplySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!replyTarget) return;
    if (replyContent.trim().length < 5) {
      setError('Nội dung phản hồi shop tối thiểu 5 ký tự.');
      return;
    }
    setBusyId(replyTarget.id);
    setError(null);
    setFeedback(null);
    try {
      await replyAdminReview(replyTarget.id, replyContent.trim());
      setFeedback('Đã gửi phản hồi chính thức của Fawn và thông báo khách hàng.');
      setReplyTarget(null);
      setReplyContent('');
      await loadReviews();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Gửi phản hồi thất bại.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRetryDlq = async (log: AdminDeliveryLog) => {
    setBusyId(log.id);
    setError(null);
    setFeedback(null);
    try {
      await retryAdminNotificationDlq(log.id);
      setFeedback(`Đã đưa log #${log.id} từ DEAD_LETTER về hàng đợi gửi lại.`);
      await loadLogs();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Retry DLQ thất bại.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 border-b border-line pb-5 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="text-[11px] uppercase tracking-[0.18em] text-muted">
            FAWN ADMIN 2026 · KIỂM DUYỆT & TRUYỀN THÔNG
          </p>
          <h1 className="mt-1 font-headline text-2xl font-medium tracking-tight text-ink">
            Đánh giá Verified Buyer & Nhật ký Thông báo (DLQ)
          </h1>
        </div>

        <div className="inline-flex border border-line bg-surface">
          {can('reviews.read') && (
            <button
              type="button"
              onClick={() => setTab('reviews')}
              className={`px-3.5 py-2 text-[11px] font-medium uppercase tracking-[0.12em] ${
                tab === 'reviews' ? 'bg-ink text-on-ink' : 'text-ink hover:bg-bg'
              }`}
            >
              Đánh giá (Reviews)
            </button>
          )}
          {can('notifications.logs.read') && (
            <button
              type="button"
              onClick={() => setTab('notifications')}
              className={`px-3.5 py-2 text-[11px] font-medium uppercase tracking-[0.12em] ${
                tab === 'notifications'
                  ? 'bg-ink text-on-ink'
                  : 'text-ink hover:bg-bg'
              }`}
            >
              Thông báo & DLQ
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div className="border border-ink bg-surface px-4 py-3 text-xs text-ink">
          {feedback}
        </div>
      )}
      {error && (
        <div className="border border-ink bg-bg px-4 py-3 text-xs font-medium text-ink">
          Lỗi: {error}
        </div>
      )}

      {tab === 'reviews' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3 border border-line bg-surface p-4">
            <select
              value={reviewStatusFilter}
              onChange={(e) => setReviewStatusFilter(e.target.value)}
              className="border border-line bg-bg px-3 py-2 text-xs text-ink"
            >
              <option value="">Tất cả trạng thái</option>
              <option value="VISIBLE">VISIBLE (Đang hiển thị)</option>
              <option value="HIDDEN">HIDDEN (Đang ẩn)</option>
              <option value="DELETED">DELETED (Đã xóa mềm)</option>
            </select>
            <select
              value={ratingFilter}
              onChange={(e) => setRatingFilter(e.target.value)}
              className="border border-line bg-bg px-3 py-2 text-xs text-ink"
            >
              <option value="">Tất cả số sao</option>
              <option value="5">5 sao</option>
              <option value="4">4 sao</option>
              <option value="3">3 sao</option>
              <option value="2">2 sao</option>
              <option value="1">1 sao</option>
            </select>
            <button
              type="button"
              onClick={() => void loadReviews()}
              className="ml-auto border border-line bg-bg px-3 py-2 text-[11px] uppercase tracking-[0.12em] text-ink"
            >
              Tải lại
            </button>
          </div>

          <div className="overflow-x-auto border border-line bg-bg">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line bg-surface text-[10px] uppercase tracking-[0.14em] text-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">Người đánh giá / Biến thể</th>
                  <th className="px-4 py-3 font-medium">Sao & Nội dung</th>
                  <th className="px-4 py-3 font-medium">Phản hồi Shop</th>
                  <th className="px-4 py-3 font-medium">Trạng thái</th>
                  <th className="px-4 py-3 text-right font-medium">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {loading ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-muted">
                      Đang tải đánh giá...
                    </td>
                  </tr>
                ) : reviews.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-muted">
                      Chưa có đánh giá nào.
                    </td>
                  </tr>
                ) : (
                  reviews.map((r) => (
                    <tr key={r.id}>
                      <td className="px-4 py-3">
                        <p className="font-medium text-ink">{r.reviewer_name}</p>
                        <p className="font-mono text-[10px] text-muted">
                          {r.variant_snapshot}
                        </p>
                      </td>
                      <td className="px-4 py-3 max-w-sm">
                        <p className="font-mono text-[11px] tabular-nums text-ink">
                          {r.rating}/5 ★
                        </p>
                        <p className="mt-0.5 text-xs text-muted">
                          {r.comment ?? '(Không có nhận xét chữ)'}
                        </p>
                      </td>
                      <td className="px-4 py-3 max-w-xs text-xs text-muted">
                        {r.shop_reply ?? '—'}
                      </td>
                      <td className="px-4 py-3 font-mono text-[10px] uppercase">
                        <span className="border border-line bg-surface px-2 py-0.5 text-ink">
                          {r.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex flex-wrap justify-end gap-1.5">
                          {can('reviews.moderate') && r.status !== 'DELETED' && (
                            <button
                              type="button"
                              onClick={() => {
                                setReplyTarget(r);
                                setReplyContent(r.shop_reply ?? '');
                              }}
                              className="border border-ink bg-ink px-2.5 py-1 text-[10px] uppercase tracking-[0.1em] text-on-ink"
                            >
                              Phản hồi
                            </button>
                          )}
                          {can('reviews.moderate') && r.status === 'VISIBLE' && (
                            <button
                              type="button"
                              onClick={() => {
                                setModerateTarget({ review: r, mode: 'HIDE' });
                                setModerationReason('');
                              }}
                              className="border border-line bg-bg px-2.5 py-1 text-[10px] uppercase tracking-[0.1em] text-ink hover:border-ink"
                            >
                              Ẩn
                            </button>
                          )}
                          {can('reviews.moderate') && r.status === 'HIDDEN' && (
                            <button
                              type="button"
                              disabled={busyId === r.id}
                              onClick={() => void handleShowReview(r)}
                              className="border border-line bg-surface px-2.5 py-1 text-[10px] uppercase tracking-[0.1em] text-ink hover:border-ink"
                            >
                              Hiện lại
                            </button>
                          )}
                          {can('reviews.delete') && r.status !== 'DELETED' && (
                            <button
                              type="button"
                              onClick={() => {
                                setModerateTarget({ review: r, mode: 'DELETE' });
                                setModerationReason('');
                              }}
                              className="border border-line bg-bg px-2.5 py-1 text-[10px] uppercase tracking-[0.1em] text-muted hover:border-ink hover:text-ink"
                            >
                              Xóa
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3 border border-line bg-surface p-4">
            <input
              type="text"
              value={logEmailFilter}
              onChange={(e) => setLogEmailFilter(e.target.value)}
              placeholder="Lọc email người nhận..."
              className="w-60 border border-line bg-bg px-3 py-2 text-xs text-ink"
            />
            <select
              value={logStatusFilter}
              onChange={(e) => setLogStatusFilter(e.target.value)}
              className="border border-line bg-bg px-3 py-2 text-xs text-ink"
            >
              <option value="">Tất cả trạng thái gửi</option>
              <option value="QUEUED">QUEUED</option>
              <option value="SENT">SENT</option>
              <option value="RETRYING">RETRYING</option>
              <option value="DEAD_LETTER">DEAD_LETTER (DLQ)</option>
              <option value="FAILED_PERMANENT">FAILED_PERMANENT</option>
            </select>
            <button
              type="button"
              onClick={() => void loadLogs()}
              className="ml-auto border border-line bg-bg px-3 py-2 text-[11px] uppercase tracking-[0.12em] text-ink"
            >
              Tải lại logs
            </button>
          </div>

          <div className="overflow-x-auto border border-line bg-bg">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line bg-surface text-[10px] uppercase tracking-[0.14em] text-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">Thời gian / ID</th>
                  <th className="px-4 py-3 font-medium">Người nhận</th>
                  <th className="px-4 py-3 font-medium">Sự kiện / Kênh</th>
                  <th className="px-4 py-3 font-medium">Trạng thái</th>
                  <th className="px-4 py-3 font-medium">Lỗi gần nhất</th>
                  {can('notifications.dlq.retry') && (
                    <th className="px-4 py-3 text-right font-medium">DLQ</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-muted">
                      Đang tải delivery logs...
                    </td>
                  </tr>
                ) : logs.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-muted">
                      Chưa có nhật ký gửi thông báo nào.
                    </td>
                  </tr>
                ) : (
                  logs.map((log) => (
                    <tr key={log.id}>
                      <td className="px-4 py-3 font-mono text-[11px] tabular-nums text-muted">
                        #{log.id} ·{' '}
                        {new Date(log.created_at).toLocaleString('vi-VN')}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-ink">
                        {log.recipient_email ?? log.recipient_id ?? '—'}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-ink">
                        {log.event_code} · {log.channel}
                      </td>
                      <td className="px-4 py-3 font-mono text-[10px] uppercase">
                        <span
                          className={`border px-2 py-0.5 ${
                            log.status === 'DEAD_LETTER'
                              ? 'border-ink bg-ink text-on-ink'
                              : 'border-line bg-surface text-ink'
                          }`}
                        >
                          {log.status} ({log.attempt_count})
                        </span>
                      </td>
                      <td className="px-4 py-3 max-w-xs truncate text-xs text-muted">
                        {log.error_message ?? '—'}
                      </td>
                      {can('notifications.dlq.retry') && (
                        <td className="px-4 py-3 text-right">
                          {log.status === 'DEAD_LETTER' ? (
                            <button
                              type="button"
                              disabled={busyId === log.id}
                              onClick={() => void handleRetryDlq(log)}
                              className="border border-ink bg-ink px-2.5 py-1 text-[10px] uppercase tracking-[0.1em] text-on-ink"
                            >
                              Retry DLQ
                            </button>
                          ) : (
                            <span className="text-[11px] text-subtle">—</span>
                          )}
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Modal: Shop Reply */}
      {replyTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleReplySubmit}
            className="w-full max-w-md border border-ink bg-bg p-6 space-y-4"
          >
            <h2 className="font-headline text-lg font-medium text-ink">
              Phản hồi đánh giá của {replyTarget.reviewer_name}
            </h2>
            <textarea
              rows={4}
              required
              minLength={5}
              value={replyContent}
              onChange={(e) => setReplyContent(e.target.value)}
              placeholder="Cảm ơn bạn đã tin chọn Fawn..."
              className="w-full border border-line bg-surface px-3 py-2 text-xs text-ink"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReplyTarget(null)}
                className="border border-line bg-bg px-4 py-2 text-xs uppercase tracking-[0.12em] text-ink"
              >
                Đóng
              </button>
              <button
                type="submit"
                className="border border-ink bg-ink px-4 py-2 text-xs uppercase tracking-[0.12em] text-on-ink"
              >
                Gửi phản hồi
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Hide / Delete Review */}
      {moderateTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleModerateSubmit}
            className="w-full max-w-md border border-ink bg-bg p-6 space-y-4"
          >
            <h2 className="font-headline text-lg font-medium text-ink">
              {moderateTarget.mode === 'HIDE'
                ? 'Ẩn đánh giá vi phạm'
                : 'Xóa mềm đánh giá'}
            </h2>
            <textarea
              rows={3}
              required
              minLength={10}
              value={moderationReason}
              onChange={(e) => setModerationReason(e.target.value)}
              placeholder="Nhập lý do kiểm duyệt (tối thiểu 10 ký tự)..."
              className="w-full border border-line bg-surface px-3 py-2 text-xs text-ink"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setModerateTarget(null)}
                className="border border-line bg-bg px-4 py-2 text-xs uppercase tracking-[0.12em] text-ink"
              >
                Đóng
              </button>
              <button
                type="submit"
                className="border border-ink bg-ink px-4 py-2 text-xs uppercase tracking-[0.12em] text-on-ink"
              >
                Xác nhận
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
