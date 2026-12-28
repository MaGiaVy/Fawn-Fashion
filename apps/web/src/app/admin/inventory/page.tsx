'use client';

import { useCallback, useEffect, useState } from 'react';
import { useAdminAuth } from '@/components/admin/AdminShell';
import {
  fetchAdminInventory,
  fetchAdminInventoryTransactions,
  fetchAdminLowStock,
  patchAdminStockThreshold,
  postAdminStockAdjustment,
  postAdminStockIn,
  runAdminDueJobs,
  type AdminInventoryItem,
  type AdminInventoryTransaction,
} from '@/lib/admin-ops-api';

const REASON_OPTIONS = [
  { value: 'DATA_CORRECTION', label: 'Kiểm kê / Hiệu chỉnh số liệu' },
  { value: 'DAMAGED', label: 'Hàng lỗi / Hư hỏng' },
  { value: 'LOST', label: 'Thất thoát kho' },
  { value: 'FOUND', label: 'Tìm thấy hàng thừa' },
  { value: 'SAMPLE_GIFT', label: 'Xuất mẫu / Quà tặng' },
] as const;

type ReasonCode = (typeof REASON_OPTIONS)[number]['value'];

export default function AdminInventoryPage() {
  const { can } = useAdminAuth();
  const [tab, setTab] = useState<'stock' | 'ledger'>('stock');
  const [skuQuery, setSkuQuery] = useState('');
  const [stockFilter, setStockFilter] = useState<string>('');
  const [lowStockOnly, setLowStockOnly] = useState(false);

  const [items, setItems] = useState<AdminInventoryItem[]>([]);
  const [txs, setTxs] = useState<AdminInventoryTransaction[]>([]);
  const [txTypeFilter, setTxTypeFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sweeping, setSweeping] = useState(false);

  // Modals
  const [stockInTarget, setStockInTarget] = useState<AdminInventoryItem | null>(
    null,
  );
  const [stockInQty, setStockInQty] = useState('10');
  const [stockInRef, setStockInRef] = useState('');
  const [stockInNote, setStockInNote] = useState('');

  const [adjustTarget, setAdjustTarget] = useState<AdminInventoryItem | null>(
    null,
  );
  const [adjustDelta, setAdjustDelta] = useState('-1');
  const [adjustReason, setAdjustReason] = useState<ReasonCode>('DATA_CORRECTION');
  const [adjustNote, setAdjustNote] = useState('');

  const [thresholdTarget, setThresholdTarget] =
    useState<AdminInventoryItem | null>(null);
  const [thresholdVal, setThresholdVal] = useState('5');
  const [submitting, setSubmitting] = useState(false);

  const loadStock = useCallback(async () => {
    if (!can('inventory.read')) return;
    setLoading(true);
    setError(null);
    try {
      const res = lowStockOnly
        ? await fetchAdminLowStock({ page: 1, limit: 50 })
        : await fetchAdminInventory({
            sku: skuQuery.trim() || undefined,
            stock_status: stockFilter || undefined,
            page: 1,
            limit: 50,
          });
      setItems(res.items);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Không thể tải tồn kho.');
    } finally {
      setLoading(false);
    }
  }, [can, lowStockOnly, skuQuery, stockFilter]);

  const loadLedger = useCallback(async () => {
    if (!can('inventory.read')) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAdminInventoryTransactions({
        type: txTypeFilter || undefined,
        page: 1,
        limit: 50,
      });
      setTxs(res.items);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Không thể tải sổ cái kho.',
      );
    } finally {
      setLoading(false);
    }
  }, [can, txTypeFilter]);

  useEffect(() => {
    if (tab === 'stock') {
      void loadStock();
    } else {
      void loadLedger();
    }
  }, [tab, loadStock, loadLedger]);

  const handleRunSweep = async () => {
    setSweeping(true);
    setFeedback(null);
    setError(null);
    try {
      const res = await runAdminDueJobs(100);
      setFeedback(
        `Đã quét giữ hàng 15p: giải phóng ${res.expired_reservations_released} reservation (${res.released_qty_total} sp) từ ${res.expired_orders_swept} đơn hết hạn, xử lý ${res.queued_jobs_processed} job nền.`,
      );
      await loadStock();
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Không thể chạy sweep giữ hàng.',
      );
    } finally {
      setSweeping(false);
    }
  };

  const handleStockInSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stockInTarget) return;
    const qty = Number(stockInQty);
    if (!Number.isInteger(qty) || qty < 1) {
      setError('Số lượng nhập kho phải là số nguyên >= 1.');
      return;
    }
    setSubmitting(true);
    setError(null);
    setFeedback(null);
    try {
      await postAdminStockIn({
        reference_code: stockInRef.trim() || undefined,
        note: stockInNote.trim() || undefined,
        items: [
          {
            sku_id: stockInTarget.sku_id,
            qty,
            expected_version: stockInTarget.version,
          },
        ],
      });
      setFeedback(
        `Đã nhập +${qty} sản phẩm cho SKU ${stockInTarget.sku} (version ${stockInTarget.version} -> ${stockInTarget.version + 1}).`,
      );
      setStockInTarget(null);
      setStockInRef('');
      setStockInNote('');
      await loadStock();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Nhập kho thất bại.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAdjustSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustTarget) return;
    const delta = Number(adjustDelta);
    if (!Number.isInteger(delta) || delta === 0) {
      setError('Chênh lệch điều chỉnh (delta_qty) phải là số nguyên khác 0.');
      return;
    }
    if (adjustNote.trim().length < 5) {
      setError('Ghi chú điều chỉnh kho tối thiểu 5 ký tự.');
      return;
    }
    setSubmitting(true);
    setError(null);
    setFeedback(null);
    try {
      await postAdminStockAdjustment({
        sku_id: adjustTarget.sku_id,
        delta_qty: delta,
        reason_code: adjustReason,
        note: adjustNote.trim(),
        expected_version: adjustTarget.version,
      });
      setFeedback(
        `Đã điều chỉnh ${delta > 0 ? `+${delta}` : delta} cho SKU ${adjustTarget.sku} với Optimistic Lock v${adjustTarget.version}.`,
      );
      setAdjustTarget(null);
      setAdjustNote('');
      await loadStock();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Điều chỉnh kho thất bại.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleThresholdSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!thresholdTarget) return;
    const val = Number(thresholdVal);
    if (!Number.isInteger(val) || val < 0) {
      setError('Ngưỡng cảnh báo phải là số nguyên >= 0.');
      return;
    }
    setSubmitting(true);
    setError(null);
    setFeedback(null);
    try {
      await patchAdminStockThreshold(thresholdTarget.id, {
        low_stock_threshold: val,
        expected_version: thresholdTarget.version,
      });
      setFeedback(
        `Đã cập nhật ngưỡng cảnh báo SKU ${thresholdTarget.sku} thành ${val}.`,
      );
      setThresholdTarget(null);
      await loadStock();
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Không thể cập nhật ngưỡng.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (!can('inventory.read')) {
    return (
      <div className="border border-line bg-surface p-8 text-xs text-muted">
        Tài khoản hiện tại không có quyền xem dữ liệu kho hàng (`inventory.read`).
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 border-b border-line pb-5 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="text-[11px] uppercase tracking-[0.18em] text-muted">
            FAWN ADMIN 2026 · KHO HÀNG & SỔ CÁI
          </p>
          <h1 className="mt-1 font-headline text-2xl font-medium tracking-tight text-ink">
            Quản lý Tồn kho & Giữ hàng 15 phút
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex border border-line bg-surface">
            <button
              type="button"
              onClick={() => setTab('stock')}
              className={`px-3.5 py-2 text-[11px] font-medium uppercase tracking-[0.12em] ${
                tab === 'stock' ? 'bg-ink text-on-ink' : 'text-ink hover:bg-bg'
              }`}
            >
              Tồn kho theo SKU
            </button>
            <button
              type="button"
              onClick={() => setTab('ledger')}
              className={`px-3.5 py-2 text-[11px] font-medium uppercase tracking-[0.12em] ${
                tab === 'ledger' ? 'bg-ink text-on-ink' : 'text-ink hover:bg-bg'
              }`}
            >
              Sổ cái bất biến
            </button>
          </div>

          {can('system.jobs.manage') && (
            <button
              type="button"
              onClick={handleRunSweep}
              disabled={sweeping}
              className="border border-ink bg-ink px-4 py-2 text-[11px] font-medium uppercase tracking-[0.14em] text-on-ink hover:bg-muted disabled:opacity-50"
            >
              {sweeping ? 'Đang quét...' : 'Quét giữ hàng 15p'}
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

      {tab === 'stock' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3 border border-line bg-surface p-4">
            <input
              type="text"
              value={skuQuery}
              onChange={(e) => setSkuQuery(e.target.value)}
              placeholder="Tìm theo mã SKU..."
              disabled={lowStockOnly}
              className="w-56 border border-line bg-bg px-3 py-2 text-xs text-ink focus:border-ink focus:outline-none disabled:opacity-50"
            />
            <select
              value={stockFilter}
              onChange={(e) => setStockFilter(e.target.value)}
              disabled={lowStockOnly}
              className="border border-line bg-bg px-3 py-2 text-xs text-ink focus:border-ink focus:outline-none disabled:opacity-50"
            >
              <option value="">Tất cả trạng thái</option>
              <option value="IN_STOCK">Còn hàng (IN_STOCK)</option>
              <option value="LOW_STOCK">Sắp hết (LOW_STOCK)</option>
              <option value="OUT_OF_STOCK">Hết hàng (OUT_OF_STOCK)</option>
            </select>
            <label className="inline-flex items-center gap-2 text-xs text-ink">
              <input
                type="checkbox"
                checked={lowStockOnly}
                onChange={(e) => setLowStockOnly(e.target.checked)}
              />
              Chỉ lọc cảnh báo tồn thấp (SQL Low-Stock)
            </label>
            <button
              type="button"
              onClick={() => void loadStock()}
              className="ml-auto border border-line bg-bg px-3 py-2 text-[11px] uppercase tracking-[0.12em] text-ink hover:border-ink"
            >
              Tải lại
            </button>
          </div>

          <div className="overflow-x-auto border border-line bg-bg">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line bg-surface text-[10px] uppercase tracking-[0.14em] text-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">SKU</th>
                  <th className="px-4 py-3 font-medium">Sản phẩm / Biến thể</th>
                  <th className="px-4 py-3 text-right font-medium">On-hand</th>
                  <th className="px-4 py-3 text-right font-medium">Reserved</th>
                  <th className="px-4 py-3 text-right font-medium">Available</th>
                  <th className="px-4 py-3 text-right font-medium">Ngưỡng</th>
                  <th className="px-4 py-3 text-right font-medium">Version</th>
                  <th className="px-4 py-3 font-medium">Trạng thái</th>
                  {can('inventory.manage') && (
                    <th className="px-4 py-3 text-right font-medium">Thao tác</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {loading ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-8 text-center text-muted">
                      Đang tải danh sách tồn kho...
                    </td>
                  </tr>
                ) : items.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-8 text-center text-muted">
                      Không có bản ghi tồn kho phù hợp.
                    </td>
                  </tr>
                ) : (
                  items.map((item) => (
                    <tr key={item.id} className="hover:bg-surface/60">
                      <td className="px-4 py-3 font-mono text-[11px] font-medium text-ink">
                        {item.sku}
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-medium text-ink">{item.product.name}</p>
                        <p className="text-[11px] text-muted">
                          {item.variant_label}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-ink">
                        {item.on_hand_qty}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-muted">
                        {item.reserved_qty}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-medium tabular-nums text-ink">
                        {item.available_qty}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-muted">
                        {item.low_stock_threshold}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-muted">
                        v{item.version}
                      </td>
                      <td className="px-4 py-3 font-mono text-[10px] uppercase">
                        <span
                          className={`border px-2 py-0.5 ${
                            item.stock_status === 'IN_STOCK'
                              ? 'border-line bg-surface text-ink'
                              : 'border-ink bg-ink text-on-ink'
                          }`}
                        >
                          {item.stock_status}
                        </span>
                      </td>
                      {can('inventory.manage') && (
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setStockInTarget(item);
                                setStockInQty('10');
                              }}
                              className="border border-ink bg-ink px-2.5 py-1 text-[10px] uppercase tracking-[0.1em] text-on-ink"
                            >
                              Nhập kho
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setAdjustTarget(item);
                                setAdjustDelta('-1');
                                setAdjustNote('');
                              }}
                              className="border border-line bg-bg px-2.5 py-1 text-[10px] uppercase tracking-[0.1em] text-ink hover:border-ink"
                            >
                              Điều chỉnh
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setThresholdTarget(item);
                                setThresholdVal(String(item.low_stock_threshold));
                              }}
                              className="border border-line bg-bg px-2.5 py-1 text-[10px] uppercase tracking-[0.1em] text-muted hover:border-ink hover:text-ink"
                            >
                              Ngưỡng
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex items-center gap-3 border border-line bg-surface p-4">
            <select
              value={txTypeFilter}
              onChange={(e) => setTxTypeFilter(e.target.value)}
              className="border border-line bg-bg px-3 py-2 text-xs text-ink focus:border-ink focus:outline-none"
            >
              <option value="">Tất cả loại giao dịch</option>
              <option value="STOCK_IN">STOCK_IN (Nhập kho)</option>
              <option value="RESERVE">RESERVE (Giữ hàng 15p)</option>
              <option value="RELEASE_EXPIRED">RELEASE_EXPIRED (Giải phóng quá hạn)</option>
              <option value="RELEASE_CANCELLED">RELEASE_CANCELLED (Hủy đơn)</option>
              <option value="STOCK_OUT">STOCK_OUT (Xuất kho)</option>
              <option value="RETURN_RESTOCK">RETURN_RESTOCK (Nhập lại hàng hoàn)</option>
              <option value="ADJUSTMENT">ADJUSTMENT (Điều chỉnh thủ công)</option>
            </select>
            <button
              type="button"
              onClick={() => void loadLedger()}
              className="ml-auto border border-line bg-bg px-3 py-2 text-[11px] uppercase tracking-[0.12em] text-ink hover:border-ink"
            >
              Tải lại sổ cái
            </button>
          </div>

          <div className="overflow-x-auto border border-line bg-bg">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line bg-surface text-[10px] uppercase tracking-[0.14em] text-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">Thời gian</th>
                  <th className="px-4 py-3 font-medium">SKU</th>
                  <th className="px-4 py-3 font-medium">Loại</th>
                  <th className="px-4 py-3 text-right font-medium">Biến động</th>
                  <th className="px-4 py-3 text-right font-medium">On-hand</th>
                  <th className="px-4 py-3 text-right font-medium">Reserved</th>
                  <th className="px-4 py-3 font-medium">Lý do / Ghi chú</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {loading ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-muted">
                      Đang tải sổ cái kho...
                    </td>
                  </tr>
                ) : txs.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-muted">
                      Chưa có giao dịch kho nào.
                    </td>
                  </tr>
                ) : (
                  txs.map((tx) => (
                    <tr key={tx.id}>
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-[11px] tabular-nums text-muted">
                        {new Date(tx.created_at).toLocaleString('vi-VN')}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-ink">
                        {tx.sku}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-ink">
                        {tx.type}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-medium tabular-nums text-ink">
                        {tx.qty_change > 0 ? `+${tx.qty_change}` : tx.qty_change}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-muted">
                        {tx.on_hand_before} → {tx.on_hand_after}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-muted">
                        {tx.reserved_before} → {tx.reserved_after}
                      </td>
                      <td className="px-4 py-3 text-xs text-muted">
                        {tx.reason_code ? `[${tx.reason_code}] ` : ''}
                        {tx.note ?? tx.reference_code ?? '—'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Modal: Stock-In */}
      {stockInTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleStockInSubmit}
            className="w-full max-w-md border border-ink bg-bg p-6 space-y-4"
          >
            <h2 className="font-headline text-lg font-medium text-ink">
              Nhập kho — {stockInTarget.sku}
            </h2>
            <p className="font-mono text-[11px] text-muted">
              expected_version: {stockInTarget.version} · On-hand hiện tại:{' '}
              {stockInTarget.on_hand_qty}
            </p>
            <div>
              <label className="block text-[11px] uppercase tracking-[0.12em] text-muted">
                Số lượng nhập
              </label>
              <input
                type="number"
                min={1}
                max={100000}
                value={stockInQty}
                onChange={(e) => setStockInQty(e.target.value)}
                required
                className="mt-1 w-full border border-line bg-surface px-3 py-2 font-mono text-xs tabular-nums text-ink focus:border-ink focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] uppercase tracking-[0.12em] text-muted">
                Mã phiếu tham chiếu (tùy chọn)
              </label>
              <input
                type="text"
                value={stockInRef}
                onChange={(e) => setStockInRef(e.target.value)}
                placeholder="PNK-2026-001"
                className="mt-1 w-full border border-line bg-surface px-3 py-2 text-xs text-ink focus:border-ink focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] uppercase tracking-[0.12em] text-muted">
                Ghi chú
              </label>
              <input
                type="text"
                value={stockInNote}
                onChange={(e) => setStockInNote(e.target.value)}
                className="mt-1 w-full border border-line bg-surface px-3 py-2 text-xs text-ink focus:border-ink focus:outline-none"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setStockInTarget(null)}
                className="border border-line bg-bg px-4 py-2 text-xs uppercase tracking-[0.12em] text-ink"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="border border-ink bg-ink px-4 py-2 text-xs uppercase tracking-[0.12em] text-on-ink disabled:opacity-50"
              >
                {submitting ? 'Đang lưu...' : 'Xác nhận nhập'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Adjustment */}
      {adjustTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleAdjustSubmit}
            className="w-full max-w-md border border-ink bg-bg p-6 space-y-4"
          >
            <h2 className="font-headline text-lg font-medium text-ink">
              Điều chỉnh tồn kho — {adjustTarget.sku}
            </h2>
            <p className="font-mono text-[11px] text-muted">
              expected_version: {adjustTarget.version} · On-hand:{' '}
              {adjustTarget.on_hand_qty} · Reserved: {adjustTarget.reserved_qty}
            </p>
            <div>
              <label className="block text-[11px] uppercase tracking-[0.12em] text-muted">
                Chênh lệch (delta_qty, âm hoặc dương)
              </label>
              <input
                type="number"
                value={adjustDelta}
                onChange={(e) => setAdjustDelta(e.target.value)}
                required
                className="mt-1 w-full border border-line bg-surface px-3 py-2 font-mono text-xs tabular-nums text-ink focus:border-ink focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] uppercase tracking-[0.12em] text-muted">
                Lý do nghiệp vụ
              </label>
              <select
                value={adjustReason}
                onChange={(e) => setAdjustReason(e.target.value as ReasonCode)}
                className="mt-1 w-full border border-line bg-surface px-3 py-2 text-xs text-ink focus:border-ink focus:outline-none"
              >
                {REASON_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] uppercase tracking-[0.12em] text-muted">
                Ghi chú kiểm kê (tối thiểu 5 ký tự)
              </label>
              <textarea
                rows={3}
                value={adjustNote}
                onChange={(e) => setAdjustNote(e.target.value)}
                required
                minLength={5}
                className="mt-1 w-full border border-line bg-surface px-3 py-2 text-xs text-ink focus:border-ink focus:outline-none"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setAdjustTarget(null)}
                className="border border-line bg-bg px-4 py-2 text-xs uppercase tracking-[0.12em] text-ink"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="border border-ink bg-ink px-4 py-2 text-xs uppercase tracking-[0.12em] text-on-ink disabled:opacity-50"
              >
                {submitting ? 'Đang lưu...' : 'Xác nhận điều chỉnh'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Threshold */}
      {thresholdTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleThresholdSubmit}
            className="w-full max-w-sm border border-ink bg-bg p-6 space-y-4"
          >
            <h2 className="font-headline text-lg font-medium text-ink">
              Ngưỡng cảnh báo — {thresholdTarget.sku}
            </h2>
            <p className="font-mono text-[11px] text-muted">
              expected_version: {thresholdTarget.version}
            </p>
            <div>
              <label className="block text-[11px] uppercase tracking-[0.12em] text-muted">
                low_stock_threshold
              </label>
              <input
                type="number"
                min={0}
                max={10000}
                value={thresholdVal}
                onChange={(e) => setThresholdVal(e.target.value)}
                required
                className="mt-1 w-full border border-line bg-surface px-3 py-2 font-mono text-xs tabular-nums text-ink focus:border-ink focus:outline-none"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setThresholdTarget(null)}
                className="border border-line bg-bg px-4 py-2 text-xs uppercase tracking-[0.12em] text-ink"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="border border-ink bg-ink px-4 py-2 text-xs uppercase tracking-[0.12em] text-on-ink disabled:opacity-50"
              >
                Lưu ngưỡng
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
