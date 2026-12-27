'use client';

import { useCallback, useEffect, useState } from 'react';
import { useAdminAuth } from '@/components/admin/AdminShell';
import {
  exportAuditLogsCsv,
  fetchAuditLogs,
  type AuditLogEntry,
  type PaginationMeta,
} from '@/lib/admin-api';

const ENTITY_TYPES = [
  '',
  'USER',
  'ROLE',
  'PRODUCT',
  'PRODUCT_VARIANT',
  'CATEGORY',
  'BRAND',
  'ATTRIBUTE',
  'ORDER',
  'PAYMENT',
  'SHIPMENT',
  'RETURN_REQUEST',
  'REVIEW',
];

export default function AdminAuditLogsPage() {
  const { can } = useAdminAuth();
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [meta, setMeta] = useState<PaginationMeta | null>(null);
  const [entityType, setEntityType] = useState('');
  const [actionFilter, setActionFilter] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(1);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAuditLogs({
        entity_type: entityType || undefined,
        action: actionFilter || undefined,
        from_date: fromDate || undefined,
        to_date: toDate || undefined,
        page,
        limit: 20,
      });
      setLogs(res.items);
      setMeta(res.meta);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tải nhật ký Audit.');
    } finally {
      setLoading(false);
    }
  }, [entityType, actionFilter, fromDate, toDate, page]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleExport = async () => {
    setError(null);
    try {
      const csv = await exportAuditLogsCsv({
        entity_type: entityType || undefined,
        action: actionFilter || undefined,
        from_date: fromDate || undefined,
        to_date: toDate || undefined,
      });
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `fawn-audit-logs-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể xuất CSV.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-4">
        <div>
          <p className="text-[11px] uppercase tracking-[0.18em] text-muted">
            APPEND-ONLY · BẤT BIẾN (BEFORE / AFTER JSON)
          </p>
          <h1 className="mt-1 font-headline text-2xl font-medium text-ink">
            Nhật ký Audit Logs
          </h1>
        </div>
        {can('audit_logs.export') && (
          <button
            type="button"
            onClick={() => void handleExport()}
            className="bg-ink px-4 py-2 text-xs font-medium uppercase tracking-[0.14em] text-on-ink hover:bg-muted"
          >
            Xuất CSV
          </button>
        )}
      </div>

      {error && (
        <div className="border border-ink bg-surface px-4 py-3 text-xs font-medium text-ink">
          Lỗi: {error}
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 border border-line bg-surface p-4 md:grid-cols-5">
        <select
          value={entityType}
          onChange={(e) => {
            setEntityType(e.target.value);
            setPage(1);
          }}
          className="border border-line bg-bg px-3 py-2 text-xs text-ink"
        >
          {ENTITY_TYPES.map((t) => (
            <option key={t || 'ALL'} value={t}>
              {t || 'Tất cả đối tượng'}
            </option>
          ))}
        </select>
        <input
          type="text"
          value={actionFilter}
          onChange={(e) => {
            setActionFilter(e.target.value);
            setPage(1);
          }}
          placeholder="Lọc action (vd: USER_LOCKED)"
          className="border border-line bg-bg px-3 py-2 text-xs text-ink focus:border-ink focus:outline-none"
        />
        <input
          type="date"
          value={fromDate}
          onChange={(e) => {
            setFromDate(e.target.value);
            setPage(1);
          }}
          className="border border-line bg-bg px-3 py-2 text-xs text-ink"
        />
        <input
          type="date"
          value={toDate}
          onChange={(e) => {
            setToDate(e.target.value);
            setPage(1);
          }}
          className="border border-line bg-bg px-3 py-2 text-xs text-ink"
        />
        <button
          type="button"
          onClick={() => void load()}
          className="border border-ink bg-bg px-4 py-2 text-xs uppercase tracking-[0.14em] text-ink hover:bg-ink hover:text-on-ink"
        >
          Làm mới
        </button>
      </div>

      <div className="overflow-x-auto border border-line">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-line bg-surface text-[11px] uppercase tracking-[0.12em] text-muted">
            <tr>
              <th className="px-4 py-3 font-medium">Thời gian</th>
              <th className="px-4 py-3 font-medium">Nhân sự</th>
              <th className="px-4 py-3 font-medium">Hành động</th>
              <th className="px-4 py-3 font-medium">Đối tượng</th>
              <th className="px-4 py-3 font-medium">Before / After</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {loading ? (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-muted">
                  Đang tải nhật ký Audit...
                </td>
              </tr>
            ) : logs.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-muted">
                  Không có bản ghi nhật ký nào khớp điều kiện.
                </td>
              </tr>
            ) : (
              logs.map((log) => {
                const isExpanded = expandedId === log.id;
                return (
                  <tr key={log.id} className="align-top hover:bg-surface/40">
                    <td className="whitespace-nowrap px-4 py-3 font-mono text-[11px] text-muted">
                      {new Date(log.created_at).toLocaleString('vi-VN')}
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-medium text-ink">{log.actor_email ?? 'SYSTEM'}</p>
                      <p className="font-mono text-[10px] text-muted">{log.actor_role}</p>
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-ink">{log.action}</td>
                    <td className="px-4 py-3 font-mono text-[11px] text-muted">
                      {log.entity_type}
                      <span className="block text-[10px]">{log.entity_id}</span>
                    </td>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => setExpandedId(isExpanded ? null : log.id)}
                        className="border border-line px-2.5 py-1 text-[11px] uppercase tracking-[0.1em] text-ink hover:border-ink"
                      >
                        {isExpanded ? 'Thu gọn JSON' : 'Xem Before / After'}
                      </button>
                      {isExpanded && (
                        <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
                          <div className="border border-line bg-surface p-3">
                            <p className="mb-1 font-mono text-[10px] uppercase tracking-[0.14em] text-muted">
                              BEFORE (old_values)
                            </p>
                            <pre className="max-h-56 overflow-auto font-mono text-[11px] text-ink">
                              {JSON.stringify(log.old_values, null, 2)}
                            </pre>
                          </div>
                          <div className="border border-line bg-surface p-3">
                            <p className="mb-1 font-mono text-[10px] uppercase tracking-[0.14em] text-muted">
                              AFTER (new_values)
                            </p>
                            <pre className="max-h-56 overflow-auto font-mono text-[11px] text-ink">
                              {JSON.stringify(log.new_values, null, 2)}
                            </pre>
                          </div>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {meta && meta.total_pages > 1 && (
        <div className="flex items-center justify-between text-xs text-muted">
          <span>
            Trang {meta.page} / {meta.total_pages} ({meta.total_items} bản ghi)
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
    </div>
  );
}
