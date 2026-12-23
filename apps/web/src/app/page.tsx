import { DualEraStorefront } from '@/components/storefront/DualEraStorefront';
import type { Era } from '@/lib/storefront-data';

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ era?: string }>;
}) {
  const params = await searchParams;
  const initialEra: Era = params.era === '1968' || params.era === 'classic' ? 'classic' : 'modern';

  return <DualEraStorefront initialEra={initialEra} />;
}
