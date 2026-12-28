import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const webRoot = resolve(import.meta.dirname, '..');

const ADMIN_OPS_FILES = [
  'src/lib/admin-ops-api.ts',
  'src/app/admin/page.tsx',
  'src/app/admin/inventory/page.tsx',
  'src/app/admin/orders/page.tsx',
  'src/app/admin/returns/page.tsx',
  'src/app/admin/coupons/page.tsx',
  'src/app/admin/reviews/page.tsx',
];

test('Admin Operations screens enforce 2026 Flagship only (0 1968, 0 box-shadow, 0 red accent, 0 sepia, 0 mojibake, 0 any)', () => {
  for (const rel of ADMIN_OPS_FILES) {
    const src = readFileSync(resolve(webRoot, rel), 'utf8');

    assert.equal(
      src.includes('EraSwitcherDock') ||
        src.includes('WorldClassic1968') ||
        src.includes('1968'),
      false,
      `${rel} must NOT include any 1968 toggle or reference`,
    );

    assert.equal(
      /\bshadow-(sm|md|lg|xl|2xl)\b|box-shadow/i.test(src),
      false,
      `${rel} must NOT use box-shadow`,
    );

    assert.equal(
      /#b3261e|\bbg-primary\b|\btext-primary\b/i.test(src),
      false,
      `${rel} must NOT use 1968 crimson accent`,
    );

    assert.equal(
      /\bsepia\b/i.test(src),
      false,
      `${rel} must preserve 100% real fabric colors (no sepia)`,
    );

    assert.equal(
      src.includes('SUSPENDED'),
      false,
      `${rel} must not use SUSPENDED status`,
    );

    assert.equal(
      src.includes('\uFFFD'),
      false,
      `${rel} must not contain replacement mojibake`,
    );

    assert.equal(
      /:\s*any\b|\bas\s+any\b/.test(src),
      false,
      `${rel} must have 0 explicit any types`,
    );
  }
});

test('Admin Operations screens implement core domain & RBAC contracts (4-axis orders without SHIPPED, expected_version, Idempotency-Key, DLQ)', () => {
  const overviewSrc = readFileSync(resolve(webRoot, 'src/app/admin/page.tsx'), 'utf8');
  const invSrc = readFileSync(resolve(webRoot, 'src/app/admin/inventory/page.tsx'), 'utf8');
  const ordSrc = readFileSync(resolve(webRoot, 'src/app/admin/orders/page.tsx'), 'utf8');
  const retSrc = readFileSync(resolve(webRoot, 'src/app/admin/returns/page.tsx'), 'utf8');
  const revSrc = readFileSync(resolve(webRoot, 'src/app/admin/reviews/page.tsx'), 'utf8');
  const apiSrc = readFileSync(resolve(webRoot, 'src/lib/admin-ops-api.ts'), 'utf8');

  // Overview: 3 charts, range switcher, CSV export, tabular-nums
  assert.ok(overviewSrc.includes('BIỂU ĐỒ 01'), 'Overview must render Chart 1');
  assert.ok(overviewSrc.includes('BIỂU ĐỒ 02'), 'Overview must render Chart 2');
  assert.ok(overviewSrc.includes('BIỂU ĐỒ 03A'), 'Overview must render Chart 3');
  assert.ok(overviewSrc.includes('Xuất CSV P&L'), 'Overview must support CSV P&L export');
  assert.ok(overviewSrc.includes('tabular-nums'), 'Overview must use tabular-nums');

  // Inventory: expected_version, sweep 15p, immutable ledger
  assert.ok(invSrc.includes('expected_version'), 'Inventory must send expected_version');
  assert.ok(invSrc.includes('Quét giữ hàng 15p'), 'Inventory must provide 15m sweep trigger');
  assert.ok(invSrc.includes('Sổ cái bất biến'), 'Inventory must display immutable ledger');
  assert.ok(apiSrc.includes('/api/v1/admin/jobs/run-due'), 'API helper must call run-due');

  // Orders: 4-axis without SHIPPED, cancel reason >= 10, GHN sync & restock
  assert.equal(
    ordSrc.includes("'SHIPPED'"),
    false,
    'Orders must NEVER include SHIPPED in order_status',
  );
  assert.ok(ordSrc.includes('trimmed.length < 10'), 'Admin cancel must require reason >= 10 chars');
  assert.ok(ordSrc.includes('Đồng bộ GHN'), 'Orders/Shipments must support manual GHN sync');
  assert.ok(ordSrc.includes('Nhập lại kho'), 'Orders/Shipments must support returned restock');

  // Returns & Payments: RESELLABLE/DAMAGED, ZaloPay reconcile, COD confirm, Idempotency-Key & return_request_id
  assert.ok(retSrc.includes('RESELLABLE'), 'Returns must support RESELLABLE inspection');
  assert.ok(retSrc.includes('DAMAGED'), 'Returns must support DAMAGED inspection');
  assert.ok(retSrc.includes('Đối soát ZaloPay'), 'Payments must support ZaloPay reconcile');
  assert.ok(retSrc.includes('Xác nhận COD'), 'Payments must support COD confirmation');
  assert.ok(apiSrc.includes("'Idempotency-Key'"), 'Refunds must send Idempotency-Key header');
  assert.ok(
    retSrc.includes('return_request_id') &&
      retSrc.includes("req.status === 'REFUND_PENDING'"),
    'Returns page must offer Refund action on REFUND_PENDING rows and pass return_request_id',
  );

  // Reviews & Notifications: moderation, reply, delete, delivery logs & DLQ retry
  assert.ok(revSrc.includes('Phản hồi'), 'Reviews must support shop reply');
  assert.ok(revSrc.includes('Retry DLQ'), 'Notifications must support DLQ retry');
  assert.ok(
    revSrc.includes("can('notifications.dlq.retry')"),
    'DLQ retry button must be gated by notifications.dlq.retry',
  );
});
