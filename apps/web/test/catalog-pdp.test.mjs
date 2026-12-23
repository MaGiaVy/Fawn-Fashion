import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const webRoot = resolve(import.meta.dirname, '..');
const srcRoot = resolve(webRoot, 'src');

test('Catalog page implements 3 FLIP view modes, Cursor Preview, Vietnamese search, and API fetching', () => {
  const catalogClient = readFileSync(
    resolve(srcRoot, 'components/catalog/CatalogPageClient.tsx'),
    'utf8',
  );
  const catalogApi = readFileSync(resolve(srcRoot, 'lib/catalog-api.ts'), 'utf8');

  assert.ok(catalogApi.includes('/api/v1/products'), 'Must fetch real /api/v1/products');
  assert.ok(catalogApi.includes('/api/v1/categories'), 'Must fetch real /api/v1/categories');
  assert.ok(catalogApi.includes('/api/v1/attributes'), 'Must fetch real /api/v1/attributes');
  assert.ok(catalogApi.includes('/api/v1/brands'), 'Must fetch real /api/v1/brands');
  assert.ok(catalogApi.includes('/api/v1/wishlists'), 'Must wire Wishlist API');
  assert.ok(catalogApi.includes('/api/v1/search/suggest'), 'Must fetch real /api/v1/search/suggest');

  assert.ok(catalogClient.includes("from 'motion/react'"), 'Must use motion/react for FLIP');
  assert.ok(catalogClient.includes("'grid-4'") && catalogClient.includes("'grid-2'") && catalogClient.includes("'list'"), 'Must support 3 FLIP modes');
  assert.ok(catalogClient.includes('cursorPreview'), 'Must implement Cursor Preview in list mode');
  assert.ok(catalogClient.includes('Thương hiệu') && catalogClient.includes('Chất liệu'), 'Must include Brand and Material filters (FR-SRC-04)');
  assert.ok(catalogClient.includes('addToWishlistApi'), 'Must wire Wishlist API on Catalog');
  assert.ok(catalogClient.includes('router.replace'), 'Must sync filters to URL query params');
  assert.equal(
    /className="[^"]*(newsprint|menu-print|sepia|grayscale)/.test(catalogClient),
    false,
    'Catalog product images must keep 100% true fabric color without sepia/newsprint filters',
  );
});

test('Product Detail Page enforces 100% true fabric color, 2x2 split grid, 2.2x loupe, Fit Meter, and dynamic SKU', () => {
  const pdp = readFileSync(
    resolve(srcRoot, 'components/pdp/ProductDetailClient.tsx'),
    'utf8',
  );

  // Critical rule from Issue #5 & DESIGN.md: NEVER apply sepia/grayscale/newsprint to PDP images
  assert.equal(
    /className="[^"]*(newsprint|menu-print|sepia|grayscale)/.test(pdp),
    false,
    'PDP MUST NOT apply sepia, grayscale, newsprint, or menu-print filters to product images',
  );

  assert.ok(pdp.includes('Mẫu mặc mặc định'), 'Must support default model gallery mode');
  assert.ok(pdp.includes('Lưới 2×2 tách SP'), 'Must support 2x2 split product grid mode');
  assert.ok(pdp.includes('Kính lúp vải 2.2×'), 'Must include 2.2x fabric loupe control');
  assert.ok(pdp.includes("backgroundSize: '220%'"), 'Fabric loupe must zoom at 2.2x (220%)');
  assert.ok(pdp.includes('Fit Meter 1 chạm'), 'Must include 1-tap Fit Meter');
  assert.ok(pdp.includes('activeVariant?.sku'), 'Must display dynamic SKU based on selected variant');
  assert.ok(pdp.includes('isSizeAvailable'), 'Must cross-check size availability per selected color');
});
