import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const WEB_ROOT = path.resolve(import.meta.dirname, '..');

test('Payment Result page & retry UI adhere to DESIGN.md and FR-07-07', () => {
  const resultPage = fs.readFileSync(
    path.join(WEB_ROOT, 'src/app/checkout/result/page.tsx'),
    'utf8',
  );
  const resultClient = fs.readFileSync(
    path.join(WEB_ROOT, 'src/components/checkout/PaymentResultClient.tsx'),
    'utf8',
  );
  const paymentsApi = fs.readFileSync(
    path.join(WEB_ROOT, 'src/lib/payments-api.ts'),
    'utf8',
  );
  const checkoutClient = fs.readFileSync(
    path.join(WEB_ROOT, 'src/components/checkout/CheckoutPageClient.tsx'),
    'utf8',
  );

  // Result page wires PaymentResultClient
  assert.match(resultPage, /PaymentResultClient/);

  // Queries authoritative backend payment status + polls + supports retry within 15-min window
  assert.match(resultClient, /fetchPaymentStatusRequest/);
  assert.match(resultClient, /retryPaymentRequest/);
  assert.match(resultClient, /Thanh toán lại \(ZaloPay\)/);
  assert.match(resultClient, /REFUND_PENDING/);
  assert.match(resultClient, /tabular-price/);
  assert.doesNotMatch(resultClient, /box-shadow|shadow-lg|rounded-2xl|rounded-3xl/);

  // Payments API client points to v1 endpoints with Idempotency-Key
  assert.match(paymentsApi, /\/api\/v1\/payments\/init/);
  assert.match(paymentsApi, /\/payment-status/);
  assert.match(paymentsApi, /\/payments\/retry/);
  assert.match(paymentsApi, /Idempotency-Key/);

  // Checkout confirmation wires ZaloPay init button and result link
  assert.match(checkoutClient, /initPaymentRequest/);
  assert.match(checkoutClient, /\/checkout\/result/);
});
