'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useAdminAuth } from '@/components/admin/AdminShell';
import {
  fetchAdminCategories,
  fetchAdminProducts,
  fetchAdminUsers,
  fetchAuditLogs,
  type AuditLogEntry,
} from '@/lib/admin-api';

interface OverviewCounts {
  products: number | null;
  categories: number | null;
  staff: number | null;
  customers: number | null;
  auditLogs: number | null;
}

export default function AdminOverviewPage() {
  const { user, can } = useAdminAuth();
  const [counts, setCounts] = useState<OverviewCounts>({
    products: null,
    categories: null,
    staff: null,
    customers: null,
    auditLogs: null,
  });
  const [recentLogs, setRecentLogs] = useState<AuditLogEntry[]>([]);

  useEffect(() => {
    let active = true;
    const tasks: Promise<void>[] = [];

    if (can('catalog.read')) {
      tasks.push(
        fetchAdminProducts({ page: 1, limit: 1 })
          .then((res) => {
            if (active) setCounts((c) => ({ ...c, products: res.meta.total_items }));
          })
          .catch(() => undefined),
      );
      tasks.push(
        fetchAdminCategories()
          .then((tree) => {
            const countNodes = (nodes: typeof tree): number =>
              nodes.reduce((sum, n) => sum + 1 + countNodes(n.children ?? []), 0);
            if (active) setCounts((c) => ({ ...c, categories: countNodes(tree) }));
          })
          .catch(() => undefined),
      );
    }

    if (can('users.staff.read')) {
      tasks.push(
        fetchAdminUsers({ scope: 'staff', page: 1, limit: 1 })
          .then((res) => {
            if (active) setCounts((c) => ({ ...c, staff: res.meta.total_items }));
          })
          .catch(() => undefined),
      );
    }

    if (can('users.customer.read')) {
      tasks.push(
        fetchAdminUsers({ scope: 'customer', page: 1, limit: 1 })
          .then((res) => {
            if (active) setCounts((c) => ({ ...c, customers: res.meta.total_items }));
          })
          .catch(() => undefined),
      );
    }

    if (can('audit_logs.read')) {
      tasks.push(
        fetchAuditLogs({ page: 1, limit: 6 })
          .then((res) => {
            if (active) {
              setCounts((c) => ({ ...c, auditLogs: res.meta.total_items }));
              setRecentLogs(res.items);
            }
          })
          .catch(() => undefined),
      );
    }

    void Promise.all(tasks);
    return () => {
      active = false;
    };
  }, [can]);

  const cards = [
    { label: 'Sản phẩm', value: counts.products, href: '/admin/products', perm: 'catalog.read' },
    { label: 'Danh mục', value: counts.categories, href: '/admin/categories', perm: 'catalog.read' },
    { label: 'Nhân sự', value: counts.staff, href: '/admin/users', perm: 'users.staff.read' },
    { label: 'Khách hàng', value: counts.customers, href: '/admin/customers', perm: 'users.customer.read' },
    { label: 'Bản ghi Audit', value: counts.auditLogs, href: '/admin/audit-logs', perm: 'audit_logs.read' },
  ].filter((c) => can(c.perm));

  return (
    <div className="space-y-8">
      <div className="border-b border-line pb-5">
        <p className="text-[11px] uppercase tracking-[0.18em] text-muted">
          FAWN FLAGSHIP 2026 · BẢNG ĐIỀU KHIỂN
        </p>
        <h1 className="mt-1 font-headline text-2xl font-medium tracking-tight text-ink">
          Xin chào, {user.full_name}
        </h1>
        <p className="mt-1 text-sm text-muted">
          Vai trò hiện tại:{' '}
          <span className="font-mono text-xs text-ink">{user.roles.join(', ')}</span> · Nhấn{' '}
          <kbd className="border border-line bg-surface px-1.5 py-0.5 font-mono text-[11px] text-ink">
            ⌘K
          </kbd>{' '}
          để nhảy nhanh giữa các phân hệ.
        </p>
      </div>

      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {cards.map((card) => (
          <Link
            key={card.label}
            href={card.href}
            className="border border-line bg-surface p-5 transition-colors hover:border-ink"
          >
            <p className="text-[11px] uppercase tracking-[0.16em] text-muted">
              {card.label}
            </p>
            <p className="mt-3 font-mono text-3xl font-medium tabular-nums text-ink">
              {card.value === null ? '—' : card.value}
            </p>
          </Link>
        ))}
      </section>

      {can('audit_logs.read') && (
        <section className="border border-line bg-bg">
          <div className="flex items-center justify-between border-b border-line px-5 py-4">
            <h2 className="font-headline text-base font-medium text-ink">
              Nhật ký thao tác gần nhất
            </h2>
            <Link
              href="/admin/audit-logs"
              className="text-xs uppercase tracking-[0.14em] text-muted underline underline-offset-4 hover:text-ink"
            >
              Xem toàn bộ
            </Link>
          </div>
          {recentLogs.length === 0 ? (
            <p className="px-5 py-6 text-xs text-muted">Chưa có bản ghi nhật ký nào.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-line bg-surface text-[11px] uppercase tracking-[0.12em] text-muted">
                  <tr>
                    <th className="px-4 py-3 font-medium">Thời gian</th>
                    <th className="px-4 py-3 font-medium">Nhân sự</th>
                    <th className="px-4 py-3 font-medium">Hành động</th>
                    <th className="px-4 py-3 font-medium">Đối tượng</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {recentLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-surface/60">
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-[11px] text-muted">
                        {new Date(log.created_at).toLocaleString('vi-VN')}
                      </td>
                      <td className="px-4 py-3">
                        <span className="font-medium text-ink">{log.actor_email ?? 'SYSTEM'}</span>
                        <span className="ml-2 font-mono text-[10px] text-muted">
                          {log.actor_role}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-ink">{log.action}</td>
                      <td className="px-4 py-3 font-mono text-[11px] text-muted">
                        {log.entity_type} · {log.entity_id.slice(0, 14)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
