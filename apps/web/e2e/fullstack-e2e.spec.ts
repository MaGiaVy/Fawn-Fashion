import { expect, test, type Page } from '@playwright/test';

const API_URL = (process.env.API_URL ?? 'http://localhost:4000').replace(
  /\/+$/,
  '',
);

const FORCE_LIVE_E2E =
  process.env.LIVE_E2E === '1' ||
  process.env.LIVE_E2E === 'true' ||
  process.env.E2E_LIVE_API === 'true';

const CUSTOMER_EMAIL = 'minhthu@fawn.vn';
const ADMIN_EMAIL = 'admin@fawn.vn';
const SEED_PASSWORD = 'FawnAtelier1968';

const HYDRATION_RE =
  /hydration|did not match|text content does not match|hydrating/i;

interface GuardCollector {
  assertClean: () => void;
  assertNoForbidden: () => void;
}

function attachStrictGuards(page: Page): GuardCollector {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  const serverErrors: string[] = [];
  const forbiddenErrors: string[] = [];
  const clientHttpErrors: string[] = [];

  page.on('pageerror', (err) => {
    pageErrors.push(`pageerror: ${err.message}`);
  });

  page.on('console', (msg) => {
    const text = msg.text();
    const loc = msg.location()?.url ? ` @ ${msg.location().url}` : '';
    if (msg.type() === 'error') {
      consoleErrors.push(`console.error: ${text}${loc}`);
    } else if (HYDRATION_RE.test(text)) {
      consoleErrors.push(`hydration(${msg.type()}): ${text}${loc}`);
    }
  });

  page.on('response', (res) => {
    const status = res.status();
    const url = res.url();
    if (status >= 500) {
      serverErrors.push(`HTTP ${status} ${res.request().method()} ${url}`);
    } else if (status >= 400) {
      clientHttpErrors.push(`HTTP ${status} ${res.request().method()} ${url}`);
    }
    if (status === 403 && url.includes('/api/v1/')) {
      forbiddenErrors.push(`HTTP 403 ${res.request().method()} ${url}`);
    }
  });

  return {
    assertClean() {
      expect(
        [...pageErrors, ...consoleErrors, ...serverErrors],
        `Unexpected errors (4xx observed: ${clientHttpErrors.join('; ') || 'none'})`,
      ).toEqual([]);
    },
    assertNoForbidden() {
      expect(
        forbiddenErrors,
        'Unexpected HTTP 403 Forbidden on /api/v1/* during admin flow',
      ).toEqual([]);
    },
  };
}

let stackAvailable = false;

