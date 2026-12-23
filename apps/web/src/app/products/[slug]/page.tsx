import { ProductDetailClient } from '@/components/pdp/ProductDetailClient';
import { CartDrawer } from '@/components/storefront/CartDrawer';
import { CartFlightLayer } from '@/components/storefront/CartFlightLayer';
import { EraSwitcherDock } from '@/components/storefront/EraSwitcherDock';
import { EraTransitionOverlay } from '@/components/storefront/EraTransitionOverlay';
import { StorefrontProvider } from '@/components/storefront/StorefrontProvider';
import type { Era } from '@/lib/storefront-data';

export default async function ProductDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ era?: string }>;
}) {
  const { slug } = await params;
  const query = await searchParams;
  const initialEra: Era = query.era === '1968' || query.era === 'classic' ? 'classic' : 'modern';

  return (
    <StorefrontProvider initialEra={initialEra}>
      <ProductDetailClient slug={slug} />
      <EraSwitcherDock />
      <CartDrawer />
      <CartFlightLayer />
      <EraTransitionOverlay />
    </StorefrontProvider>
  );
}
