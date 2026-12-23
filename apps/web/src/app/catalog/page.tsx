import { Suspense } from 'react';
import { CatalogPageClient } from '@/components/catalog/CatalogPageClient';
import { CartDrawer } from '@/components/storefront/CartDrawer';
import { CartFlightLayer } from '@/components/storefront/CartFlightLayer';
import { EraSwitcherDock } from '@/components/storefront/EraSwitcherDock';
import { EraTransitionOverlay } from '@/components/storefront/EraTransitionOverlay';
import { StorefrontProvider } from '@/components/storefront/StorefrontProvider';
import type { Era } from '@/lib/storefront-data';

export default async function CatalogPage({
  searchParams,
}: {
  searchParams: Promise<{ era?: string }>;
}) {
  const params = await searchParams;
  const initialEra: Era = params.era === '1968' || params.era === 'classic' ? 'classic' : 'modern';

  return (
    <StorefrontProvider initialEra={initialEra}>
      <Suspense fallback={<div className="p-8 font-mono text-sm">Đang tải danh mục Fawn...</div>}>
        <CatalogPageClient />
      </Suspense>
      <EraSwitcherDock />
      <CartDrawer />
      <CartFlightLayer />
      <EraTransitionOverlay />
    </StorefrontProvider>
  );
}
