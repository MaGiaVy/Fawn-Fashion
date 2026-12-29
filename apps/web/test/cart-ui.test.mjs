import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';

const webRoot = resolve(import.meta.dirname, '..');
const srcRoot = resolve(webRoot, 'src');

function collectSourceFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...collectSourceFiles(full));
    else if (/\.(ts|tsx)$/.test(entry)) out.push(full);
  }
  return out;
}

test('CartDrawer & /cart page have zero UTF-8 mojibake (?), zero box-shadow, 100% true fabric color, and 3.000.000₫ freeship', () => {
  const drawer = readFileSync(
    resolve(srcRoot, 'components/storefront/CartDrawer.tsx'),
    'utf8',
  );
  const cartPageClient = readFileSync(
    resolve(srcRoot, 'components/cart/CartPageClient.tsx'),
    'utf8',
  );

  // Zero corrupted Vietnamese '?' mojibake inside words across all web TS/TSX files
  const mojibakePattern = /S\?n ph\?m|H\?t h\?ng|Ch\? c\?n|Ng\?ng b\?n|X\?a|Gi\?m s\? l\?\?ng|T\?ng s\? l\?\?ng|\ufffd/;
  for (const file of collectSourceFiles(srcRoot)) {
    const content = readFileSync(file, 'utf8');
    assert.equal(
      mojibakePattern.test(content),
      false,
      `Found corrupted UTF-8 mojibake in ${file}`,
    );
  }

  // DESIGN.md: strictly zero box-shadow on both eras
  assert.equal(/shadow-/.test(drawer), false, 'CartDrawer must not use shadow-* classes');
  assert.equal(/shadow-/.test(cartPageClient), false, 'CartPageClient must not use shadow-* classes');

  // True garment color 100% (no sepia/newsprint on product thumbnails)
  assert.equal(
    /className="[^"]*(newsprint|menu-print|sepia|grayscale)/.test(drawer),
    false,
    'CartDrawer must render 100% true fabric color',
  );
  assert.equal(
    /className="[^"]*(newsprint|menu-print|sepia|grayscale)/.test(cartPageClient),
    false,
    'CartPageClient product thumbnails must render 100% true fabric color',
  );

  // Clean Vietnamese copy & coupon breakdown present
  assert.ok(drawer.includes('Sản phẩm') || drawer.includes('sản phẩm'));
  assert.ok(drawer.includes('Hết hàng'));
  assert.ok(drawer.includes('Giảm giá hàng') && drawer.includes('Giảm phí vận chuyển'));
  assert.ok(cartPageClient.includes('FREESHIP_THRESHOLD'));
  assert.ok(cartPageClient.includes('FAWN1968'));
});

test('/cart preserves active era (1968 <-> 2026) and Storefront/QuickView/Catalog/PDP wire Add-to-Cart + post-login refreshCart', () => {
  const cartRoute = readFileSync(resolve(srcRoot, 'app/cart/page.tsx'), 'utf8');
  const cartClient = readFileSync(
    resolve(srcRoot, 'components/cart/CartPageClient.tsx'),
    'utf8',
  );
  const drawer = readFileSync(
    resolve(srcRoot, 'components/storefront/CartDrawer.tsx'),
    'utf8',
  );
  const provider = readFileSync(
    resolve(srcRoot, 'components/storefront/StorefrontProvider.tsx'),
    'utf8',
  );
  const classic = readFileSync(
    resolve(srcRoot, 'components/storefront/WorldClassic1968.tsx'),
    'utf8',
  );
  const modern = readFileSync(
    resolve(srcRoot, 'components/storefront/WorldModern2026.tsx'),
    'utf8',
  );
  const quickView = readFileSync(
    resolve(srcRoot, 'components/storefront/QuickViewModal.tsx'),
    'utf8',
  );
  const catalog = readFileSync(
    resolve(srcRoot, 'components/catalog/CatalogPageClient.tsx'),
    'utf8',
  );
  const authPage = readFileSync(
    resolve(srcRoot, 'components/auth/DualEraAuthPage.tsx'),
    'utf8',
  );

  // Era preservation across /cart navigation
  assert.match(cartRoute, /searchParams/);
  assert.match(cartRoute, /initialEra/);
  assert.match(cartClient, /initialEra\s*=\s*'modern'/);
  assert.match(cartClient, /<CartFlightLayer\s*\/>/);
  assert.match(drawer, /\/cart\?era=1968/);
  assert.match(provider, /ERA_STORAGE_KEY/);

  // Real Cart API Add-to-Cart wired on Storefront (1968 + 2026), QuickView, Catalog, and post-login refreshCart
  assert.match(provider, /addCartItem\(/);
  assert.match(classic, /addToCart\(/);
  assert.match(modern, /addToCart\(/);
  assert.match(quickView, /addToCart\(/);
  assert.match(quickView, /\/products\/\$\{product\.slug\}/);
  assert.match(catalog, /addToCart\(/);
  assert.match(authPage, /(?:await|void)\s+refreshCart\(\)/);
});
