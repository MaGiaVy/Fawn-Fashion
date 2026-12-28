'use client';

import { useCallback, useEffect, useState } from 'react';
import { useAdminAuth } from '@/components/admin/AdminShell';
import { formatVnd } from '@/lib/admin-api';
import {
  approveAdminReturn,
  confirmCodPayment,
  createAdminRefund,
  fetchAdminPayments,
  fetchAdminReturns,
  generateClientUuidV4,
  receiveInspectAdminReturn,
  reconcileZaloPayPayment,
  rejectAdminReturn,
  type AdminPayment,
  type AdminReturnRequest,
} from '@/lib/admin-ops-api';

export default function AdminReturnsAndPaymentsPage() {
  const { can } = useAdminAuth();
  const [tab, setTab] = useState<'returns' | 'payments'>(
    can('returns.read') ? 'returns' : 'payments',
  );

  const [returns, setReturns] = useState<AdminReturnRequest[]>([]);
  const [payments, setPayments] = useState<AdminPayment[]>([]);
  const [returnStatusFilter, setReturnStatusFilter] = useState('');
  const [paymentMethodFilter, setPaymentMethodFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Return modals
  const [rejectTarget, setRejectTarget] = useState<AdminReturnRequest | null>(
    null,
  );
  const [rejectReason, setRejectReason] = useState('');

  const [inspectTarget, setInspectTarget] = useState<{
    req: AdminReturnRequest;
    rows: Array<{
      return_item_id: string;
      sku: string;
      return_qty: number;
      resellable_qty: number;
      damaged_qty: number;
    }>;
  } | null>(null);
  const [inspectNote, setInspectNote] = useState('');

  // Refund modal (with Idempotency-Key)
  const [refundTarget, setRefundTarget] = useState<AdminPayment | null>(null);
  const [refundReturnRequestId, setRefundReturnRequestId] = useState<
    string | null
  >(null);
  const [refundAmount, setRefundAmount] = useState('');
  const [refundChannel, setRefundChannel] = useState<
    'ZALOPAY_API' | 'MANUAL_BANK_TRANSFER'
  >('MANUAL_BANK_TRANSFER');
  const [refundReason, setRefundReason] = useState('');
  const [refundBankRef, setRefundBankRef] = useState('');
  const [refundIdemKey, setRefundIdemKey] = useState('');

  const loadReturns = useCallback(async () => {
    if (!can('returns.read')) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAdminReturns({
        status: returnStatusFilter || undefined,
        page: 1,
        limit: 40,
      });
      setReturns(res.items);
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : 'Không thể tải danh sách yêu cầu trả hàng.',
      );
    } finally {
      setLoading(false);
    }
  }, [can, returnStatusFilter]);

  const loadPayments = useCallback(async () => {
    if (!can('payments.read')) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAdminPayments({
        method: paymentMethodFilter || undefined,
        page: 1,
        limit: 40,
      });
      setPayments(res.items);
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : 'Không thể tải danh sách thanh toán.',
      );
    } finally {
      setLoading(false);
    }
  }, [can, paymentMethodFilter]);

  useEffect(() => {
    if (tab === 'returns') {
      void loadReturns();
    } else {
      void loadPayments();
    }
  }, [tab, loadReturns, loadPayments]);

  const handleApproveReturn = async (req: AdminReturnRequest) => {
    setBusyId(req.id);
    setError(null);
    setFeedback(null);
    try {
      await approveAdminReturn(req.id);
      setFeedback(`Đã duyệt yêu cầu trả hàng ${req.return_code}.`);
      await loadReturns();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Duyệt trả hàng thất bại.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRejectReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectTarget) return;
    if (rejectReason.trim().length < 10) {
      setError('Lý do từ chối yêu cầu trả hàng tối thiểu 10 ký tự.');
      return;
    }
    setBusyId(rejectTarget.id);
    setError(null);
    setFeedback(null);
    try {
      await rejectAdminReturn(rejectTarget.id, rejectReason.trim());
      setFeedback(`Đã từ chối yêu cầu trả hàng ${rejectTarget.return_code}.`);
      setRejectTarget(null);
      setRejectReason('');
      await loadReturns();
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Từ chối trả hàng thất bại.',
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleInspectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inspectTarget) return;
    for (const row of inspectTarget.rows) {
      if (row.resellable_qty + row.damaged_qty !== row.return_qty) {
        setError(
          `SKU ${row.sku}: RESELLABLE + DAMAGED phải bằng ${row.return_qty}.`,
        );
        return;
      }
    }
    setBusyId(inspectTarget.req.id);
    setError(null);
    setFeedback(null);
    try {
      await receiveInspectAdminReturn(inspectTarget.req.id, {
        items: inspectTarget.rows.map((r) => ({
          return_item_id: r.return_item_id,
          resellable_qty: r.resellable_qty,
          damaged_qty: r.damaged_qty,
        })),
        note: inspectNote.trim() || undefined,
      });
      setFeedback(
        `Đã kiểm định hoàn tất ${inspectTarget.req.return_code} và chuyển trạng thái chờ hoàn tiền.`,
      );
      setInspectTarget(null);
      await loadReturns();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Kiểm định thất bại.');
    } finally {
      setBusyId(null);
    }
  };

  const handleReconcileZaloPay = async (p: AdminPayment) => {
    setBusyId(p.id);
    setError(null);
    setFeedback(null);
    try {
      await reconcileZaloPayPayment(p.id, 'Manual ZaloPay reconcile from Admin');
      setFeedback(`Đã đối soát ZaloPay cho đơn ${p.order_code}.`);
      await loadPayments();
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Đối soát ZaloPay thất bại.',
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmCod = async (p: AdminPayment) => {
    setBusyId(p.id);
    setError(null);
    setFeedback(null);
    try {
      await confirmCodPayment(p.id, 'Manual COD confirmation from Admin');
      setFeedback(`Đã xác nhận thu tiền COD cho đơn ${p.order_code}.`);
      await loadPayments();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Xác nhận COD thất bại.');
    } finally {
      setBusyId(null);
    }
  };

  const openRefundModal = (
    p: AdminPayment,
    returnReq?: AdminReturnRequest,
  ) => {
    const refundable = Math.max(0, p.amount - p.total_refunded_amount);
    const defaultAmount = returnReq
      ? Math.min(returnReq.calculated_refund_amount, refundable || returnReq.calculated_refund_amount)
      : refundable;
    setRefundTarget(p);
    setRefundReturnRequestId(returnReq?.id ?? null);
    setRefundAmount(String(defaultAmount));
    setRefundChannel(
      p.method === 'ZALOPAY' ? 'ZALOPAY_API' : 'MANUAL_BANK_TRANSFER',
    );
    setRefundReason(
      returnReq
        ? `Hoàn tiền pro-rata cho yêu cầu trả hàng ${returnReq.return_code}`
        : '',
    );
    setRefundBankRef('');
    setRefundIdemKey(generateClientUuidV4());
  };

  const openRefundForReturn = async (req: AdminReturnRequest) => {
    setBusyId(req.id);
    setError(null);
    try {
      let payment = payments.find((p) => p.order_id === req.order_id);
      if (!payment) {
        const res = await fetchAdminPayments({ page: 1, limit: 100 });
        setPayments(res.items);
        payment = res.items.find((p) => p.order_id === req.order_id);
      }
      if (!payment) {
        setError(
          `Không tìm thấy giao dịch thanh toán cho đơn ${req.order_code ?? req.order_id}.`,
        );
        return;
      }
      openRefundModal(payment, req);
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : 'Không thể tải giao dịch thanh toán để hoàn tiền.',
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleRefundSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!refundTarget) return;
    const amt = Number(refundAmount);
    if (!Number.isInteger(amt) || amt < 1000) {
      setError('Số tiền hoàn phải là số nguyên >= 1.000₫.');
      return;
    }
    if (refundReason.trim().length < 10) {
      setError('Lý do hoàn tiền bắt buộc tối thiểu 10 ký tự.');
      return;
    }
    setBusyId(refundTarget.id);
    setError(null);
    setFeedback(null);
    try {
      await createAdminRefund(
        {
          payment_id: refundTarget.id,
          return_request_id: refundReturnRequestId ?? undefined,
          refund_amount: amt,
          channel: refundChannel,
          reason: refundReason.trim(),
          bank_transfer_ref: refundBankRef.trim() || undefined,
        },
        refundIdemKey,
      );
      setFeedback(
        `Đã khởi tạo hoàn tiền ${formatVnd(amt)} cho đơn ${refundTarget.order_code} (Idempotency-Key: ${refundIdemKey}).`,
      );
      setRefundTarget(null);
      setRefundReturnRequestId(null);
      if (tab === 'returns') {
        await loadReturns();
      } else {
        await loadPayments();
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Hoàn tiền thất bại.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 border-b border-line pb-5 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="text-[11px] uppercase tracking-[0.18em] text-muted">
            FAWN ADMIN 2026 · HẬU MÃI & TÀI CHÍNH
          </p>
          <h1 className="mt-1 font-headline text-2xl font-medium tracking-tight text-ink">
            Trả hàng (7 ngày) & Thanh toán / Hoàn tiền
          </h1>
        </div>

        <div className="inline-flex border border-line bg-surface">
          {can('returns.read') && (
            <button
              type="button"
              onClick={() => setTab('returns')}
              className={`px-3.5 py-2 text-[11px] font-medium uppercase tracking-[0.12em] ${
                tab === 'returns' ? 'bg-ink text-on-ink' : 'text-ink hover:bg-bg'
              }`}
            >
              Yêu cầu Trả hàng
            </button>
          )}
          {can('payments.read') && (
            <button
              type="button"
              onClick={() => setTab('payments')}
              className={`px-3.5 py-2 text-[11px] font-medium uppercase tracking-[0.12em] ${
                tab === 'payments'
                  ? 'bg-ink text-on-ink'
                  : 'text-ink hover:bg-bg'
              }`}
            >
              Thanh toán & Hoàn tiền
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

      {tab === 'returns' ? (
        <div className="space-y-4">
          <div className="flex items-center gap-3 border border-line bg-surface p-4">
            <select
              value={returnStatusFilter}
              onChange={(e) => setReturnStatusFilter(e.target.value)}
              className="border border-line bg-bg px-3 py-2 text-xs text-ink"
            >
              <option value="">Tất cả trạng thái trả hàng</option>
              <option value="REQUESTED">REQUESTED (Chờ duyệt)</option>
              <option value="APPROVED">APPROVED (Đã duyệt)</option>
              <option value="RETURN_SHIPPING">RETURN_SHIPPING (Đang hoàn về)</option>
              <option value="ITEM_RECEIVED">ITEM_RECEIVED (Đã kiểm định)</option>
              <option value="REFUND_PENDING">REFUND_PENDING (Chờ hoàn tiền)</option>
              <option value="REFUNDED">REFUNDED (Đã hoàn tiền)</option>
              <option value="REJECTED">REJECTED (Từ chối)</option>
            </select>
            <button
              type="button"
              onClick={() => void loadReturns()}
              className="ml-auto border border-line bg-bg px-3 py-2 text-[11px] uppercase tracking-[0.12em] text-ink"
            >
              Tải lại
            </button>
          </div>

          <div className="overflow-x-auto border border-line bg-bg">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line bg-surface text-[10px] uppercase tracking-[0.14em] text-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">Mã trả hàng / Đơn</th>
                  <th className="px-4 py-3 font-medium">Lý do</th>
                  <th className="px-4 py-3 text-right font-medium">Tiền hoàn pro-rata</th>
                  <th className="px-4 py-3 font-medium">Trạng thái</th>
                  <th className="px-4 py-3 text-right font-medium">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {loading ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-muted">
                      Đang tải yêu cầu trả hàng...
                    </td>
                  </tr>
                ) : returns.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-muted">
                      Chưa có yêu cầu trả hàng nào.
                    </td>
                  </tr>
                ) : (
                  returns.map((req) => (
                    <tr key={req.id}>
                      <td className="px-4 py-3">
                        <p className="font-mono text-[11px] font-medium text-ink">
                          {req.return_code}
                        </p>
                        <p className="font-mono text-[10px] text-muted">
                          {req.order_code ?? req.order_id.slice(0, 12)}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-mono text-[11px] text-ink">
                          {req.reason_code}
                        </p>
                        <p className="max-w-xs truncate text-[11px] text-muted">
                          {req.description}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-medium tabular-nums text-ink">
                        {formatVnd(req.calculated_refund_amount)}
                      </td>
                      <td className="px-4 py-3 font-mono text-[10px] uppercase">
                        <span className="border border-line bg-surface px-2 py-0.5 text-ink">
                          {req.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex gap-1.5">
                          {can('returns.review') && req.status === 'REQUESTED' && (
                            <>
                              <button
                                type="button"
                                disabled={busyId === req.id}
                                onClick={() => void handleApproveReturn(req)}
                                className="border border-ink bg-ink px-2.5 py-1 text-[10px] uppercase tracking-[0.1em] text-on-ink"
                              >
                                Duyệt
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setRejectTarget(req);
                                  setRejectReason('');
                                }}
                                className="border border-line bg-bg px-2.5 py-1 text-[10px] uppercase tracking-[0.1em] text-muted hover:border-ink hover:text-ink"
                              >
                                Từ chối
                              </button>
                            </>
                          )}
                          {can('returns.inspect') &&
                            (req.status === 'APPROVED' ||
                              req.status === 'RETURN_SHIPPING') && (
                              <button
                                type="button"
                                onClick={() => {
                                  setInspectTarget({
                                    req,
                                    rows: req.items.map((it) => ({
                                      return_item_id: it.id,
                                      sku: it.sku_snapshot ?? it.id.slice(0, 8),
                                      return_qty: it.return_qty,
                                      resellable_qty: it.return_qty,
                                      damaged_qty: 0,
                                    })),
                                  });
                                  setInspectNote('');
                                }}
                                className="border border-ink bg-ink px-2.5 py-1 text-[10px] uppercase tracking-[0.1em] text-on-ink"
                              >
                                Kiểm định kho
                              </button>
                            )}
                          {can('payments.refund') &&
                            req.status === 'REFUND_PENDING' && (
                              <button
                                type="button"
                                disabled={busyId === req.id}
                                onClick={() => void openRefundForReturn(req)}
                                className="border border-ink bg-surface px-2.5 py-1 text-[10px] uppercase tracking-[0.1em] text-ink hover:bg-ink hover:text-on-ink"
                              >
                                Hoàn tiền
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
          <div className="flex items-center gap-3 border border-line bg-surface p-4">
            <select
              value={paymentMethodFilter}
              onChange={(e) => setPaymentMethodFilter(e.target.value)}
              className="border border-line bg-bg px-3 py-2 text-xs text-ink"
            >
              <option value="">Tất cả phương thức</option>
              <option value="ZALOPAY">ZALOPAY</option>
              <option value="COD">COD</option>
            </select>
            <button
              type="button"
              onClick={() => void loadPayments()}
              className="ml-auto border border-line bg-bg px-3 py-2 text-[11px] uppercase tracking-[0.12em] text-ink"
            >
              Tải lại giao dịch
            </button>
          </div>

          <div className="overflow-x-auto border border-line bg-bg">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line bg-surface text-[10px] uppercase tracking-[0.14em] text-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">Mã đơn / PTTT</th>
                  <th className="px-4 py-3 text-right font-medium">Số tiền</th>
                  <th className="px-4 py-3 text-right font-medium">Đã hoàn</th>
                  <th className="px-4 py-3 font-medium">Trạng thái</th>
                  <th className="px-4 py-3 font-medium">Đối soát</th>
                  <th className="px-4 py-3 text-right font-medium">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-muted">
                      Đang tải giao dịch thanh toán...
                    </td>
                  </tr>
                ) : payments.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-muted">
                      Chưa có giao dịch thanh toán nào.
                    </td>
                  </tr>
                ) : (
                  payments.map((p) => {
                    const refundable = p.amount - p.total_refunded_amount;
                    return (
                      <tr key={p.id}>
                        <td className="px-4 py-3">
                          <p className="font-mono text-[11px] font-medium text-ink">
                            {p.order_code}
                          </p>
                          <p className="font-mono text-[10px] text-muted">
                            {p.method} · ORD:{p.order_status}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-ink">
                          {formatVnd(p.amount)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-muted">
                          {formatVnd(p.total_refunded_amount)}
                        </td>
                        <td className="px-4 py-3 font-mono text-[10px]">
                          <span className="border border-line bg-surface px-2 py-0.5 text-ink">
                            {p.status}
                          </span>
                        </td>
                        <td className="px-4 py-3 font-mono text-[10px] text-muted">
                          {p.reconciliation_status}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex flex-wrap justify-end gap-1.5">
                            {can('payments.reconcile') &&
                              p.method === 'ZALOPAY' && (
                                <button
                                  type="button"
                                  disabled={busyId === p.id}
                                  onClick={() => void handleReconcileZaloPay(p)}
                                  className="border border-line bg-bg px-2.5 py-1 text-[10px] uppercase tracking-[0.1em] text-ink hover:border-ink"
                                >
                                  Đối soát ZaloPay
                                </button>
                              )}
                            {can('payments.reconcile') &&
                              p.method === 'COD' &&
                              p.status === 'UNPAID' && (
                                <button
                                  type="button"
                                  disabled={busyId === p.id}
                                  onClick={() => void handleConfirmCod(p)}
                                  className="border border-ink bg-ink px-2.5 py-1 text-[10px] uppercase tracking-[0.1em] text-on-ink"
                                >
                                  Xác nhận COD
                                </button>
                              )}
                            {can('payments.refund') &&
                              refundable >= 1000 &&
                              (p.status === 'PAID' ||
                                p.status === 'REFUND_PENDING' ||
                                p.status === 'PARTIALLY_REFUNDED') && (
                                <button
                                  type="button"
                                  onClick={() => openRefundModal(p)}
                                  className="border border-ink bg-surface px-2.5 py-1 text-[10px] uppercase tracking-[0.1em] text-ink hover:bg-ink hover:text-on-ink"
                                >
                                  Hoàn tiền
                                </button>
                              )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Modal: Reject Return */}
      {rejectTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleRejectReturn}
            className="w-full max-w-md border border-ink bg-bg p-6 space-y-4"
          >
            <h2 className="font-headline text-lg font-medium text-ink">
              Từ chối trả hàng — {rejectTarget.return_code}
            </h2>
            <textarea
              rows={3}
              required
              minLength={10}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Nhập lý do từ chối (tối thiểu 10 ký tự)..."
              className="w-full border border-line bg-surface px-3 py-2 text-xs text-ink"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="border border-line bg-bg px-4 py-2 text-xs uppercase tracking-[0.12em] text-ink"
              >
                Đóng
              </button>
              <button
                type="submit"
                className="border border-ink bg-ink px-4 py-2 text-xs uppercase tracking-[0.12em] text-on-ink"
              >
                Xác nhận từ chối
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Receive & Inspect Return (RESELLABLE / DAMAGED) */}
      {inspectTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleInspectSubmit}
            className="w-full max-w-lg border border-ink bg-bg p-6 space-y-4"
          >
            <h2 className="font-headline text-lg font-medium text-ink">
              Kiểm định hàng hoàn — {inspectTarget.req.return_code}
            </h2>
            <div className="space-y-3">
              {inspectTarget.rows.map((row, idx) => (
                <div
                  key={row.return_item_id}
                  className="grid grid-cols-3 items-center gap-3 border border-line bg-surface p-3 text-xs"
                >
                  <div>
                    <p className="font-mono font-medium text-ink">{row.sku}</p>
                    <p className="text-[11px] text-muted">
                      SL trả: {row.return_qty}
                    </p>
                  </div>
                  <label className="text-[11px] text-muted">
                    RESELLABLE (Cộng kho)
                    <input
                      type="number"
                      min={0}
                      max={row.return_qty}
                      value={row.resellable_qty}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setInspectTarget((prev) =>
                          prev
                            ? {
                                ...prev,
                                rows: prev.rows.map((r, i) =>
                                  i === idx
                                    ? {
                                        ...r,
                                        resellable_qty: val,
                                        damaged_qty: Math.max(
                                          0,
                                          r.return_qty - val,
                                        ),
                                      }
                                    : r,
                                ),
                              }
                            : null,
                        );
                      }}
                      className="mt-1 w-full border border-line bg-bg px-2 py-1 font-mono tabular-nums text-ink"
                    />
                  </label>
                  <label className="text-[11px] text-muted">
                    DAMAGED (Không cộng)
                    <input
                      type="number"
                      min={0}
                      max={row.return_qty}
                      value={row.damaged_qty}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setInspectTarget((prev) =>
                          prev
                            ? {
                                ...prev,
                                rows: prev.rows.map((r, i) =>
                                  i === idx ? { ...r, damaged_qty: val } : r,
                                ),
                              }
                            : null,
                        );
                      }}
                      className="mt-1 w-full border border-line bg-bg px-2 py-1 font-mono tabular-nums text-ink"
                    />
                  </label>
                </div>
              ))}
            </div>
            <input
              type="text"
              value={inspectNote}
              onChange={(e) => setInspectNote(e.target.value)}
              placeholder="Ghi chú kiểm định (tùy chọn)"
              className="w-full border border-line bg-surface px-3 py-2 text-xs text-ink"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setInspectTarget(null)}
                className="border border-line bg-bg px-4 py-2 text-xs uppercase tracking-[0.12em] text-ink"
              >
                Đóng
              </button>
              <button
                type="submit"
                className="border border-ink bg-ink px-4 py-2 text-xs uppercase tracking-[0.12em] text-on-ink"
              >
                Xác nhận kiểm định
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Refund with Idempotency-Key */}
      {refundTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleRefundSubmit}
            className="w-full max-w-md border border-ink bg-bg p-6 space-y-4"
          >
            <h2 className="font-headline text-lg font-medium text-ink">
              Hoàn tiền — {refundTarget.order_code}
            </h2>
            <p className="font-mono text-[10px] text-muted break-all">
              Idempotency-Key: {refundIdemKey}
              {refundReturnRequestId
                ? ` · return_request_id: ${refundReturnRequestId}`
                : ''}
            </p>
            <div>
              <label className="block text-[11px] uppercase tracking-[0.12em] text-muted">
                Số tiền hoàn (VND)
              </label>
              <input
                type="number"
                min={1000}
                value={refundAmount}
                onChange={(e) => setRefundAmount(e.target.value)}
                required
                className="mt-1 w-full border border-line bg-surface px-3 py-2 font-mono text-xs tabular-nums text-ink"
              />
            </div>
            <div>
              <label className="block text-[11px] uppercase tracking-[0.12em] text-muted">
                Kênh hoàn tiền
              </label>
              <select
                value={refundChannel}
                onChange={(e) =>
                  setRefundChannel(
                    e.target.value as 'ZALOPAY_API' | 'MANUAL_BANK_TRANSFER',
                  )
                }
                className="mt-1 w-full border border-line bg-surface px-3 py-2 text-xs text-ink"
              >
                <option value="MANUAL_BANK_TRANSFER">
                  Chuyển khoản thủ công (MANUAL_BANK_TRANSFER)
                </option>
                <option value="ZALOPAY_API">ZaloPay Refund API</option>
              </select>
            </div>
            {refundChannel === 'MANUAL_BANK_TRANSFER' && (
              <div>
                <label className="block text-[11px] uppercase tracking-[0.12em] text-muted">
                  Mã giao dịch chuyển khoản
                </label>
                <input
                  type="text"
                  value={refundBankRef}
                  onChange={(e) => setRefundBankRef(e.target.value)}
                  placeholder="VCB261228..."
                  className="mt-1 w-full border border-line bg-surface px-3 py-2 font-mono text-xs text-ink"
                />
              </div>
            )}
            <div>
              <label className="block text-[11px] uppercase tracking-[0.12em] text-muted">
                Lý do hoàn tiền (tối thiểu 10 ký tự)
              </label>
              <textarea
                rows={3}
                required
                minLength={10}
                value={refundReason}
                onChange={(e) => setRefundReason(e.target.value)}
                className="mt-1 w-full border border-line bg-surface px-3 py-2 text-xs text-ink"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setRefundTarget(null);
                  setRefundReturnRequestId(null);
                }}
                className="border border-line bg-bg px-4 py-2 text-xs uppercase tracking-[0.12em] text-ink"
              >
                Đóng
              </button>
              <button
                type="submit"
                disabled={busyId === refundTarget.id}
                className="border border-ink bg-ink px-4 py-2 text-xs uppercase tracking-[0.12em] text-on-ink"
              >
                Xác nhận hoàn tiền
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
