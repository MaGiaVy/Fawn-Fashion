import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const WEB_ROOT = path.resolve(import.meta.dirname, '..');

test('Orders & Return Request pages (/orders, /orders/[orderCode]) adhere to DESIGN.md Dual-Era rules', () => {
  const files = [
    'src/app/orders/page.tsx',
    'src/app/orders/[orderCode]/page.tsx',
    'src/components/orders/OrdersListClient.tsx',
    'src/components/orders/OrderDetailClient.tsx',
    'src/lib/orders-api.ts',
  ];

  for (const rel of files) {
    const full = path.join(WEB_ROOT, rel);
    assert.ok(fs.existsSync(full), `Missing file: ${rel}`);
    const content = fs.readFileSync(full, 'utf8');
    assert.ok(!content.includes('DoeCapy'), `Found leftover DoeCapy in ${rel}`);
    assert.ok(!content.includes('box-shadow') && !content.includes('shadow-'), `Found forbidden box-shadow in ${rel}`);
    assert.ok(!content.includes('sepia'), `Found forbidden sepia filter on transactional page ${rel}`);
    assert.ok(!content.includes("'SHIPPED'"), `Found forbidden SHIPPED order_status in ${rel}`);
  }

  const detailSrc = fs.readFileSync(
    path.join(WEB_ROOT, 'src/components/orders/OrderDetailClient.tsx'),
    'utf8',
  );
  assert.ok(detailSrc.includes('OrderTrackingPanel'), 'OrderDetailClient must integrate OrderTrackingPanel');
  assert.ok(detailSrc.includes('uploadReturnEvidenceFile'), 'OrderDetailClient must support Cloudinary signed evidence upload');
  assert.ok(detailSrc.includes('estimateProRataLineRefund'), 'OrderDetailClient must display pro-rata refund estimate');
  assert.ok(detailSrc.includes('canCustomerSelfCancel'), 'OrderDetailClient must gate self-cancel to pre-PACKING');

  const listSrc = fs.readFileSync(
    path.join(WEB_ROOT, 'src/components/orders/OrdersListClient.tsx'),
    'utf8',
  );
  assert.ok(
    listSrc.includes('}, [statusFilter, appliedQuery]);'),
    'OrdersListClient loadOrders must not depend on expandedId (prevents refetch & broken collapse)',
  );
  assert.ok(
    listSrc.includes('setExpandedId(isExpanded ? null : order.id)'),
    'OrdersListClient must allow collapsing and expanding order receipts',
  );
});
