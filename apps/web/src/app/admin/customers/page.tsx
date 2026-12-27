'use client';

import { useCallback, useEffect, useState } from 'react';
import { useAdminAuth } from '@/components/admin/AdminShell';
import {
  fetchAdminUsers,
  updateAdminUser,
  type AdminUserItem,
  type PaginationMeta,
} from '@/lib/admin-api';

export default function AdminCustomersPage() {
  const { can } = useAdminAuth();
  const [items, setItems] = useState<AdminUserItem[]>([]);
  const [meta, setMeta] = useState<PaginationMeta | null>(null);
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [lockTarget, setLockTarget] = useState<AdminUserItem | null>(null);
  const [lockReason, setLockReason] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAdminUsers({
        scope: 'customer',
        q: q || undefined,
        status: statusFilter || undefined,
        page,
        limit: 20,
      });
      setItems(res.items);
      setMeta(res.meta);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tải danh sách khách hàng.');
    } finally {
      setLoading(false);
    }
  }, [q, statusFilter, page]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleLock = async () => {
    if (!lockTarget) return;
    setError(null);
    setNotice(null);
    try {
      await updateAdminUser(lockTarget.id, {
        status: 'LOCKED',
        lock_reason: lockReason,
      });
      setNotice(`Đã khóa tài khoản khách hàng ${lockTarget.email} (Audit Log đã ghi nhận).`);
      setLockTarget(null);
      setLockReason('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể khóa tài khoản.');
    }
  };

  const handleUnlock = async (target: AdminUserItem) => {
    setError(null);
    setNotice(null);
    try {
      await updateAdminUser(target.id, { status: 'ACTIVE' });
      setNotice(`Đã mở khóa tài khoản khách hàng ${target.email}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể mở khóa tài khoản.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-line pb-4">
        <p className="text-[11px] uppercase tracking-[0.18em] text-muted">
          QUẢN LÝ KHÁCH HÀNG · CHỈ DÙNG ACTIVE / LOCKED
        </p>
        <h1 className="mt-1 font-headline text-2xl font-medium text-ink">
          Danh sách Khách hàng
        </h1>
      </div>

      {notice && (
        <div className="border border-ink bg-surface px-4 py-3 text-xs text-ink">{notice}</div>
      )}
      {error && (
        <div className="border border-ink bg-surface px-4 py-3 text-xs font-medium text-ink">
          Lỗi: {error}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <input
          type="text"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setPage(1);
          }}
          placeholder="Tìm theo email, họ tên, số điện thoại..."
          className="w-full max-w-sm border border-line bg-bg px-3 py-2 text-xs text-ink focus:border-ink focus:outline-none"
        />
        <select
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
          className="border border-line bg-bg px-3 py-2 text-xs text-ink"
        >
          <option value="">Tất cả trạng thái</option>
          <option value="ACTIVE">ACTIVE</option>
          <option value="LOCKED">LOCKED</option>
          <option value="PENDING_VERIFICATION">PENDING_VERIFICATION</option>
        </select>
      </div>

      <div className="overflow-x-auto border border-line">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-line bg-surface text-[11px] uppercase tracking-[0.12em] text-muted">
            <tr>
              <th className="px-4 py-3 font-medium">Khách hàng</th>
              <th className="px-4 py-3 font-medium">Điện thoại</th>
              <th className="px-4 py-3 font-medium">Số đơn</th>
              <th className="px-4 py-3 font-medium">Trạng thái</th>
              <th className="px-4 py-3 font-medium">Thao tác</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {loading ? (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-muted">
                  Đang tải danh sách khách hàng...
                </td>
              </tr>
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-muted">
                  Chưa có khách hàng nào khớp bộ lọc.
                </td>
              </tr>
            ) : (
              items.map((item) => (
                <tr key={item.id} className="hover:bg-surface/50">
                  <td className="px-4 py-3">
                    <p className="font-medium text-ink">{item.full_name}</p>
                    <p className="font-mono text-[11px] text-muted">{item.email}</p>
                  </td>
                  <td className="px-4 py-3 font-mono text-[11px] text-muted">
                    {item.phone ?? '—'}
                  </td>
                  <td className="px-4 py-3 font-mono tabular-nums text-ink">
                    {item.orders_count}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-block border px-2 py-0.5 font-mono text-[10px] uppercase ${
                        item.status === 'ACTIVE'
                          ? 'border-ink bg-ink text-on-ink'
                          : 'border-line bg-surface text-muted'
                      }`}
                    >
                      {item.status}
                    </span>
                    {item.lock_reason && (
                      <p className="mt-1 text-[11px] text-muted">{item.lock_reason}</p>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {can('users.customer.lock') && (
                      item.status === 'LOCKED' ? (
                        <button
                          type="button"
                          onClick={() => void handleUnlock(item)}
                          className="border border-line px-3 py-1 text-[11px] uppercase tracking-[0.12em] text-ink hover:border-ink"
                        >
                          Mở khóa
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setLockTarget(item);
                            setLockReason('');
                          }}
                          className="border border-ink px-3 py-1 text-[11px] uppercase tracking-[0.12em] text-ink hover:bg-ink hover:text-on-ink"
                        >
                          Khóa
                        </button>
                      )
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {meta && meta.total_pages > 1 && (
        <div className="flex items-center justify-between text-xs text-muted">
          <span>
            Trang {meta.page} / {meta.total_pages} ({meta.total_items} khách hàng)
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={!meta.has_prev}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="border border-line px-3 py-1.5 disabled:opacity-40"
            >
              Trước
            </button>
            <button
              type="button"
              disabled={!meta.has_next}
              onClick={() => setPage((p) => p + 1)}
              className="border border-line px-3 py-1.5 disabled:opacity-40"
            >
              Sau
            </button>
          </div>
        </div>
      )}

      {lockTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 px-4">
          <div className="w-full max-w-md border border-ink bg-bg p-6">
            <h3 className="font-headline text-lg font-medium text-ink">
              Khóa tài khoản {lockTarget.email}
            </h3>
            <p className="mt-1 text-xs text-muted">
              Nhập lý do khóa tài khoản (tối thiểu 10 ký tự). Phiên đăng nhập sẽ bị thu hồi ngay.
            </p>
            <textarea
              rows={3}
              value={lockReason}
              onChange={(e) => setLockReason(e.target.value)}
              placeholder="Ví dụ: Vi phạm chính sách đặt hàng ảo nhiều lần..."
              className="mt-4 w-full border border-line bg-surface p-3 text-xs text-ink focus:border-ink focus:outline-none"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setLockTarget(null)}
                className="border border-line px-4 py-2 text-xs uppercase tracking-[0.12em] text-ink"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={lockReason.trim().length < 10}
                onClick={() => void handleLock()}
                className="bg-ink px-4 py-2 text-xs uppercase tracking-[0.12em] text-on-ink disabled:opacity-40"
              >
                Xác nhận khóa
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
