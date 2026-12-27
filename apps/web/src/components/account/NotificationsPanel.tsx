'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import {
  fetchNotificationPreferencesRequest,
  fetchNotificationsRequest,
  markAllNotificationsReadRequest,
  markNotificationReadRequest,
  updateNotificationPreferencesRequest,
  type NotificationItemData,
  type NotificationPreferencesData,
} from '@/lib/notifications-api';

function formatDateTimeVi(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

export function NotificationsPanel({
  isClassic,
  onUnreadChange,
}: {
  isClassic: boolean;
  onUnreadChange?: (deltaOrReset: 'refresh') => void;
}) {
  const router = useRouter();
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [items, setItems] = useState<NotificationItemData[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [busyAll, setBusyAll] = useState(false);
  const [prefs, setPrefs] = useState<NotificationPreferencesData | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [listRes, prefRes] = await Promise.all([
        fetchNotificationsRequest({
          page,
          limit: 20,
          is_read: filter === 'unread' ? false : undefined,
        }),
        fetchNotificationPreferencesRequest().catch(() => null),
      ]);
      setItems(listRes.items);
      setTotalPages(listRes.meta.total_pages);
      if (prefRes) setPrefs(prefRes);
    } finally {
      setLoading(false);
    }
  }, [page, filter]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleClickItem = async (item: NotificationItemData) => {
    if (!item.is_read) {
      await markNotificationReadRequest(item.id).catch(() => null);
      setItems((prev) =>
        prev.map((n) => (n.id === item.id ? { ...n, is_read: true } : n)),
      );
      onUnreadChange?.('refresh');
    }
    if (item.action_url && item.action_url.startsWith('/')) {
      router.push(item.action_url);
    }
  };

  const handleMarkAllRead = async () => {
    setBusyAll(true);
    try {
      await markAllNotificationsReadRequest();
      setItems((prev) => prev.map((n) => ({ ...n, is_read: true })));
      onUnreadChange?.('refresh');
    } finally {
      setBusyAll(false);
    }
  };

  const handleTogglePref = async (
    key: 'email_enabled' | 'in_app_enabled' | 'order_updates' | 'review_replies',
  ) => {
    if (!prefs) return;
    const nextVal = !prefs[key];
    setPrefs({ ...prefs, [key]: nextVal });
    try {
      const updated = await updateNotificationPreferencesRequest({
        [key]: nextVal,
      });
      setPrefs(updated);
    } catch {
      setPrefs(prefs);
    }
  };

  const activeChip = isClassic
    ? 'border-roast bg-primary text-on-primary'
    : 'border-ink bg-ink text-on-ink';
  const idleChip = isClassic
    ? 'border-roast/40 bg-foam text-roast'
    : 'border-ink/20 bg-bg text-ink';

  return (
    <section
      className={`flex flex-col gap-5 border p-6 ${
        isClassic
          ? 'border-roast bg-foam text-roast'
          : 'border-ink/15 bg-bg text-ink'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ink/15 pb-3">
        <div>
          <p
            className={`font-mono text-[10px] uppercase tracking-widest ${
              isClassic ? 'text-primary' : 'text-subtle'
            }`}
          >
            NOTIFICATION CENTER · POLLING 60S
          </p>
          <h2
            className={
              isClassic
                ? 'font-display text-headline-md text-roast'
                : 'font-headline text-headline-md text-ink'
            }
          >
            Hộp thư thông báo
          </h2>
        </div>

        <button
          type="button"
          disabled={busyAll}
          onClick={handleMarkAllRead}
          className={`border px-3 py-1.5 font-label text-xs uppercase ${
            isClassic
              ? 'border-roast text-roast hover:bg-roast hover:text-on-roast'
              : 'border-ink text-ink hover:bg-ink hover:text-on-ink'
          }`}
        >
          {busyAll ? 'Đang cập nhật...' : 'Đánh dấu tất cả đã đọc'}
        </button>
      </div>

      {/* Filter Tabs */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => {
            setFilter('all');
            setPage(1);
          }}
          className={`border px-3 py-1 font-label text-xs uppercase ${
            filter === 'all' ? activeChip : idleChip
          }`}
        >
          Tất cả
        </button>
        <button
          type="button"
          onClick={() => {
            setFilter('unread');
            setPage(1);
          }}
          className={`border px-3 py-1 font-label text-xs uppercase ${
            filter === 'unread' ? activeChip : idleChip
          }`}
        >
          Chưa đọc
        </button>
      </div>

      {/* Notification List */}
      {loading ? (
        <p className="font-mono text-xs text-subtle">Đang tải thông báo...</p>
      ) : items.length === 0 ? (
        <div
          className={`border p-6 text-center font-body text-sm ${
            isClassic
              ? 'border-roast/30 bg-cream/50 text-crema'
              : 'border-ink/10 bg-surface text-muted'
          }`}
        >
          {filter === 'unread'
            ? 'Bạn đã đọc hết tất cả thông báo.'
            : 'Chưa có thông báo nào.'}
        </div>
      ) : (
        <div className="divide-y divide-ink/10 border border-ink/15">
          {items.map((n) => (
            <button
              key={n.id}
              type="button"
              onClick={() => void handleClickItem(n)}
              className={`flex w-full items-start justify-between gap-4 p-4 text-left transition-colors ${
                !n.is_read
                  ? isClassic
                    ? 'bg-cream'
                    : 'bg-surface'
                  : isClassic
                    ? 'bg-foam hover:bg-cream/60'
                    : 'bg-bg hover:bg-surface/60'
              }`}
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  {!n.is_read && (
                    <span
                      aria-label="Chưa đọc"
                      className={`inline-block h-2 w-2 shrink-0 ${
                        isClassic ? 'bg-primary' : 'bg-ink'
                      }`}
                    />
                  )}
                  <p className="font-title text-sm font-semibold">{n.title}</p>
                </div>
                <p className="mt-1 font-body text-xs text-muted">{n.body}</p>
                <p className="mt-1.5 font-mono text-[10px] uppercase text-subtle">
                  {formatDateTimeVi(n.created_at)}
                </p>
              </div>
              {n.action_url && (
                <span className="shrink-0 font-mono text-[11px] uppercase underline">
                  Xem →
                </span>
              )}
            </button>
          ))}
        </div>
      )}

      {totalPages > 1 && (
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="border border-ink/25 px-3 py-1 font-mono text-xs disabled:opacity-40"
          >
            ← Trước
          </button>
          <span className="font-mono text-xs text-subtle">
            Trang {page} / {totalPages}
          </span>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => setPage((p) => p + 1)}
            className="border border-ink/25 px-3 py-1 font-mono text-xs disabled:opacity-40"
          >
            Sau →
          </button>
        </div>
      )}

      {/* Notification Preferences */}
      {prefs && (
        <div className="border-t border-ink/15 pt-4">
          <p className="font-label text-xs font-semibold uppercase">
            Cài đặt nhận thông báo
          </p>
          <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {(
              [
                ['email_enabled', 'Nhận email giao dịch'],
                ['in_app_enabled', 'Nhận thông báo trong ứng dụng'],
                ['order_updates', 'Cập nhật đơn hàng & vận chuyển'],
                ['review_replies', 'Phản hồi đánh giá từ Fawn'],
              ] as const
            ).map(([key, label]) => (
              <label
                key={key}
                className="flex items-center gap-2 font-body text-xs"
              >
                <input
                  type="checkbox"
                  checked={prefs[key]}
                  onChange={() => void handleTogglePref(key)}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
