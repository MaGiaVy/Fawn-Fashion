import { ValidationPipe, VersioningType } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { JwtAuthGuard } from '../src/auth/jwt-auth.guard';
import { PermissionsGuard } from '../src/auth/permissions.guard';
import {
  ROLE_CODES,
  ROLE_PERMISSION_MATRIX,
  type RoleCode,
} from '../src/auth/rbac.constants';
import { AdminDashboardController } from '../src/dashboard/dashboard.controller';
import {
  DashboardService,
  resolveDashboardWindow,
} from '../src/dashboard/dashboard.service';
import { PrismaService } from '../src/prisma/prisma.service';

function makeAuthUser(role: RoleCode) {
  return {
    id: `01950000-0000-7000-9200-00000000000${Object.values(ROLE_CODES).indexOf(role) + 1}`,
    email: `${role.toLowerCase()}@fawn.vn`,
    fullName: `Fawn ${role}`,
    avatarUrl: null,
    roles: [role],
    permissions: ROLE_PERMISSION_MATRIX[role],
    sessionId: '01950000-0000-7000-9200-0000000000f1',
    tokenVersion: 1,
  };
}

function createDashboardMockPrisma() {
  const now = new Date();
  const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const twoDaysAgo = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000);

  const orders = [
    {
      id: '01950000-0000-7000-9300-000000000001',
      orderStatus: 'COMPLETED',
      paymentStatus: 'PAID',
      returnStatus: 'NONE',
      paymentMethod: 'ZALOPAY',
      grandTotal: 2_450_000n,
      productDiscountAmount: 150_000n,
      shippingFee: 0n,
      createdAt: oneDayAgo,
    },
    {
      id: '01950000-0000-7000-9300-000000000002',
      orderStatus: 'DELIVERED',
      paymentStatus: 'PAID',
      returnStatus: 'REQUESTED',
      paymentMethod: 'COD',
      grandTotal: 1_550_000n,
      productDiscountAmount: 0n,
      shippingFee: 30_000n,
      createdAt: twoDaysAgo,
    },
    {
      id: '01950000-0000-7000-9300-000000000003',
      orderStatus: 'PENDING_CONFIRMATION',
      paymentStatus: 'UNPAID',
      returnStatus: 'NONE',
      paymentMethod: 'COD',
      grandTotal: 980_000n,
      productDiscountAmount: 0n,
      shippingFee: 30_000n,
      createdAt: now,
    },
    {
      // Cancelled order must be excluded from gross_revenue
      id: '01950000-0000-7000-9300-000000000004',
      orderStatus: 'CANCELLED',
      paymentStatus: 'REFUNDED',
      returnStatus: 'NONE',
      paymentMethod: 'ZALOPAY',
      grandTotal: 5_000_000n,
      productDiscountAmount: 0n,
      shippingFee: 0n,
      createdAt: oneDayAgo,
    },
  ];

  const refunds = [
    {
      amount: 450_000n,
      createdAt: oneDayAgo,
    },
  ];

  const orderItems = [
    {
      variantId: '01950000-0000-7000-9400-000000000001',
      productId: '01950000-0000-7000-9400-0000000000a1',
      skuSnapshot: 'FWN-BLZ-BLK-M',
      productNameSnapshot: 'Áo Blazer Lanh Cao Cấp',
      variantLabelSnapshot: 'Đen / M',
      quantity: 2,
      lineTotal: 2_450_000n,
    },
    {
      variantId: '01950000-0000-7000-9400-000000000002',
      productId: '01950000-0000-7000-9400-0000000000a2',
      skuSnapshot: 'FWN-DRS-IVR-S',
      productNameSnapshot: 'Đầm Lụa Tối Giản',
      variantLabelSnapshot: 'Ngà / S',
      quantity: 1,
      lineTotal: 1_520_000n,
    },
  ];

  const inventoryItems = [
    {
      id: '01950000-0000-7000-9500-000000000001',
      variantId: '01950000-0000-7000-9400-000000000001',
      onHandQty: 20,
      reservedQty: 4,
      availableQty: 16,
      lowStockThreshold: 5,
      variant: {
        sku: 'FWN-BLZ-BLK-M',
        variantLabel: 'Đen / M',
        product: { name: 'Áo Blazer Lanh Cao Cấp' },
      },
    },
    {
      id: '01950000-0000-7000-9500-000000000002',
      variantId: '01950000-0000-7000-9400-000000000002',
      onHandQty: 4,
      reservedQty: 1,
      availableQty: 3,
      lowStockThreshold: 5,
      variant: {
        sku: 'FWN-DRS-IVR-S',
        variantLabel: 'Ngà / S',
        product: { name: 'Đầm Lụa Tối Giản' },
      },
    },
    {
      id: '01950000-0000-7000-9500-000000000003',
      variantId: '01950000-0000-7000-9400-000000000003',
      onHandQty: 2,
      reservedQty: 2,
      availableQty: 0,
      lowStockThreshold: 5,
      variant: {
        sku: 'FWN-TRN-SND-L',
        variantLabel: 'Cát / L',
        product: { name: 'Áo Khoác Trench 2026' },
      },
    },
  ];

  return {
    order: {
      findMany: jest.fn(async () => orders),
    },
    refund: {
      findMany: jest.fn(async () => refunds),
    },
    orderItem: {
      findMany: jest.fn(async () => orderItems),
    },
    inventoryItem: {
      findMany: jest.fn(async () => inventoryItems),
    },
  };
}

