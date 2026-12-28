import { expect, test, type Route } from '@playwright/test';

const ORDER_CODE = 'ORD-20261228-SMOKE1';
const ORDER_ID = '01950000-0000-7000-8000-000000009001';
const ADDRESS_ID = '01950000-0000-7000-8000-000000008001';
const SKU_ID = '01950000-0000-7000-8000-000000007001';
const PRODUCT_ID = '01950000-0000-7000-8000-000000006001';
const CART_ITEM_ID = '01950000-0000-7000-8000-000000005001';

function envelope<T>(data: T, meta?: Record<string, unknown>) {
  return {
    success: true,
    data,
    ...(meta ? { meta } : {}),
    request_id: 'req_e2e_smoke',
    timestamp: new Date().toISOString(),
  };
}

test('critical smoke: security headers, browse -> cart -> checkout -> order -> payment/shipping reconcile', async ({
  page,
}) => {
  test.setTimeout(60_000);
  let orderCreated = false;
  let capturedIdempotencyKey: string | null = null;
  let reconciled = false;

  const mockCartItem = {
    id: CART_ITEM_ID,
    sku_id: SKU_ID,
    sku: 'FAWN-BLZ-SND-M',
    product_id: PRODUCT_ID,
    product_slug: 'ao-blazer-vai-tho-cat',
    product_name: 'Áo Blazer Vải Thô Cát',
    variant_label: 'Cát / M',
    thumbnail_url: '/images/look_blazer_sand.jpg',
    quantity: 1,
    available_qty: 5,
    is_selected: true,
    unit_price_at_added: 1290000,
    current_price: 1290000,
    compare_at_price: 1490000,
    line_total: 1290000,
    line_status: 'AVAILABLE',
    price_changed: false,
    price_change_note: null,
  };

  const buildOrder = (isPaidAndShipped: boolean) => ({
    id: ORDER_ID,
    order_code: ORDER_CODE,
    user_id: '01950000-0000-7000-8000-000000000001',
    warehouse_id: '01950000-0000-7000-8000-0000000000f1',
    order_status: isPaidAndShipped ? 'DELIVERED' : 'PENDING_PAYMENT',
    payment_status: isPaidAndShipped ? 'PAID' : 'PENDING',
    shipment_status: isPaidAndShipped ? 'DELIVERED' : 'NOT_CREATED',
    return_status: 'NONE',
    payment_method: 'ZALOPAY',
    subtotal_amount: 1290000,
    product_discount_amount: 0,
    shipping_fee: 25000,
    shipping_discount_amount: 0,
    shipping_fee_source: 'GHN_MOCK',
    grand_total: 1315000,
    customer_note: null,
    cancel_reason: null,
    payment_expires_at: isPaidAndShipped
      ? null
      : new Date(Date.now() + 15 * 60 * 1000).toISOString(),
    confirmed_at: isPaidAndShipped ? new Date().toISOString() : null,
    delivered_at: isPaidAndShipped ? new Date().toISOString() : null,
    completed_at: null,
    cancelled_at: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    shipping_address_snapshot: {
      id: ADDRESS_ID,
      recipient_name: 'Nguyễn Minh Vy',
      recipient_phone: '0901234567',
      province_id: 202,
      province_name: 'TP. Hồ Chí Minh',
      district_id: null,
      district_name: null,
      ward_code: '20101',
      ward_name: 'Phường Bến Nghé',
      street_address: '123 Đồng Khởi',
      address_type: 'HOME',
      address_mode: 'NEW_2_LEVEL',
    },
    coupon_snapshots: [],
    status_history: [],
    return_request: null,
    items: [
      {
        id: '01950000-0000-7000-8000-000000009101',
        product_id: PRODUCT_ID,
        variant_id: SKU_ID,
        sku_snapshot: 'FAWN-BLZ-SND-M',
        product_name_snapshot: 'Áo Blazer Vải Thô Cát',
        variant_label_snapshot: 'Cát / M',
        image_url_snapshot: '/images/look_blazer_sand.jpg',
        original_price_snapshot: 1490000,
        unit_price_snapshot: 1290000,
        weight_grams_snapshot: 500,
        quantity: 1,
        line_subtotal: 1290000,
        allocated_discount: 0,
        line_total: 1290000,
      },
    ],
  });

  await page.route('**/api/v1/**', async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method();

    if (path === '/api/v1/auth/refresh' && method === 'POST') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          envelope({
            access_token: 'e2e-mock-access-token',
            expires_in: 900,
            user: {
              id: '01950000-0000-7000-8000-000000000001',
              email: 'smoke@fawn.vn',
              full_name: 'Nguyễn Minh Vy',
              roles: ['CUSTOMER'],
              permissions: [],
              avatar_url: null,
            },
          }),
        ),
      });
    }

    if (path === '/api/v1/categories') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(envelope([])),
      });
    }

    if (path === '/api/v1/attributes' || path === '/api/v1/brands') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(envelope([])),
      });
    }

    if (path === '/api/v1/products' && method === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          envelope(
            {
              items: [
                {
                  id: PRODUCT_ID,
                  slug: 'ao-blazer-vai-tho-cat',
                  style_code: 'FWN-BLZ-001',
                  name: 'Áo Blazer Vải Thô Cát',
                  material: 'Linen',
                  fit_style: 'Regular',
                  min_price: 1290000,
                  max_price: 1290000,
                  compare_at_price: 1490000,
                  discount_percent: 13,
                  primary_image_url: '/images/look_blazer_sand.jpg',
                  secondary_image_url: '/images/look_blazer_sand.jpg',
                  in_stock: true,
                  avg_rating: 4.9,
                  review_count: 12,
                  category: { id: 'cat-1', name: 'Áo khoác', slug: 'ao-khoac' },
                  brand: { id: 'br-1', name: 'Fawn Atelier', slug: 'fawn-atelier' },
                  available_colors: [{ slug: 'cat', name: 'Cát', hex: '#c7b8a1' }],
                },
              ],
              facets: {
                price_range: { min: 1290000, max: 1290000 },
                colors: [],
                sizes: [],
                brands: [],
                materials: [],
              },
            },
            {
              page: 1,
              limit: 20,
              total_items: 1,
              total_pages: 1,
              has_next: false,
              has_prev: false,
            },
          ),
        ),
      });
    }

    if (path === '/api/v1/cart' && method === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          envelope({
            cart_id: 'cart-e2e-1',
            anonymous_session_id: null,
            items: orderCreated ? [] : [mockCartItem],
            applied_coupons: [],
            coupon_messages: [],
            summary: {
              selected_items_count: orderCreated ? 0 : 1,
              selected_total_qty: orderCreated ? 0 : 1,
              subtotal: orderCreated ? 0 : 1290000,
              product_discount: 0,
              shipping_discount: 0,
              estimated_total: orderCreated ? 0 : 1290000,
              has_blocking_issues: false,
              has_price_changes: false,
            },
          }),
        ),
      });
    }

    if (path === '/api/v1/addresses' && method === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          envelope({
            address_mode: 'NEW_2_LEVEL',
            max_addresses: 5,
            items: [
              {
                id: ADDRESS_ID,
                recipient_name: 'Nguyễn Minh Vy',
                recipient_phone: '0901234567',
                province_id: 202,
                province_name: 'TP. Hồ Chí Minh',
                district_id: null,
                district_name: null,
                ward_code: '20101',
                ward_name: 'Phường Bến Nghé',
                street_address: '123 Đồng Khởi',
                address_type: 'HOME',
                is_default: true,
              },
            ],
          }),
        ),
      });
    }

    if (path === '/api/v1/shipping/calculate-fee' && method === 'POST') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          envelope({
            carrier: 'GHN',
            service_name: 'GHN Tiêu Chuẩn',
            total_weight_gram: 500,
            shipping_fee: 25000,
            fee_source: 'GHN_MOCK',
            expected_delivery_date: new Date(
              Date.now() + 3 * 24 * 60 * 60 * 1000,
            ).toISOString(),
            address_mode: 'NEW_2_LEVEL',
            fallback_reason: null,
          }),
        ),
      });
    }

    if (path === '/api/v1/orders' && method === 'POST') {
      capturedIdempotencyKey = req.headers()['idempotency-key'] ?? null;
      orderCreated = true;
      return route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify(envelope(buildOrder(false))),
      });
    }

    if (
      path === `/api/v1/orders/${ORDER_CODE}/payment-status` &&
      method === 'GET'
    ) {
      reconciled = true;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          envelope({
            payment_id: 'pay-e2e-1',
            order_id: ORDER_ID,
            order_code: ORDER_CODE,
            method: 'ZALOPAY',
            order_status: 'CONFIRMED',
            payment_status: 'PAID',
            shipment_status: 'DELIVERED',
            return_status: 'NONE',
            amount: 1315000,
            total_refunded_amount: 0,
            currency: 'VND',
            late_payment_flag: false,
            overpayment_flag: false,
            expires_at: null,
            remaining_seconds: 0,
            paid_at: new Date().toISOString(),
            attempt_count: 1,
            max_attempts: 3,
            can_retry: false,
            retry_disabled_reason: null,
            latest_attempt: null,
          }),
        ),
      });
    }

    if (path === `/api/v1/orders/${ORDER_CODE}` && method === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(envelope(buildOrder(reconciled))),
      });
    }

    if (path.endsWith('/tracking')) {
      const nowIso = new Date().toISOString();
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          envelope({
            order_id: ORDER_ID,
            order_code: ORDER_CODE,
            order_status: 'DELIVERED',
            payment_status: 'PAID',
            shipment_status: 'DELIVERED',
            shipment: {
              id: 'ship-e2e-1',
              order_id: ORDER_ID,
              carrier: 'GHN',
              tracking_code: 'GHN-SMOKE-001',
              status: 'DELIVERED',
              weight_grams: 500,
              cod_amount: 0,
              actual_carrier_fee: 25000,
              required_note: 'CHOXEMHANGKHONGTHU',
              delivery_attempt_count: 1,
              carrier_incident_flag: false,
              expected_delivery_at: nowIso,
              picked_up_at: nowIso,
              delivered_at: nowIso,
              last_synced_at: nowIso,
            },
            events: [
              {
                id: 'ev-1',
                carrier_status: 'delivered',
                mapped_status: 'DELIVERED',
                description: 'Giao hàng thành công (GHN mock)',
                location: 'Quận 1, TP. Hồ Chí Minh',
                occurred_at: nowIso,
                created_at: nowIso,
              },
            ],
          }),
        ),
      });
    }

    if (path === '/api/v1/notifications/unread-count') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(envelope({ unread_count: 0 })),
      });
    }

    // Default safe empty envelope for secondary metadata calls (reviews, return detail, etc.)
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(envelope(null)),
    });
  });

  // 1. Verify Next.js security headers + CSP Report-Only on storefront
  const homeResponse = await page.goto('/');
  expect(homeResponse).not.toBeNull();
  const headers = homeResponse!.headers();
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['x-frame-options']).toBe('DENY');
  expect(headers['content-security-policy-report-only']).toContain(
    "frame-ancestors 'none'",
  );

  // 2. Browse catalog
  await page.goto('/catalog');
  await expect(page.getByText('Áo Blazer Vải Thô Cát').first()).toBeVisible();

  // 3. View cart
  await page.goto('/cart');
  await expect(page.getByText('Áo Blazer Vải Thô Cát').first()).toBeVisible();

  // 4. Checkout & create order with Idempotency-Key
  await page.goto('/checkout');
  await expect(page.getByText('Nguyễn Minh Vy').first()).toBeVisible();

  // Select ZaloPay payment method
  await page.getByText('ZaloPay', { exact: false }).first().click();
  await page.getByRole('button', { name: /Đặt hàng/i }).click();

  await expect(page.getByText(ORDER_CODE).first()).toBeVisible();
  expect(capturedIdempotencyKey).toBeTruthy();

  // 5. Payment result & reconcile status
  await page.goto(`/checkout/result?orderCode=${ORDER_CODE}`);
  await expect(page.getByText(ORDER_CODE).first()).toBeVisible();
  await expect(page.getByText('Đã thanh toán thành công').first()).toBeVisible();

  // 6. Order detail & shipping tracking
  await page.goto(`/orders/${ORDER_CODE}`);
  await expect(page.getByText(ORDER_CODE).first()).toBeVisible();
  await expect(page.getByText('Áo Blazer Vải Thô Cát').first()).toBeVisible();
});

