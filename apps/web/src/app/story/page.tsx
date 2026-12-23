import type { Metadata } from 'next';
import { ScrollWorldLanding } from '@/components/landing/ScrollWorldLanding';

export const metadata: Metadata = {
  title: 'Fawn — Giấc Mơ Hai Thời Đại (1968 · Báo In ↔ 2026 · Flagship)',
  description:
    'Hành trình thị giác từ Nhật báo Sài Gòn 1968 đến Flagship Tối giản 2026 của thương hiệu thời trang Fawn.',
};

export default function StoryLandingPage() {
  return <ScrollWorldLanding />;
}
