import type { Metadata } from 'next';
import {
  IBM_Plex_Mono,
  Lora,
  Oswald,
  Playfair_Display,
  Plus_Jakarta_Sans,
  Space_Grotesk,
} from 'next/font/google';
import type { ReactNode } from 'react';
import './globals.css';

const playfair = Playfair_Display({
  subsets: ['latin', 'vietnamese'],
  weight: ['400', '500', '600', '700', '900'],
  style: ['normal', 'italic'],
  display: 'swap',
  variable: '--font-playfair',
});

const lora = Lora({
  subsets: ['latin', 'vietnamese'],
  weight: ['400', '500', '600', '700'],
  style: ['normal', 'italic'],
  display: 'swap',
  variable: '--font-lora',
});

const oswald = Oswald({
  subsets: ['latin', 'vietnamese'],
  weight: ['400', '500', '700'],
  display: 'swap',
  variable: '--font-oswald',
});

const ibmPlexMono = IBM_Plex_Mono({
  subsets: ['latin', 'vietnamese'],
  weight: ['400', '500', '600', '700'],
  display: 'swap',
  variable: '--font-ibm-plex-mono',
});

const spaceGrotesk = Space_Grotesk({
  subsets: ['latin', 'vietnamese'],
  weight: ['400', '500', '700'],
  display: 'swap',
  variable: '--font-space-grotesk',
});

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ['latin', 'vietnamese'],
  weight: ['400', '500', '600', '700'],
  display: 'swap',
  variable: '--font-plus-jakarta-sans',
});

export const metadata: Metadata = {
  title: 'Fawn — Hai Thời Đại (1968 · Báo In ↔ 2026 · Flagship)',
  description:
    'Thương hiệu thời trang Việt Fawn — giao thoa giữa Nhật báo Sài Gòn 1968 và Flagship Tối giản 2026.',
  icons: {
    icon: '/images/fawn_logo_v7b_modern_2026.jpg',
  },
};

const fontVariables = [
  playfair.variable,
  lora.variable,
  oswald.variable,
  ibmPlexMono.variable,
  spaceGrotesk.variable,
  plusJakartaSans.variable,
].join(' ');

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="vi" className={fontVariables}>
      <body className="bg-bg text-ink font-sans antialiased">{children}</body>
    </html>
  );
}
