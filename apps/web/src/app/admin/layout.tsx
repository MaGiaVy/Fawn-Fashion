import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { AdminShell } from '@/components/admin/AdminShell';

export const metadata: Metadata = {
  title: 'Fawn Admin · 2026 Flagship',
  description: 'Bảng điều khiển quản trị Fawn — giao diện Quiet-Luxury 2026.',
};

export default function AdminLayout({ children }: { children: ReactNode }) {
  return <AdminShell>{children}</AdminShell>;
}