describe('Dashboard Summary & Revenue Report API (Issue #14)', () => {
  let app: NestExpressApplication;
  let currentRole: RoleCode = ROLE_CODES.ADMIN;

  beforeAll(async () => {
    const mockPrisma = createDashboardMockPrisma();
    const moduleRef = await Test.createTestingModule({
      controllers: [AdminDashboardController],
      providers: [
        DashboardService,
        { provide: PrismaService, useValue: mockPrisma },
        PermissionsGuard,
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (ctx: {
          switchToHttp: () => { getRequest: () => { user?: unknown } };
        }) => {
          ctx.switchToHttp().getRequest().user = makeAuthUser(currentRole);
          return true;
        },
      })
      .compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    app.setGlobalPrefix('api');
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('resolves Asia/Ho_Chi_Minh window buckets accurately for 7d, 30d, 90d, 12m', () => {
    const fixedNow = new Date('2026-12-28T02:00:00.000Z');
    expect(resolveDashboardWindow('7d', fixedNow).buckets).toHaveLength(7);
    expect(resolveDashboardWindow('30d', fixedNow).buckets).toHaveLength(30);
    expect(resolveDashboardWindow('90d', fixedNow).buckets).toHaveLength(90);
    const m12 = resolveDashboardWindow('12m', fixedNow);
    expect(m12.buckets).toHaveLength(12);
    expect(m12.period.granularity).toBe('month');
    expect(m12.period.timezone).toBe('Asia/Ho_Chi_Minh');
  });

  it('computes exact BIGINT VND metrics for ADMIN across sales, orders, top products, and inventory', async () => {
    currentRole = ROLE_CODES.ADMIN;
    const res = await request(app.getHttpServer())
      .get('/api/v1/admin/dashboard/summary?range=30d')
      .expect(200);

    const data = res.body.data;
    expect(data.period.range).toBe('30d');
    // Paid non-cancelled orders: 2_450_000 + 1_550_000 = 4_000_000
    expect(data.sales.gross_revenue).toBe(4_000_000);
    expect(data.sales.total_refunded).toBe(450_000);
    expect(data.sales.net_revenue).toBe(3_550_000);
    expect(data.sales.avg_order_value).toBe(2_000_000);
    expect(data.sales.paid_orders_count).toBe(2);
    expect(data.sales.daily_series).toHaveLength(30);
    expect(data.sales.payment_methods).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ method: 'ZALOPAY', orders: 1, amount: 2_450_000 }),
        expect.objectContaining({ method: 'COD', orders: 1, amount: 1_550_000 }),
      ]),
    );

    expect(data.orders.total).toBe(4);
    expect(data.orders.completed).toBe(1);
    expect(data.orders.delivered).toBe(1);
    expect(data.orders.pending_confirmation).toBe(1);
    expect(data.orders.cancelled).toBe(1);
    expect(data.orders.pending_returns).toBe(1);
    expect(data.orders).not.toHaveProperty('shipped');

    expect(data.top_products).toHaveLength(2);
    expect(data.top_products[0]).toMatchObject({
      sku: 'FWN-BLZ-BLK-M',
      units_sold: 2,
      revenue: 2_450_000,
    });

    expect(data.inventory).toMatchObject({
      total_skus: 3,
      total_on_hand: 26,
      total_reserved: 7,
      total_available: 19,
      low_stock_sku_count: 2,
      out_of_stock_sku_count: 1,
    });
    expect(data.inventory.low_stock_alerts[0].stock_status).toBe('OUT_OF_STOCK');
  });

  it('rejects CUSTOMER with 403 AUTH_FORBIDDEN on dashboard & revenue report', async () => {
    currentRole = ROLE_CODES.CUSTOMER;
    const sumRes = await request(app.getHttpServer())
      .get('/api/v1/admin/dashboard/summary')
      .expect(403);
    expect(sumRes.body.error.code).toBe('AUTH_FORBIDDEN');

    await request(app.getHttpServer())
      .get('/api/v1/admin/reports/revenue')
      .expect(403);
  });

  it('enforces RBAC widget isolation for ORDER_STAFF, CS_STAFF, and WAREHOUSE_MANAGER', async () => {
    currentRole = ROLE_CODES.ORDER_STAFF;
    const ordRes = await request(app.getHttpServer())
      .get('/api/v1/admin/dashboard/summary?range=7d')
      .expect(200);
    expect(ordRes.body.data.sales).toBeNull();
    expect(ordRes.body.data.inventory).toBeNull();
    expect(ordRes.body.data.top_products).toEqual([]);
    expect(ordRes.body.data.orders.total).toBe(4);
    await request(app.getHttpServer())
      .get('/api/v1/admin/reports/revenue')
      .expect(403);

    currentRole = ROLE_CODES.WAREHOUSE_MANAGER;
    const whRes = await request(app.getHttpServer())
      .get('/api/v1/admin/dashboard/summary?range=7d')
      .expect(200);
    expect(whRes.body.data.sales).toBeNull();
    expect(whRes.body.data.orders).toBeNull();
    expect(whRes.body.data.top_products).toEqual([]);
    expect(whRes.body.data.inventory.low_stock_sku_count).toBe(2);
    await request(app.getHttpServer())
      .get('/api/v1/admin/reports/revenue')
      .expect(403);

    currentRole = ROLE_CODES.CS_STAFF;
    const csRes = await request(app.getHttpServer())
      .get('/api/v1/admin/dashboard/summary?range=7d')
      .expect(200);
    expect(csRes.body.data.sales).toBeNull();
    expect(csRes.body.data.inventory).toBeNull();
    expect(csRes.body.data.top_products).toEqual([]);
    expect(csRes.body.data.orders.pending_returns).toBe(1);
    await request(app.getHttpServer())
      .get('/api/v1/admin/reports/revenue')
      .expect(403);
  });

  it('validates query DTO strictly (rejects invalid range and unknown params)', async () => {
    currentRole = ROLE_CODES.ADMIN;
    await request(app.getHttpServer())
      .get('/api/v1/admin/dashboard/summary?range=365d')
      .expect(400);

    await request(app.getHttpServer())
      .get('/api/v1/admin/dashboard/summary?range=7d&inject=1')
      .expect(400);
  });

  it('exports UTF-8 BOM CSV revenue report for ADMIN & SUPER_ADMIN', async () => {
    currentRole = ROLE_CODES.SUPER_ADMIN;
    const res = await request(app.getHttpServer())
      .get('/api/v1/admin/reports/revenue?range=7d&export=csv')
      .expect(200);

    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.text).toContain('Doanh_thu_thuan_VND');
    expect(res.text).toContain('TONG_CONG,4,2,4000000,150000,30000,450000,3550000');
  });

  it('neutralizes CSV formula injection (=,+,-,@) and preserves negative net_revenue matching TONG_CONG', async () => {
    const fixedNow = new Date('2026-12-28T05:00:00.000Z');
    const negPrisma = {
      order: {
        findMany: jest.fn(async () => [
          {
            orderStatus: 'COMPLETED',
            paymentStatus: 'PAID',
            grandTotal: 1_000_000n,
            productDiscountAmount: 0n,
            shippingFee: 0n,
            createdAt: new Date('2026-12-27T05:00:00.000Z'),
          },
        ]),
      },
      refund: {
        findMany: jest.fn(async () => [
          {
            amount: 1_500_000n,
            createdAt: new Date('2026-12-28T05:00:00.000Z'),
          },
        ]),
      },
      orderItem: { findMany: jest.fn(async () => []) },
      inventoryItem: { findMany: jest.fn(async () => []) },
    };
    const svc = new DashboardService(negPrisma as unknown as PrismaService);

    // Negative net_revenue in bucket and totals must match sum of rows
    const report = await svc.getRevenueReport('7d', fixedNow);
    const sumRowNet = report.rows.reduce((acc, r) => acc + r.net_revenue, 0);
    expect(report.totals.net_revenue).toBe(-500_000);
    expect(sumRowNet).toBe(report.totals.net_revenue);
    expect(
      report.rows.some(
        (r) => r.bucket === '2026-12-28' && r.net_revenue === -1_500_000,
      ),
    ).toBe(true);

    // CSV formula injection neutralization for =, +, -, @
    const injectedCsv = svc.formatRevenueCsv({
      ...report,
      rows: [
        { ...report.rows[0], bucket: '=CMD|" /C calc"!A0' },
        { ...report.rows[0], bucket: '+SUM(1,2)' },
        { ...report.rows[0], bucket: '-2+3' },
        { ...report.rows[0], bucket: '@HYPERLINK("http://x")' },
      ],
    });
    expect(injectedCsv).toContain(`"'=CMD|"" /C calc""!A0"`);
    expect(injectedCsv).toContain(`'+SUM(1,2)`);
    expect(injectedCsv).toContain(`'-2+3`);
    expect(injectedCsv).toContain(`"'@HYPERLINK(""http://x"")"`);
    expect(injectedCsv).toContain('TONG_CONG,1,1,1000000,0,0,1500000,-500000');
  });
});
