'use client';

import { AnimatePresence, motion } from 'motion/react';
import { formatVnd } from '@/lib/storefront-data';
import { useStorefront } from './StorefrontProvider';

export function EraSwitcherDock() {
  const {
    era,
    summary,
    dockBumpSeq,
    inkStampSeq,
    cartDockRef,
    switchEra,
    setCartOpen,
  } = useStorefront();

  const isClassic = era === 'classic';

  return (
    <nav
      aria-label="Thanh chuyển thời đại và giỏ hàng Fawn"
      className="fixed bottom-4 left-1/2 z-50 flex max-w-[calc(100vw-16px)] -translate-x-1/2 items-stretch border border-ink bg-ink p-1 text-on-ink"
    >
      <button
        type="button"
        onClick={() => switchEra('classic')}
        aria-pressed={isClassic}
        className={`whitespace-nowrap px-3 py-2 font-label text-[11px] uppercase tracking-[0.12em] transition-colors sm:px-4 sm:text-label-md ${
          isClassic
            ? 'bg-primary text-on-primary'
            : 'bg-transparent text-on-ink/80 hover:text-on-ink'
        }`}
      >
        1968 · Báo In
      </button>

      <button
        type="button"
        onClick={() => switchEra('modern')}
        aria-pressed={!isClassic}
        className={`whitespace-nowrap px-3 py-2 font-label text-[11px] uppercase tracking-[0.12em] transition-colors sm:px-4 sm:text-label-md ${
          !isClassic
            ? 'bg-bg text-ink'
            : 'bg-transparent text-on-ink/80 hover:text-on-ink'
        }`}
      >
        2026 · Flagship
      </button>

      <div className="mx-1 w-px self-stretch bg-on-ink/20" aria-hidden="true" />

      {/* Boutique Cart Button: thin SVG bag + count badge + tabular-nums subtotal */}
      <motion.button
        ref={cartDockRef}
        key={dockBumpSeq}
        type="button"
        onClick={() => setCartOpen(true)}
        initial={dockBumpSeq > 0 ? { scale: 1 } : false}
        animate={dockBumpSeq > 0 ? { scale: [1, 1.09, 1] } : undefined}
        transition={{ duration: 0.36, ease: [0.22, 1.28, 0.36, 1] }}
        aria-label={`Mở giỏ hàng (${summary.totalQty} sản phẩm, tạm tính ${formatVnd(summary.subtotal)})`}
        className={`relative flex items-center gap-2 whitespace-nowrap px-3 py-2 transition-colors sm:px-3.5 ${
          isClassic
            ? 'bg-foam text-roast hover:bg-cream'
            : 'bg-surface text-ink hover:bg-bg'
        }`}
      >
        {/* 1968 crimson "+1" ink stamp flash on landing */}
        <AnimatePresence>
          {isClassic && inkStampSeq > 0 && (
            <motion.span
              key={`stamp-${inkStampSeq}`}
              initial={{ opacity: 0, y: 4, scale: 1.35, rotate: -10 }}
              animate={{ opacity: [0, 1, 1, 0], y: [-2, -18, -22, -26], scale: [1.35, 1, 1, 0.92] }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }}
              aria-hidden="true"
              className="pointer-events-none absolute -top-3 right-2 border border-primary bg-foam px-1.5 py-0.5 font-mono text-[10px] font-bold text-primary"
            >
              +1
            </motion.span>
          )}
        </AnimatePresence>

        {/* Thin boutique shopping bag SVG */}
        <span className="relative inline-flex items-center justify-center">
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.45"
            strokeLinecap="square"
            strokeLinejoin="miter"
            aria-hidden="true"
          >
            <path d="M5 8h14l-1.2 12H6.2L5 8Z" />
            <path d="M9 8V6a3 3 0 0 1 6 0v2" />
          </svg>
          <span
            className={`ml-1.5 inline-flex min-w-[18px] items-center justify-center px-1 font-mono text-[10px] font-semibold leading-[16px] tabular-price ${
              isClassic ? 'bg-primary text-on-primary' : 'bg-ink text-on-ink'
            }`}
          >
            {summary.totalQty}
          </span>
        </span>

        <span className="hidden font-mono text-[11px] font-semibold tracking-tight tabular-price sm:inline">
          {formatVnd(summary.subtotal)}
        </span>
      </motion.button>
    </nav>
  );
}
