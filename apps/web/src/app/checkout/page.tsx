import { CheckoutPageClient } from '@/components/checkout/CheckoutPageClient';
import type { Era } from '@/lib/storefront-data';

export default async function CheckoutPage({
  searchParams,
}: {
  searchParams: Promise<{ era?: string }>;
}) {
  const params = await searchParams;
  const initialEra: Era =
    params.era === '1968' || params.era === 'classic' ? 'classic' : 'modern';

  return <CheckoutPageClient initialEra={initialEra} />;
}