test('live backend smoke: Next.js /api/v1/* rewrite -> NestJS -> PostgreSQL (no mocks)', async ({
  page,
  request,
}) => {
  test.skip(
    process.env.E2E_LIVE_API !== 'true',
    'Set E2E_LIVE_API=true with live apps/api + PostgreSQL (enabled in CI)',
  );

  // 1. Direct API health check confirms PostgreSQL connection is live
  const apiUrl = (process.env.API_URL ?? 'http://localhost:4000').replace(
    /\/+$/,
    '',
  );
  const healthRes = await request.get(`${apiUrl}/health`);
  expect(healthRes.status()).toBe(200);
  const healthBody = (await healthRes.json()) as {
    status: string;
    db: string;
  };
  expect(healthBody.status).toBe('ok');
  expect(healthBody.db).toBe('up');

  // 2. Same-origin Next.js rewrite /api/v1/products -> NestJS -> PostgreSQL
  const productsRes = await request.get('/api/v1/products?limit=5');
  expect(productsRes.status()).toBe(200);
  expect(productsRes.headers()['x-content-type-options']).toBe('nosniff');
  const productsBody = (await productsRes.json()) as {
    success: boolean;
    data: { items: unknown[] };
    meta: { page: number };
  };
  expect(productsBody.success).toBe(true);
  expect(Array.isArray(productsBody.data.items)).toBe(true);
  expect(productsBody.meta.page).toBe(1);

  // 3. Real browser load on /catalog hits /api/v1/products without page.route mocks
  const [liveProductsResponse] = await Promise.all([
    page.waitForResponse(
      (res) =>
        res.url().includes('/api/v1/products') && res.request().method() === 'GET',
    ),
    page.goto('/catalog'),
  ]);
  expect(liveProductsResponse.status()).toBe(200);
});
