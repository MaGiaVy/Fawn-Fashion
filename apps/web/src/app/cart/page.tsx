import { CartPageClient } from '@/components/cart/CartPageClient';
import type { Era } from '@/lib/storefront-data';

export default async function CartPage({
  searchParams,
}: {
  searchParams: Promise<{ era?: string }>;
}) {
  const params = await searchParams;
  const initialEra: Era =
    params.era === '1968' || params.era === 'classic' ? 'classic' : 'modern';

  return <CartPageClient initialEra={initialEra} />;
}
