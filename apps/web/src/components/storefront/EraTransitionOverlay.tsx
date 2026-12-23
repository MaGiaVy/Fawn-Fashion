'use client';

import { AnimatePresence, motion } from 'motion/react';
import { useStorefront } from './StorefrontProvider';

export function EraTransitionOverlay() {
  const { transitionState } = useStorefront();

  return (
    <AnimatePresence>
      {transitionState?.targetEra === 'classic' && (
        <motion.div
          key="transition-1968"
          initial={{ y: '100%' }}
          animate={{ y: '0%' }}
          exit={{ y: '-100%' }}
          transition={{ duration: 0.48, ease: [0.76, 0, 0.24, 1] }}
          aria-live="polite"
          className="np-paper fixed inset-0 z-[150] flex flex-col items-center justify-center border-4 border-double border-roast p-gutter-xl text-center"
        >
          <p className="mb-gutter-sm font-label text-label-lg uppercase tracking-[0.2em] text-roast">
            FAWN SÀI GÒN · N° 04 / 68
          </p>
          <motion.div
            initial={{ scale: 1.55, opacity: 0, rotate: -9 }}
            animate={{ scale: 1, opacity: 1, rotate: -3 }}
            transition={{ delay: 0.22, duration: 0.28, ease: [0.22, 1.28, 0.36, 1] }}
            className="mb-gutter-md border-4 border-primary bg-foam/90 px-gutter-lg py-gutter-sm font-label text-headline-md uppercase tracking-[0.22em] text-primary"
          >
            ẤN BẢN 1968
          </motion.div>
          <p className="font-body text-title-md italic text-roast">
            Giữ nguyên {transitionState.preservedCount} món trong hóa đơn giấy
          </p>
        </motion.div>
      )}

      {transitionState?.targetEra === 'modern' && (
        <motion.div
          key="transition-2026"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
          aria-live="polite"
          className="fixed inset-0 z-[150] flex flex-col items-center justify-center bg-bg p-gutter-xl text-center text-ink"
        >
          {/* Digital camera viewfinder frame */}
          <div className="relative w-full max-w-md border border-ink/25 p-gutter-xl">
            <span className="absolute -left-px -top-px h-5 w-5 border-l-2 border-t-2 border-ink" />
            <span className="absolute -right-px -top-px h-5 w-5 border-r-2 border-t-2 border-ink" />
            <span className="absolute -bottom-px -left-px h-5 w-5 border-b-2 border-l-2 border-ink" />
            <span className="absolute -bottom-px -right-px h-5 w-5 border-b-2 border-r-2 border-ink" />

            <p className="mb-gutter-md font-mono text-[11px] uppercase tracking-[0.16em] text-subtle">
              AF-S · 50MM · F/1.8 · ISO 100 · FAWN 2026
            </p>
            <p className="mb-gutter-sm font-headline text-headline-lg uppercase tracking-[0.22em] text-ink">
              FAWN · 2026
            </p>
            <p className="font-sans text-label-md uppercase tracking-[0.16em] text-muted">
              GIỮ NGUYÊN {transitionState.preservedCount} MÓN TRONG GIỎ
            </p>
          </div>

          {/* 140ms black shutter flash */}
          {transitionState.shutterFlash && (
            <div className="fixed inset-0 z-[160] bg-ink" aria-hidden="true" />
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
