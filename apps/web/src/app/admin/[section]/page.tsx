'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';

export default function AdminFallbackSectionPage() {
  const params = useParams<{ section: string }>();
  const section = params?.section ?? '';

  return (
    <div className="border border-line bg-surface p-8">
      <p className="text-[11px] uppercase tracking-[0.18em] text-muted">
        FAWN ADMIN 2026 · ĐIỀU HƯỚNG
      </p>
      <h1 className="mt-2 font-headline text-2xl font-medium text-ink">
        Không tìm thấy phân hệ &ldquo;{section}&rdquo;
      </h1>
      <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted">
        Đường dẫn quản trị không tồn tại hoặc không thuộc danh sách phân hệ hiện hành. Vui lòng chọn phân hệ từ thanh điều hướng bên trái.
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
