'use client';

import type { Era } from '@/lib/storefront-data';
import { CartDrawer } from './CartDrawer';
import { CartFlightLayer } from './CartFlightLayer';
import { EraSwitcherDock } from './EraSwitcherDock';
import { EraTransitionOverlay } from './EraTransitionOverlay';
import { QuickViewModal } from './QuickViewModal';
import { StorefrontProvider, useStorefront } from './StorefrontProvider';
import { WorldClassic1968 } from './WorldClassic1968';
import { WorldModern2026 } from './WorldModern2026';

function StorefrontShellInner() {
  const { era, toastMsg } = useStorefront();

  return (
    <>
      {era === 'classic' ? <WorldClassic1968 /> : <WorldModern2026 />}

      <EraSwitcherDock />
      <CartDrawer />
      <QuickViewModal />
      <EraTransitionOverlay />
      <CartFlightLayer />

      {/* Subtle status toast */}
      <div
        role="status"
        aria-live="polite"
        className={`pointer-events-none fixed bottom-20 right-4 z-[90] border border-ink bg-ink px-gutter-lg py-gutter-sm font-label text-label-md uppercase text-on-ink transition-opacity duration-200 sm:right-6 ${
          toastMsg ? 'opacity-100' : 'opacity-0'
        }`}
      >
        {toastMsg ?? ''}
      </div>
    </>
  );
}

export function DualEraStorefront({ initialEra = 'modern' }: { initialEra?: Era }) {
  return (
    <StorefrontProvider initialEra={initialEra}>
      <StorefrontShellInner />
    </StorefrontProvider>
  );
}