test.describe.serial('Full-stack live E2E (Next.js -> NestJS -> PostgreSQL, no API mocks)', () => {
  test.beforeAll(async ({ request }) => {
    try {
      const healthRes = await request.get(`${API_URL}/health`, {
        timeout: 4_000,
      });
      if (healthRes.ok()) {
        const body = (await healthRes.json()) as { status?: string; db?: string };
        stackAvailable = body.status === 'ok' && body.db === 'up';
      }
    } catch {
      stackAvailable = false;
    }

    if (FORCE_LIVE_E2E) {
      expect(
        stackAvailable,
        `LIVE_E2E is enabled but ${API_URL}/health is not healthy (status=ok, db=up)`,
      ).toBe(true);
    }
  });

  test.beforeEach(() => {
    test.skip(
      !stackAvailable,
      'Live API/Postgres stack not running (set LIVE_E2E=1 with live apps/api + Postgres)',
    );
  });

  test('Flow 1 (Landing & Dual-Era): /story -> / -> switch 1968 <-> 2026 cleanly', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const guards = attachStrictGuards(page);

    await page.goto('/story');
    await expect(
      page.getByRole('heading', { name: /Fawn Atelier/i }),
    ).toBeVisible();

    await page.getByRole('link', { name: /Bỏ qua.*Vào cửa hàng/i }).click();
    await page.waitForURL((url) => url.pathname === '/');
    await expect(page).toHaveTitle(/Fawn/);

    const modernBtn = page.getByRole('button', { name: '2026 · Flagship' });
    const classicBtn = page.getByRole('button', { name: '1968 · Báo In' });

    await expect(modernBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(classicBtn).toHaveAttribute('aria-pressed', 'false');

    // Switch 2026 -> 1968
    await classicBtn.click();
    await expect(classicBtn).toHaveAttribute('aria-pressed', 'true', {
      timeout: 5_000,
    });
    await expect(
      page.getByText('Nhật Báo Thời Trang Di Sản').first(),
    ).toBeVisible();

    // Wait for era transition lock (1060ms) to finish before toggling back
    await expect(async () => {
      await modernBtn.click();
      await expect(modernBtn).toHaveAttribute('aria-pressed', 'true', {
        timeout: 1_500,
      });
    }).toPass({ timeout: 8_000 });

    await expect(page.getByText('FAWN · FLAGSHIP 2026').first()).toBeVisible();
    guards.assertClean();
  });

  test('Flow 2 (Catalog & PDP): search/filter DB products -> /products/[slug] -> select variant -> Cart Drawer', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const guards = attachStrictGuards(page);

    const initialProductsPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/v1/products') &&
        res.request().method() === 'GET' &&
        res.status() === 200,
    );
    await page.goto('/catalog');
    await initialProductsPromise;

    await expect(page.getByText('Blazer Dạ Cát').first()).toBeVisible();

    // Accent-insensitive live DB search
    const searchInput = page.getByLabel('Tìm kiếm sản phẩm');
    await searchInput.fill('blazer');
    const searchResPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/v1/products') &&
        res.url().includes('q=blazer') &&
        res.status() === 200,
    );
    await page.getByRole('button', { name: 'Tìm', exact: true }).click();
    await searchResPromise;

    await expect(page.getByText('Blazer Dạ Cát').first()).toBeVisible();
    await expect(page.getByText('Khăn Lụa Tơ Tằm 1968')).toHaveCount(0);

    // Filter by color swatch
    const colorFilterPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/v1/products') &&
        res.url().includes('color=den') &&
        res.status() === 200,
    );
    await page.getByRole('button', { name: /Đen Tuyền/i }).click();
    await colorFilterPromise;
    await expect(page.getByText('Blazer Dạ Cát').first()).toBeVisible();

    // Open PDP
    await page.getByRole('link', { name: 'Blazer Dạ Cát' }).first().click();
    await page.waitForURL('**/products/blazer-da-cat');
    await expect(
      page.getByRole('heading', { name: 'Blazer Dạ Cát' }),
    ).toBeVisible();

    // Select specific variant: Đen Tuyền / L (price override 2.590.000₫)
    await page.getByRole('button', { name: /Đen Tuyền/i }).click();
    await page.getByRole('button', { name: 'L', exact: true }).click();
    await expect(page.getByText('SKU: FW-BLZ-01-DEN-L')).toBeVisible();

    // Add to cart (wait for live POST /api/v1/cart/items after flight animation)
    const addCartPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/v1/cart/items') &&
        res.request().method() === 'POST',
    );
    await page.getByRole('button', { name: /Thêm vào giỏ hàng/i }).click();
    const addCartRes = await addCartPromise;
    expect(addCartRes.status()).toBeLessThan(300);

    // Open Cart Drawer & verify selected variant is displayed
    await page.getByRole('button', { name: /Mở giỏ hàng/i }).click();
    const drawer = page.getByRole('dialog', { name: /GIỎ HÀNG|Hóa đơn giỏ/i });
    await expect(drawer).toBeVisible();
    await expect(drawer.getByText('Blazer Dạ Cát')).toBeVisible();
    await expect(drawer.getByText(/FW-BLZ-01-DEN-L/)).toBeVisible();
    await expect(drawer.getByText('2.590.000₫').first()).toBeVisible();

    guards.assertClean();
  });

  test('Flow 3 (Auth & Cart Merge): guest cart -> customer login -> merged cart -> /account profile & addresses', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const guards = attachStrictGuards(page);

    // 1. Add item to guest cart first
    await page.goto('/products/vest-nga-co-dien');
    await expect(
      page.getByRole('heading', { name: 'Vest Ngà Cổ Điển' }),
    ).toBeVisible();

    const guestAddPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/v1/cart/items') &&
        res.request().method() === 'POST',
    );
    await page.getByRole('button', { name: /Thêm vào giỏ hàng/i }).click();
    const guestAddRes = await guestAddPromise;
    expect(guestAddRes.status()).toBeLessThan(300);

    // 2. Navigate to /login?returnUrl=/account and sign in with seeded customer
    await page.goto('/login?returnUrl=/account');
    await page.locator('#login-email').fill(CUSTOMER_EMAIL);
    await page.locator('#login-pass').fill(SEED_PASSWORD);

    const loginResPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/v1/auth/login') &&
        res.request().method() === 'POST',
    );
    await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
    const loginRes = await loginResPromise;
    expect(loginRes.status()).toBe(200);

    const loginJson = (await loginRes.json()) as {
      success: boolean;
      data: {
        user: { email: string };
        cart_merge_result?: { merged: boolean; merged_items_count: number };
      };
    };
    expect(loginJson.success).toBe(true);
    expect(loginJson.data.user.email).toBe(CUSTOMER_EMAIL);
    expect(loginJson.data.cart_merge_result?.merged).toBe(true);
    expect(
      loginJson.data.cart_merge_result?.merged_items_count ?? 0,
    ).toBeGreaterThanOrEqual(1);

    // 3. Verify /account profile & address book
    await page.waitForURL((url) => url.pathname === '/account');
    await expect(page.getByText('Nguyễn Minh Thư').first()).toBeVisible();
    await expect(page.getByText(CUSTOMER_EMAIL).first()).toBeVisible();
    await expect(page.getByText('ĐÃ XÁC THỰC').first()).toBeVisible();

    // Verify merged cart item is present in logged-in Cart Drawer, then remove to keep cart clean
    await page.getByRole('button', { name: /Mở giỏ hàng/i }).click();
    const drawer = page.getByRole('dialog', { name: /GIỎ HÀNG|Hóa đơn giỏ/i });
    await expect(drawer).toBeVisible();
    await expect(drawer.getByText('Vest Ngà Cổ Điển').first()).toBeVisible();
    const removePromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/v1/cart/items/') &&
        res.request().method() === 'DELETE',
    );
    await drawer.getByRole('button', { name: 'Xóa', exact: true }).first().click();
    expect((await removePromise).status()).toBeLessThan(300);
    await drawer.getByRole('button', { name: 'Đóng giỏ hàng' }).click();

    // Check Address Book tab (GHN)
    await page.getByRole('tab', { name: /Sổ địa chỉ/i }).click();
    await expect(page.getByText(/Sổ địa chỉ GHN/i)).toBeVisible();
    await expect(page.getByText('NEW_2_LEVEL')).toBeVisible();

    guards.assertClean();
  });

  test('Flow 4 (Coupon & Checkout COD + 4-Axis Order & Self-Cancel): FAWN1968 -> COD order -> /orders -> self-cancel', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const guards = attachStrictGuards(page);

    // 1. Login as seeded customer, add 1 eligible item (1.890.000₫ < 3M freeship so FAWN1968 discounts shipping), then open /checkout
    await page.goto('/login?returnUrl=/products/vest-nga-co-dien');
    await page.locator('#login-email').fill(CUSTOMER_EMAIL);
    await page.locator('#login-pass').fill(SEED_PASSWORD);
    const loginPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/v1/auth/login') &&
        res.request().method() === 'POST',
    );
    await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
    expect((await loginPromise).status()).toBe(200);
    await page.waitForURL((url) => url.pathname === '/products/vest-nga-co-dien');
    await expect(
      page.getByRole('heading', { name: 'Vest Ngà Cổ Điển' }),
    ).toBeVisible();

    const addPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/v1/cart/items') &&
        res.request().method() === 'POST',
    );
    await page.getByRole('button', { name: /Thêm vào giỏ hàng/i }).click();
    expect((await addPromise).status()).toBeLessThan(300);

    const addressesLoaded = page.waitForResponse(
      (res) =>
        res.url().includes('/api/v1/addresses') &&
        res.request().method() === 'GET' &&
        res.status() === 200,
    );
    await page.goto('/checkout');
    await addressesLoaded;

    await expect(
      page.getByRole('heading', { name: /Thanh toán đơn hàng|Hoàn tất hóa đơn/i }),
    ).toBeVisible();

    // 2. Ensure shipping address exists (create via GHN 2-level form if empty)
    const existingAddressRadios = page.locator('input[name="shipping_address"]');
    const newRecipientInput = page.getByPlaceholder('Họ tên người nhận');
    await expect(existingAddressRadios.first().or(newRecipientInput)).toBeVisible();
    if ((await existingAddressRadios.count()) === 0) {
      await newRecipientInput.fill('Nguyễn Minh Thư');
      await page
        .getByPlaceholder('Số điện thoại (09xxxxxxxx)')
        .fill('0908412680');

      const provinceSelect = page.locator('select').first();
      await expect(provinceSelect.locator('option')).not.toHaveCount(1);
      const wardsPromise = page.waitForResponse(
        (res) =>
          res.url().includes('/api/v1/shipping/locations') &&
          res.url().includes('level=ward') &&
          res.status() === 200,
      );
      await provinceSelect.selectOption('202');
      await wardsPromise;

      const wardSelect = page.locator('select').nth(1);
      await wardSelect.selectOption('20101');
      await page
        .getByPlaceholder('Số nhà, tên đường, tòa nhà')
        .fill('48 Đồng Khởi');

      const createAddrPromise = page.waitForResponse(
        (res) =>
          res.url().includes('/api/v1/addresses') &&
          res.request().method() === 'POST',
      );
      await page
        .getByRole('button', { name: /Lưu & Chọn địa chỉ/i })
        .click();
      expect((await createAddrPromise).status()).toBe(201);
    }
    await expect(existingAddressRadios.first()).toBeChecked();

    // 3. Apply FAWN1968 freeship coupon (skip re-apply if already attached to cart)
    const appliedTag = page.getByRole('button', { name: 'Gỡ FAWN1968' });
    if ((await appliedTag.count()) === 0) {
      const couponInput = page.getByPlaceholder('Mã giảm giá / Freeship');
      await couponInput.fill('FAWN1968');
      const couponPromise = page.waitForResponse(
        (res) =>
          res.url().includes('/api/v1/cart/apply-coupon') &&
          res.request().method() === 'POST',
      );
      await page.getByRole('button', { name: 'Áp dụng', exact: true }).click();
      expect((await couponPromise).status()).toBeLessThan(300);
    }
    await expect(appliedTag).toBeVisible();
    await expect(page.getByText('Giảm phí ship')).toBeVisible();

    // 4. Select COD & place real order
    await page
      .getByText('Thanh toán khi nhận hàng (COD)', { exact: false })
      .click();
    const createOrderPromise = page.waitForResponse(
      (res) =>
        res.url().endsWith('/api/v1/orders') &&
        res.request().method() === 'POST',
    );
    await page.getByRole('button', { name: /Đặt hàng COD/i }).click();
    const createOrderRes = await createOrderPromise;
    expect(createOrderRes.status()).toBe(201);

    const createdJson = (await createOrderRes.json()) as {
      success: boolean;
      data: {
        order_code: string;
        order_status: string;
        payment_status: string;
        shipment_status: string;
        return_status: string;
      };
    };
    const orderCode = createdJson.data.order_code;
    expect(orderCode).toMatch(/^ORD-\d{8}-[A-Z0-9]+$/);
    expect(createdJson.data.order_status).toBe('PENDING_CONFIRMATION');
    expect(createdJson.data.payment_status).toBe('UNPAID');
    expect(createdJson.data.shipment_status).toBe('NOT_CREATED');
    expect(createdJson.data.return_status).toBe('NONE');

    await expect(page.getByRole('heading', { name: orderCode })).toBeVisible();

    // 5. Verify 4-axis order history on /orders
    await page.goto('/orders');
    await expect(page.getByRole('link', { name: orderCode })).toBeVisible();
    await expect(page.getByText('1. Đơn hàng').first()).toBeVisible();
    await expect(page.getByText('2. Thanh toán').first()).toBeVisible();
    await expect(page.getByText('3. Vận chuyển').first()).toBeVisible();
    await expect(page.getByText('4. Trả hàng').first()).toBeVisible();

    // 6. Open order detail & test self-cancel
    await page.getByRole('link', { name: orderCode }).click();
    await page.waitForURL(`**/orders/${orderCode}**`);
    await expect(page.getByText('Trục 1 · Đơn hàng')).toBeVisible();
    await expect(page.getByText('Trục 2 · Thanh toán (COD)')).toBeVisible();
    await expect(page.getByText('Trục 3 · Vận chuyển')).toBeVisible();
    await expect(page.getByText('Trục 4 · Trả hàng')).toBeVisible();

    await page.getByRole('button', { name: 'Hủy đơn hàng' }).click();
    await page
      .getByPlaceholder(/Nhập lý do hủy đơn/i)
      .fill('Kiểm thử E2E luồng tự hủy đơn COD');

    const cancelPromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/v1/orders/${orderCode}/cancel`) &&
        res.request().method() === 'POST',
    );
    await page.getByRole('button', { name: 'Xác nhận hủy', exact: true }).click();
    const cancelRes = await cancelPromise;
    expect(cancelRes.status()).toBe(200);

    await expect(page.getByText('Đã hủy').first()).toBeVisible();
    await expect(
      page.getByText(new RegExp(`Đơn hàng ${orderCode} đã được hủy thành công`)),
    ).toBeVisible();

    guards.assertClean();
  });

  test('Flow 5 (Admin Dashboard): ADMIN login -> /admin, /admin/orders, /admin/inventory, /admin/audit-logs (no 403/500)', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const guards = attachStrictGuards(page);

    await page.goto('/login?returnUrl=/admin');
    await page.locator('#login-email').fill(ADMIN_EMAIL);
    await page.locator('#login-pass').fill(SEED_PASSWORD);

    const loginPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/v1/auth/login') &&
        res.request().method() === 'POST',
    );
    await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
    expect((await loginPromise).status()).toBe(200);

    // 1. /admin overview
    await page.waitForURL((url) => url.pathname === '/admin');
    await expect(
      page.getByRole('heading', { name: /Tổng quan vận hành/i }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Doanh thu thuần (VND)')).toBeVisible();
    await expect(page.getByText('Cảnh báo tồn kho thấp')).toBeVisible();

    // 2. /admin/orders
    const ordersResPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/v1/admin/orders') &&
        res.request().method() === 'GET',
    );
    await page.getByRole('link', { name: 'Đơn hàng & Vận chuyển' }).click();
    await page.waitForURL((url) => url.pathname === '/admin/orders');
    expect((await ordersResPromise).status()).toBe(200);
    await expect(
      page.getByRole('heading', { name: /Đơn hàng & Vận chuyển/i }),
    ).toBeVisible();
    await expect(page.getByText(/^Lỗi:/)).toHaveCount(0);

    // 3. /admin/inventory
    const invResPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/v1/admin/inventory') &&
        res.request().method() === 'GET',
    );
    await page.getByRole('link', { name: 'Kho hàng' }).click();
    await page.waitForURL((url) => url.pathname === '/admin/inventory');
    expect((await invResPromise).status()).toBe(200);
    await expect(
      page.getByRole('heading', { name: /Quản lý Tồn kho/i }),
    ).toBeVisible();
    await expect(page.getByText('FW-BLZ-01-CAT-M').first()).toBeVisible();
    await expect(page.getByText(/^Lỗi:/)).toHaveCount(0);

    // 4. /admin/audit-logs
    const auditResPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/v1/admin/audit-logs') &&
        res.request().method() === 'GET',
    );
    await page.getByRole('link', { name: 'Nhật ký Audit' }).click();
    await page.waitForURL((url) => url.pathname === '/admin/audit-logs');
    expect((await auditResPromise).status()).toBe(200);
    await expect(
      page.getByRole('heading', { name: /Nhật ký Audit Logs/i }),
    ).toBeVisible();
    await expect(page.getByText(/^Lỗi:/)).toHaveCount(0);

    guards.assertNoForbidden();
    guards.assertClean();
  });

  test('Flow 6 (Mobile 390x844): /, /catalog, and Cart Drawer have no horizontal overflow', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const guards = attachStrictGuards(page);
    await page.setViewportSize({ width: 390, height: 844 });

    const assertNoHorizontalOverflow = async (label: string) => {
      const dims = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(
        dims.scrollWidth,
        `${label}: scrollWidth (${dims.scrollWidth}) must be <= innerWidth (${dims.innerWidth})`,
      ).toBeLessThanOrEqual(dims.innerWidth);
    };

    // 1. Storefront /
    await page.goto('/');
    await expect(page.getByText('FAWN · FLAGSHIP 2026').first()).toBeVisible();
    await assertNoHorizontalOverflow('Home / (390x844)');

    // 2. Catalog /catalog
    const productsPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/v1/products') &&
        res.request().method() === 'GET' &&
        res.status() === 200,
    );
    await page.goto('/catalog');
    await productsPromise;
    await expect(page.getByText('Blazer Dạ Cát').first()).toBeVisible();
    await assertNoHorizontalOverflow('Catalog /catalog (390x844)');

    // 3. Cart Drawer open at 390x844
    await page.getByRole('button', { name: /Mở giỏ hàng/i }).click();
    const drawer = page.getByRole('dialog', { name: /GIỎ HÀNG|Hóa đơn giỏ/i });
    await expect(drawer).toBeVisible();

    await expect(async () => {
      const box = await drawer.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(390.5);
    }).toPass({ timeout: 3_000 });
    await assertNoHorizontalOverflow('Cart Drawer open (390x844)');

    guards.assertClean();
  });
});
