import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const webRoot = resolve(import.meta.dirname, '..');

const REVIEW_AND_NOTIF_FILES = [
  'src/components/pdp/ProductReviewsSection.tsx',
  'src/components/orders/OrderReviewsPanel.tsx',
  'src/components/account/NotificationsPanel.tsx',
];

test('Issue #12 UI components enforce zero box-shadow, no sepia on review images, and Dual-Era isolation', () => {
  for (const rel of REVIEW_AND_NOTIF_FILES) {
    const src = readFileSync(resolve(webRoot, rel), 'utf8');
    assert.equal(
      /\bshadow-(sm|md|lg|xl|2xl)\b/.test(src),
      false,
      `${rel} must not use box-shadow utility classes`,
    );
    assert.equal(
      /\bsepia\b/.test(src),
      false,
      `${rel} must keep 100% real fabric colors (no sepia filter)`,
    );
    assert.ok(
      src.includes('isClassic'),
      `${rel} must branch cleanly between 1968 (isClassic) and 2026`,
    );
  }
});

test('AccountPageClient mounts NotificationsPanel with 60s visibility-aware polling', () => {
  const src = readFileSync(
    resolve(webRoot, 'src/components/account/AccountPageClient.tsx'),
    'utf8',
  );
  assert.ok(src.includes('NotificationsPanel'), 'NotificationsPanel must be mounted');
  assert.ok(src.includes('60_000'), 'Unread polling interval must be 60s');
  assert.ok(
    src.includes("document.visibilityState === 'visible'"),
    'Polling must pause when tab is hidden',
  );
});

test('PDP and OrderDetail mount ProductReviewsSection and OrderReviewsPanel', () => {
  const pdpSrc = readFileSync(
    resolve(webRoot, 'src/components/pdp/ProductDetailClient.tsx'),
    'utf8',
  );
  const orderSrc = readFileSync(
    resolve(webRoot, 'src/components/orders/OrderDetailClient.tsx'),
    'utf8',
  );
  assert.ok(pdpSrc.includes('ProductReviewsSection'), 'PDP must mount ProductReviewsSection');
  assert.ok(orderSrc.includes('OrderReviewsPanel'), 'OrderDetail must mount OrderReviewsPanel');
});
