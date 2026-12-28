'use client';

import { useCallback, useEffect, useState } from 'react';
import { useAdminAuth } from '@/components/admin/AdminShell';
import { formatVnd } from '@/lib/admin-api';
import {
  createAdminCoupon,
  fetchAdminCoupons,
  updateAdminCouponStatus,
  type AdminCoupon,
} from '@/lib/admin-ops-api';

function toLocalDateTimeInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export default function AdminCouponsPage() {
  const { can } = useAdminAuth();
  const [coupons, setCoupons] = useState<AdminCoupon[]>([]);
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [discountType, setDiscountType] = useState<
    'PERCENTAGE' | 'FIXED_AMOUNT' | 'FREE_SHIPPING'
  >('PERCENTAGE');
  const [discountValue, setDiscountValue] = useState('10');
  const [maxDiscountAmount, setMaxDiscountAmount] = useState('150000');
  const [minOrderAmount, setMinOrderAmount] = useState('500000');
  const [maxUses, setMaxUses] = useState('100');
  const [startsAt, setStartsAt] = useState(() =>
    toLocalDateTimeInput(new Date()),
  );
  const [endsAt, setEndsAt] = useState(() =>
    toLocalDateTimeInput(new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)),
  );
  const [creating, setCreating] = useState(false);

  const loadCoupons = useCallback(async () => {
    if (!can('coupons.read')) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAdminCoupons({
        q: q.trim() || undefined,
        status: statusFilter || undefined,
        type: typeFilter || undefined,
        page: 1,
        limit: 50,
      });
      setCoupons(res.items);
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : 'Không thể tải danh sách khuyến mãi.',
      );
    } finally {
      setLoading(false);
    }
  }, [can, q, statusFilter, typeFilter]);

  useEffect(() => {
    void loadCoupons();
  }, [loadCoupons]);

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setError(null);
    setFeedback(null);
    try {
      const created = await createAdminCoupon({
        code: code.trim().toUpperCase(),
        name: name.trim(),
        discount_type: discountType,
        discount_value: Number(discountValue),
        max_discount_amount:
          discountType === 'PERCENTAGE' && maxDiscountAmount.trim()
            ? Number(maxDiscountAmount)
            : null,
        min_order_amount: minOrderAmount.trim() ? Number(minOrderAmount) : 0,
        max_uses: maxUses.trim() ? Number(maxUses) : null,
        max_uses_per_customer: 1,
        is_public: true,
        status: 'ACTIVE',
        starts_at: new Date(startsAt).toISOString(),
        ends_at: new Date(endsAt).toISOString(),
      });
      setFeedback(`Đã tạo mã khuyến mãi ${created.code} thành công.`);
      setCreateOpen(false);
      setCode('');
      setName('');
      await loadCoupons();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Tạo coupon thất bại.');
    } finally {
      setCreating(false);
    }
  };

  const handleStatusChange = async (
    coupon: AdminCoupon,
    nextStatus: 'ACTIVE' | 'PAUSED' | 'CANCELLED',
  ) => {
    setBusyId(coupon.id);
    setError(null);
    setFeedback(null);
    try {
      await updateAdminCouponStatus(coupon.id, nextStatus);
      setFeedback(`Đã chuyển mã ${coupon.code} sang trạng thái ${nextStatus}.`);
      await loadCoupons();
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Cập nhật trạng thái thất bại.',
      );
    } finally {
      setBusyId(null);
    }
  };

  if (!can('coupons.read')) {
    return (
      <div className="border border-line bg-surface p-8 text-xs text-muted">
        Tài khoản hiện tại không có quyền xem khuyến mãi (`coupons.read`).
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 border-b border-line pb-5 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="text-[11px] uppercase tracking-[0.18em] text-muted">
            FAWN ADMIN 2026 · KHUYẾN MÃI & CHIẾN DỊCH
          </p>
          <h1 className="mt-1 font-headline text-2xl font-medium tracking-tight text-ink">
            Quản lý Mã khuyến mãi (Coupons)
          </h1>
        </div>
        {can('coupons.manage') && (
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="border border-ink bg-ink px-4 py-2 text-[11px] font-medium uppercase tracking-[0.14em] text-on-ink hover:bg-muted"
          >
            + Tạo Coupon mới
          </button>
        )}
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

      <div className="flex flex-wrap items-center gap-3 border border-line bg-surface p-4">
        <input
          type="text"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Tìm mã hoặc tên chương trình..."
          className="w-60 border border-line bg-bg px-3 py-2 text-xs text-ink"
        />
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          className="border border-line bg-bg px-3 py-2 text-xs text-ink"
        >
          <option value="">Tất cả loại giảm</option>
          <option value="PERCENTAGE">PERCENTAGE (%)</option>
          <option value="FIXED_AMOUNT">FIXED_AMOUNT (VND)</option>
          <option value="FREE_SHIPPING">FREE_SHIPPING</option>
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="border border-line bg-bg px-3 py-2 text-xs text-ink"
        >
          <option value="">Tất cả trạng thái</option>
          <option value="DRAFT">DRAFT</option>
          <option value="SCHEDULED">SCHEDULED</option>
          <option value="ACTIVE">ACTIVE</option>
          <option value="PAUSED">PAUSED</option>
          <option value="DEPLETED">DEPLETED</option>
          <option value="EXPIRED">EXPIRED</option>
          <option value="CANCELLED">CANCELLED</option>
        </select>
        <button
          type="button"
          onClick={() => void loadCoupons()}
          className="ml-auto border border-line bg-bg px-3 py-2 text-[11px] uppercase tracking-[0.12em] text-ink"
        >
          Tải lại
        </button>
      </div>

      <div className="overflow-x-auto border border-line bg-bg">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-line bg-surface text-[10px] uppercase tracking-[0.14em] text-muted">
            <tr>
              <th className="px-4 py-3 font-medium">Mã / Chương trình</th>
              <th className="px-4 py-3 font-medium">Loại & Giá trị</th>
              <th className="px-4 py-3 text-right font-medium">Đơn tối thiểu</th>
              <th className="px-4 py-3 text-right font-medium">Lượt dùng</th>
              <th className="px-4 py-3 font-medium">Trạng thái</th>
              {can('coupons.manage') && (
                <th className="px-4 py-3 text-right font-medium">Thao tác</th>
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {loading ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-muted">
                  Đang tải danh sách coupon...
                </td>
              </tr>
            ) : coupons.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-muted">
                  Chưa có mã khuyến mãi nào.
                </td>
              </tr>
            ) : (
              coupons.map((c) => (
                <tr key={c.id}>
                  <td className="px-4 py-3">
                    <p className="font-mono text-[11px] font-medium text-ink">
                      {c.code}
                    </p>
                    <p className="text-[11px] text-muted">{c.name}</p>
                  </td>
                  <td className="px-4 py-3 font-mono text-[11px] tabular-nums text-ink">
                    {c.discount_type === 'PERCENTAGE'
                      ? `${c.discount_value}%${
                          c.max_discount_amount
                            ? ` (tối đa ${formatVnd(c.max_discount_amount)})`
                            : ''
                        }`
                      : c.discount_type === 'FREE_SHIPPING'
                        ? `Freeship ${formatVnd(c.discount_value)}`
                        : formatVnd(c.discount_value)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-muted">
                    {formatVnd(c.min_order_amount)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-ink">
                    {c.used_count} / {c.max_uses ?? '∞'}
                  </td>
                  <td className="px-4 py-3 font-mono text-[10px] uppercase">
                    <span className="border border-line bg-surface px-2 py-0.5 text-ink">
                      {c.status}
                    </span>
                  </td>
                  {can('coupons.manage') && (
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex gap-1.5">
                        {c.status === 'ACTIVE' && (
                          <button
                            type="button"
                            disabled={busyId === c.id}
                            onClick={() => void handleStatusChange(c, 'PAUSED')}
                            className="border border-line bg-bg px-2.5 py-1 text-[10px] uppercase tracking-[0.1em] text-ink hover:border-ink"
                          >
                            Tạm dừng
                          </button>
                        )}
                        {(c.status === 'PAUSED' || c.status === 'DRAFT') && (
                          <button
                            type="button"
                            disabled={busyId === c.id}
                            onClick={() => void handleStatusChange(c, 'ACTIVE')}
                            className="border border-ink bg-ink px-2.5 py-1 text-[10px] uppercase tracking-[0.1em] text-on-ink"
                          >
                            Kích hoạt
                          </button>
                        )}
                        {c.status !== 'CANCELLED' && c.status !== 'EXPIRED' && (
                          <button
                            type="button"
                            disabled={busyId === c.id}
                            onClick={() =>
                              void handleStatusChange(c, 'CANCELLED')
                            }
                            className="border border-line bg-bg px-2.5 py-1 text-[10px] uppercase tracking-[0.1em] text-muted hover:border-ink hover:text-ink"
                          >
                            Kết thúc
                          </button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Modal: Create Coupon */}
      {createOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleCreateSubmit}
            className="w-full max-w-lg border border-ink bg-bg p-6 space-y-4"
          >
            <h2 className="font-headline text-lg font-medium text-ink">
              Tạo mã khuyến mãi mới
            </h2>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] uppercase tracking-[0.12em] text-muted">
                  Mã Coupon
                </label>
                <input
                  type="text"
                  required
                  minLength={4}
                  maxLength={32}
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  placeholder="FAWN2026"
                  className="mt-1 w-full border border-line bg-surface px-3 py-2 font-mono text-xs text-ink"
                />
              </div>
              <div>
                <label className="block text-[11px] uppercase tracking-[0.12em] text-muted">
                  Loại giảm
                </label>
                <select
                  value={discountType}
                  onChange={(e) =>
                    setDiscountType(
                      e.target.value as
                        | 'PERCENTAGE'
                        | 'FIXED_AMOUNT'
                        | 'FREE_SHIPPING',
                    )
                  }
                  className="mt-1 w-full border border-line bg-surface px-3 py-2 text-xs text-ink"
                >
                  <option value="PERCENTAGE">PERCENTAGE (%)</option>
                  <option value="FIXED_AMOUNT">FIXED_AMOUNT (VND)</option>
                  <option value="FREE_SHIPPING">FREE_SHIPPING (VND)</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-[11px] uppercase tracking-[0.12em] text-muted">
                Tên chương trình
              </label>
              <input
                type="text"
                required
                minLength={3}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ưu đãi Flagship mùa lễ hội"
                className="mt-1 w-full border border-line bg-surface px-3 py-2 text-xs text-ink"
              />
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] uppercase tracking-[0.12em] text-muted">
                  Giá trị giảm
                </label>
                <input
                  type="number"
                  required
                  min={1}
                  value={discountValue}
                  onChange={(e) => setDiscountValue(e.target.value)}
                  className="mt-1 w-full border border-line bg-surface px-3 py-2 font-mono text-xs tabular-nums text-ink"
                />
              </div>
              <div>
                <label className="block text-[11px] uppercase tracking-[0.12em] text-muted">
                  Giảm tối đa (VND)
                </label>
                <input
                  type="number"
                  disabled={discountType !== 'PERCENTAGE'}
                  value={maxDiscountAmount}
                  onChange={(e) => setMaxDiscountAmount(e.target.value)}
                  className="mt-1 w-full border border-line bg-surface px-3 py-2 font-mono text-xs tabular-nums text-ink disabled:opacity-50"
                />
              </div>
              <div>
                <label className="block text-[11px] uppercase tracking-[0.12em] text-muted">
                  Đơn tối thiểu
                </label>
                <input
                  type="number"
                  min={0}
                  value={minOrderAmount}
                  onChange={(e) => setMinOrderAmount(e.target.value)}
                  className="mt-1 w-full border border-line bg-surface px-3 py-2 font-mono text-xs tabular-nums text-ink"
                />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] uppercase tracking-[0.12em] text-muted">
                  Tổng lượt dùng
                </label>
                <input
                  type="number"
                  min={1}
                  value={maxUses}
                  onChange={(e) => setMaxUses(e.target.value)}
                  className="mt-1 w-full border border-line bg-surface px-3 py-2 font-mono text-xs tabular-nums text-ink"
                />
              </div>
              <div>
                <label className="block text-[11px] uppercase tracking-[0.12em] text-muted">
                  Bắt đầu
                </label>
                <input
                  type="datetime-local"
                  required
                  value={startsAt}
                  onChange={(e) => setStartsAt(e.target.value)}
                  className="mt-1 w-full border border-line bg-surface px-2 py-2 font-mono text-[11px] text-ink"
                />
              </div>
              <div>
                <label className="block text-[11px] uppercase tracking-[0.12em] text-muted">
                  Kết thúc
                </label>
                <input
                  type="datetime-local"
                  required
                  value={endsAt}
                  onChange={(e) => setEndsAt(e.target.value)}
                  className="mt-1 w-full border border-line bg-surface px-2 py-2 font-mono text-[11px] text-ink"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="border border-line bg-bg px-4 py-2 text-xs uppercase tracking-[0.12em] text-ink"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={creating}
                className="border border-ink bg-ink px-4 py-2 text-xs uppercase tracking-[0.12em] text-on-ink"
              >
                {creating ? 'Đang tạo...' : 'Tạo Coupon'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
