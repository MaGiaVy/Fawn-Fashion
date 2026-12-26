import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const ROOT = resolve(process.cwd(), 'src');

function readSrc(rel) {
  return readFileSync(resolve(ROOT, rel), 'utf8');
}

test('Checkout page & client follow DESIGN.md Dual-Era rules (true color 100%, zero box-shadow, torn receipt)', () => {
  const page = readSrc('app/checkout/page.tsx');
  const client = readSrc('components/checkout/CheckoutPageClient.tsx');
  const ordersApi = readSrc('lib/orders-api.ts');
  const globalsCss = readSrc('app/globals.css');

  assert.match(page, /CheckoutPageClient/);
  assert.match(client, /receipt-torn/);
  assert.match(globalsCss, /\.receipt-torn/);

  // True fabric color 100%: never apply sepia/newsprint filters on checkout page
  assert.doesNotMatch(client, /\bnewsprint\b|\bmenu-print\b/);
  // Zero box-shadow on both eras
  assert.doesNotMatch(client, /\bshadow-/);

  // Required Issue #8 checkout capabilities
  assert.match(client, /fetchAddressesRequest/);
  assert.match(client, /fetchShippingLocations/);
  assert.match(client, /COD/);
  assert.match(client, /ZALOPAY/);
  assert.match(client, /15:00/);
  assert.match(client, /tabular-price/);
  assert.match(ordersApi, /Idempotency-Key/);
  assert.match(ordersApi, /\/api\/v1\/orders/);

  // 4 independent status axes rendered; SHIPPED never used in OrderStatus
  assert.match(ordersApi, /order_status:\s*OrderStatus/);
  assert.match(ordersApi, /payment_status:\s*PaymentStatus/);
  assert.match(ordersApi, /shipment_status:\s*ShipmentStatus/);
  assert.match(ordersApi, /return_status:\s*ReturnStatus/);
  const orderStatusBlock = ordersApi.match(/export type OrderStatus =[\s\S]*?;/)?.[0] ?? '';
  assert.doesNotMatch(orderStatusBlock, /'SHIPPED'/);
});

test('CartPageClient & CartDrawer navigate directly to /checkout', () => {
  const cartPage = readSrc('components/cart/CartPageClient.tsx');
  const cartDrawer = readSrc('components/storefront/CartDrawer.tsx');

  assert.match(cartPage, /\/checkout/);
  assert.match(cartDrawer, /\/checkout/);
  assert.doesNotMatch(cartPage, /Checkout sẽ được kết nối ở Issue #8/);
  assert.doesNotMatch(cartDrawer, /Checkout sẽ được kết nối ở Issue #8/);
});
