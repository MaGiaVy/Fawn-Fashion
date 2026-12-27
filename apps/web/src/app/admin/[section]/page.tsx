'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ADMIN_NAV_ITEMS } from '@/components/admin/admin-nav';

export default function AdminUpcomingSectionPage() {
  const params = useParams<{ section: string }>();
  const section = params?.section ?? '';
  const nav = ADMIN_NAV_ITEMS.find((item) => item.id === section);

  return (
    <div className="border border-line bg-surface p-8">
      <p className="text-[11px] uppercase tracking-[0.18em] text-muted">
        FAWN ADMIN 2026 · PHASE 11B (#14)
      </p>
      <h1 className="mt-2 font-headline text-2xl font-medium text-ink">
        {nav ? nav.label : 'Phân hệ vận hành'}
      </h1>
      <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted">
        Phân hệ này đã được gắn sẵn vào Sidebar RBAC & Command Palette (⌘K) và sẽ nối giao diện vận hành chi tiết trong Issue #14 (11B).
      </p>
      <div className="mt-6">
        <Link
          href="/admin"
          className="inline-flex border border-ink bg-ink px-4 py-2 text-xs uppercase tracking-[0.14em] text-on-ink"
        >
          Quay lại Tổng quan
        </Link>
      </div>
    </div>
  );
}
