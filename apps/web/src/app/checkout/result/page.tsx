import { PaymentResultClient } from '@/components/checkout/PaymentResultClient';
import type { Era } from '@/lib/storefront-data';

export default async function CheckoutResultPage({
  searchParams,
}: {
  searchParams: Promise<{ orderCode?: string; era?: string }>;
}) {
  const params = await searchParams;
  const initialEra: Era =
    params.era === '1968' || params.era === 'classic' ? 'classic' : 'modern';

  return (
    <PaymentResultClient
      initialEra={initialEra}
      orderCode={(params.orderCode ?? '').trim()}
    />
  );
}
