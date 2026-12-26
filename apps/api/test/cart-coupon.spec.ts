import { HttpStatus, ValidationPipe, VersioningType } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import type { Prisma } from '@prisma/client';
import * as cookieParser from 'cookie-parser';
import * as request from 'supertest';
import { JwtAuthGuard } from '../src/auth/jwt-auth.guard';
import { OptionalJwtAuthGuard } from '../src/auth/optional-jwt-auth.guard';
import { PermissionsGuard } from '../src/auth/permissions.guard';
import {
  ROLE_CODES,
  ROLE_PERMISSION_MATRIX,
  type RoleCode,
} from '../src/auth/rbac.constants';
import { CartController } from '../src/cart/cart.controller';
import { CartService } from '../src/cart/cart.service';
import {
  ProductsService,
  type CatalogVariantForCart,
} from '../src/catalog/products.service';
import { buildPaginationMeta } from '../src/common/api-response';
import {
  AdminCouponController,
  CouponController,
} from '../src/coupon/coupon.controller';
import { CouponService } from '../src/coupon/coupon.service';
import { InventoryService } from '../src/inventory/inventory.service';
import { PrismaService } from '../src/prisma/prisma.service';

function makeUser(role: RoleCode) {
  return {
    id:
      role === ROLE_CODES.CUSTOMER
        ? '01950000-0000-7000-9000-0000000000c1'
        : '01950000-0000-7000-9000-0000000000a1',
    email: `${role.toLowerCase()}@fawn.vn`,
    fullName: role,
    avatarUrl: null,
    roles: [role],
    permissions: ROLE_PERMISSION_MATRIX[role],
    sessionId: '01950000-0000-7000-9000-0000000000f1',
    tokenVersion: 1,
  };
}

function emptyCartView(anonId: string | null = null) {
  return {
    cart_id: '01950000-0000-7000-9000-00000000ca01',
    anonymous_session_id: anonId,
    items: [],
    applied_coupons: [],
    coupon_messages: [],
    summary: {
      selected_items_count: 0,
      selected_total_qty: 0,
      subtotal: 0,
      product_discount: 0,
      shipping_discount: 0,
      estimated_total: 0,
      has_blocking_issues: false,
      has_price_changes: false,
    },
  };
}

function createCartCouponHttpApp() {
  const mintedAnonUuid = '01950000-0000-7000-9000-00000000a111';
  const cartServiceMock = {
    getCart: jest.fn().mockResolvedValue(emptyCartView(null)),
    addItem: jest.fn().mockImplementation(async (identity: { anonymousSessionId?: string | null }) => ({
      cart: emptyCartView(identity.anonymousSessionId ?? mintedAnonUuid),
      anonymous_session_id: identity.anonymousSessionId ?? mintedAnonUuid,
    })),
    updateItem: jest.fn().mockResolvedValue(emptyCartView(null)),
    changeVariant: jest.fn().mockResolvedValue(emptyCartView(null)),
    removeItem: jest.fn().mockResolvedValue(emptyCartView(null)),
    bulkRemove: jest.fn().mockResolvedValue(emptyCartView(null)),
    mergeGuestCartToUser: jest.fn().mockResolvedValue({
      merged: true,
      merged_items_count: 1,
      cart: emptyCartView(null),
      warnings: [],
    }),
    validateForCheckout: jest.fn().mockResolvedValue(emptyCartView(null)),
    applyCoupon: jest.fn().mockResolvedValue(emptyCartView(null)),
    removeCoupon: jest.fn().mockResolvedValue(emptyCartView(null)),
  };
  const couponServiceMock = {
    preview: jest.fn(),
    listAvailable: jest.fn().mockResolvedValue([]),
    adminList: jest.fn().mockResolvedValue({
      items: [{ id: '01950000-0000-7000-b000-000000001968', code: 'FAWN1968' }],
      meta: buildPaginationMeta(1, 20, 1),
    }),
    adminGet: jest.fn(),
    adminCreate: jest.fn(),
    adminUpdate: jest.fn(),
    adminUpdateStatus: jest.fn(),
    adminUsages: jest.fn().mockResolvedValue({
      items: [],
      meta: buildPaginationMeta(1, 20, 0),
    }),
  };
  return { cartServiceMock, couponServiceMock, mintedAnonUuid };
}

async function bootstrapHttpApp(opts: {
  cartServiceMock: Record<string, unknown>;
  couponServiceMock: Record<string, unknown>;
  user?: unknown;
}) {
  const builder = Test.createTestingModule({
    imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100 }])],
    controllers: [CartController, CouponController, AdminCouponController],
    providers: [
      { provide: CartService, useValue: opts.cartServiceMock },
      { provide: CouponService, useValue: opts.couponServiceMock },
      { provide: PrismaService, useValue: {} },
      { provide: InventoryService, useValue: {} },
      { provide: ProductsService, useValue: {} },
      PermissionsGuard,
      { provide: APP_GUARD, useClass: ThrottlerGuard },
    ],
  })
    .overrideGuard(JwtAuthGuard)
    .useValue({
      canActivate: (ctx: {
        switchToHttp: () => { getRequest: () => Record<string, unknown> };
      }) => {
        const req = ctx.switchToHttp().getRequest();
        if (!opts.user) {
          const err = Object.assign(new Error('Unauthorized'), { status: 401 });
          throw err;
        }
        req.user = opts.user;
        return true;
      },
    })
    .overrideGuard(OptionalJwtAuthGuard)
    .useValue({
      canActivate: (ctx: {
        switchToHttp: () => { getRequest: () => Record<string, unknown> };
      }) => {
        const req = ctx.switchToHttp().getRequest();
        if (opts.user) req.user = opts.user;
        return true;
      },
    });

  const moduleRef = await builder.compile();

  const app = moduleRef.createNestApplication<NestExpressApplication>();
  app.set('trust proxy', 1);
  app.use(cookieParser());
  app.setGlobalPrefix('api', { exclude: ['health'] });
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  await app.init();
  return app;
}

describe('Cart & Coupon (Issue #7)', () => {
  jest.setTimeout(15_000);
  const originalSecret = process.env.JWT_ACCESS_SECRET;
  beforeAll(() => {
    process.env.JWT_ACCESS_SECRET = 'test-only-jwt-access-secret-minimum-32-chars';
  });
  afterAll(() => {
    if (originalSecret === undefined) delete process.env.JWT_ACCESS_SECRET;
    else process.env.JWT_ACCESS_SECRET = originalSecret;
  });

  describe('Supertest HTTP: DTO/ValidationPipe + UUID hygiene + RBAC & Pagination', () => {
    it('rejects extra fields on cart add item (ValidationPipe forbidNonWhitelisted)', async () => {
      const { cartServiceMock, couponServiceMock } = createCartCouponHttpApp();
      const app = await bootstrapHttpApp({
        cartServiceMock,
        couponServiceMock,
        user: makeUser(ROLE_CODES.CUSTOMER),
      });
      try {
        const res = await request(app.getHttpServer())
          .post('/api/v1/cart/items')
          .send({
            sku_id: '01950000-0000-7000-9000-000000000001',
            quantity: 1,
            user_id: 'hack',
          });
        expect(res.status).toBe(HttpStatus.BAD_REQUEST);
        expect(cartServiceMock.addItem).not.toHaveBeenCalled();
      } finally {
        await app.close();
      }
    });

    it('rejects extra fields and 3-char code on admin coupon create', async () => {
      const { cartServiceMock, couponServiceMock } = createCartCouponHttpApp();
      const app = await bootstrapHttpApp({
        cartServiceMock,
        couponServiceMock,
        user: makeUser(ROLE_CODES.SUPER_ADMIN),
      });
      try {
        const extraFieldRes = await request(app.getHttpServer())
          .post('/api/v1/admin/coupons')
          .send({
            code: 'FAWN1968',
            name: 'Fawn 1968',
            discount_type: 'PERCENTAGE',
            discount_value: 10,
            max_discount_amount: 100000,
            starts_at: '2026-01-01T00:00:00.000Z',
            ends_at: '2027-12-31T00:00:00.000Z',
            is_admin: true,
            used_count: 999,
          });
        expect(extraFieldRes.status).toBe(HttpStatus.BAD_REQUEST);

        const shortCodeRes = await request(app.getHttpServer())
          .post('/api/v1/admin/coupons')
          .send({
            code: 'ABC',
            name: 'Short Code',
            discount_type: 'PERCENTAGE',
            discount_value: 10,
            max_discount_amount: 100000,
            starts_at: '2026-01-01T00:00:00.000Z',
            ends_at: '2027-12-31T00:00:00.000Z',
          });
        expect(shortCodeRes.status).toBe(HttpStatus.BAD_REQUEST);
        expect(couponServiceMock.adminCreate).not.toHaveBeenCalled();
      } finally {
        await app.close();
      }
    });

    it('sanitizes malformed anonymous_session_id cookie (no 500) and rejects non-UUID path params with 400', async () => {
      const { cartServiceMock, couponServiceMock, mintedAnonUuid } =
        createCartCouponHttpApp();
      const app = await bootstrapHttpApp({
        cartServiceMock,
        couponServiceMock,
      });
      try {
        const getRes = await request(app.getHttpServer())
          .get('/api/v1/cart')
          .set('Cookie', ['anonymous_session_id=not-a-valid-uuid-at-all']);
        expect(getRes.status).toBe(HttpStatus.OK);
        expect(cartServiceMock.getCart).toHaveBeenCalledWith({
          userId: null,
          anonymousSessionId: null,
        });

        const addRes = await request(app.getHttpServer())
          .post('/api/v1/cart/items')
          .set('Cookie', ['anonymous_session_id=malformed-garbage'])
          .send({
            sku_id: '01950000-0000-7000-9000-000000000001',
            quantity: 1,
          });
        expect(addRes.status).toBe(HttpStatus.CREATED);
        expect(cartServiceMock.addItem).toHaveBeenCalledWith(
          { userId: null, anonymousSessionId: null },
          {
            sku_id: '01950000-0000-7000-9000-000000000001',
            quantity: 1,
          },
        );
        const rawCookies: unknown = addRes.headers['set-cookie'];
        const setCookie = Array.isArray(rawCookies)
          ? rawCookies.join(';')
          : String(rawCookies ?? '');
        expect(setCookie).toContain(`anonymous_session_id=${mintedAnonUuid}`);
        expect(setCookie).toContain('HttpOnly');

        const badParamRes = await request(app.getHttpServer())
          .patch('/api/v1/cart/items/not-a-uuid')
          .send({ quantity: 2 });
        expect(badParamRes.status).toBe(HttpStatus.BAD_REQUEST);
        expect(cartServiceMock.updateItem).not.toHaveBeenCalled();
      } finally {
        await app.close();
      }
    });

    it('blocks CUSTOMER from admin coupon endpoints and returns top-level pagination meta for ADMIN', async () => {
      const { cartServiceMock, couponServiceMock } = createCartCouponHttpApp();
      const customerApp = await bootstrapHttpApp({
        cartServiceMock,
        couponServiceMock,
        user: makeUser(ROLE_CODES.CUSTOMER),
      });
      try {
        const res = await request(customerApp.getHttpServer()).get(
          '/api/v1/admin/coupons',
        );
        expect([HttpStatus.FORBIDDEN, HttpStatus.UNAUTHORIZED]).toContain(
          res.status,
        );
        expect(couponServiceMock.adminList).not.toHaveBeenCalled();
      } finally {
        await customerApp.close();
      }

      const adminApp = await bootstrapHttpApp({
        cartServiceMock,
        couponServiceMock,
        user: makeUser(ROLE_CODES.ADMIN),
      });
      try {
        const listRes = await request(adminApp.getHttpServer()).get(
          '/api/v1/admin/coupons',
        );
        expect(listRes.status).toBe(HttpStatus.OK);
        expect(Array.isArray(listRes.body.data)).toBe(true);
        expect(listRes.body.meta).toMatchObject({
          page: 1,
          limit: 20,
          total_items: 1,
          total_pages: 1,
        });

        const badAdminId = await request(adminApp.getHttpServer()).get(
          '/api/v1/admin/coupons/invalid-uuid',
        );
        expect(badAdminId.status).toBe(HttpStatus.BAD_REQUEST);
      } finally {
        await adminApp.close();
      }
    });

    it('passes authenticated user identity + valid UUID cookie to cart merge endpoint', async () => {
      const { cartServiceMock, couponServiceMock } = createCartCouponHttpApp();
      const user = makeUser(ROLE_CODES.CUSTOMER);
      const validAnon = '01950000-0000-7000-9000-000000000abc';
      const app = await bootstrapHttpApp({
        cartServiceMock,
        couponServiceMock,
        user,
      });
      try {
        const res = await request(app.getHttpServer())
          .post('/api/v1/cart/merge')
          .set('Cookie', [`anonymous_session_id=${validAnon}`])
          .send({ user_id: 'someone-else' });
        expect(res.status).toBe(HttpStatus.OK);
        expect(cartServiceMock.mergeGuestCartToUser).toHaveBeenCalledWith(
          user.id,
          validAnon,
        );
      } finally {
        await app.close();
      }
    });
  });

  describe('CouponService: stacking, 3-level category scope, privacy, admin locks & TC-EDGE-08 concurrency + releaseUsage', () => {
    function makeCouponRow(overrides: Record<string, unknown> = {}) {
      return {
        id: '01950000-0000-7000-b000-000000000001',
        code: 'FAWN10',
        name: 'Ưu đãi Fawn 10%',
        description: null,
        discountType: 'PERCENTAGE',
        discountValue: 10n,
        maxDiscountAmount: 100_000n,
        minOrderAmount: 0n,
        scopeType: 'ALL_SHOP',
        maxUses: null,
        usedCount: 0,
        maxUsesPerCustomer: 5,
        isPublic: true,
        status: 'ACTIVE',
        startsAt: new Date('2026-01-01T00:00:00Z'),
        endsAt: new Date('2028-01-01T00:00:00Z'),
        createdBy: null,
        createdAt: new Date('2026-01-01T00:00:00Z'),
        updatedAt: new Date('2026-01-01T00:00:00Z'),
        deletedAt: null,
        scopes: [],
        ...overrides,
      };
    }

    function makeProductsMock(
      overrides?: Record<string, Partial<CatalogVariantForCart>>,
    ): ProductsService {
      return {
        findVariantsForCart: jest.fn(async (ids: string[]) => {
          const map = new Map<string, CatalogVariantForCart>();
          for (const id of ids) {
            const ov = overrides?.[id] ?? {};
            map.set(id, {
              variantId: id,
              sku: ov.sku ?? `SKU-${id}`,
              variantLabel: ov.variantLabel ?? 'Cát Sa Mạc / M',
              productId: ov.productId ?? 'prod-1',
              productName: ov.productName ?? 'Blazer Dạ Cát',
              productSlug: ov.productSlug ?? 'blazer-da-cat',
              categoryId: ov.categoryId ?? 'cat-l2',
              categoryIds: ov.categoryIds ?? ['cat-l0', 'cat-l1', 'cat-l2'],
              currentPrice: ov.currentPrice ?? 500_000,
              compareAtPrice: ov.compareAtPrice ?? 650_000,
              thumbnailUrl: ov.thumbnailUrl ?? '/images/look_blazer_sand.jpg',
              isPurchasable: ov.isPurchasable ?? true,
            });
          }
          return map;
        }),
      } as unknown as ProductsService;
    }

    function makeCouponPrisma(coupons: Array<Record<string, unknown>>): PrismaService {
      return {
        coupon: {
          findFirst: jest.fn(
            async (args: { where: { code?: string; id?: string } }) =>
              coupons.find(
                (c) =>
                  c['deletedAt'] == null &&
                  ((args.where.code && c['code'] === args.where.code) ||
                    (args.where.id && c['id'] === args.where.id)),
              ) ?? null,
          ),
          findMany: jest.fn(async () => coupons),
          update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
            const row = coupons.find((c) => c['id'] === where.id);
            if (row) Object.assign(row, data);
            return row;
          }),
        },
        couponScope: {
          deleteMany: jest.fn(),
          create: jest.fn(),
        },
        couponUsage: {
          count: jest.fn().mockResolvedValue(0),
        },
        $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
          fn({
            coupon: {
              update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
                const row = coupons.find((c) => c['id'] === where.id);
                if (row) Object.assign(row, data);
                return row;
              }),
            },
            couponScope: { deleteMany: jest.fn(), create: jest.fn() },
          }),
        ),
      } as unknown as PrismaService;
    }

    it('allows stacking 1 discount + 1 freeship coupon and matches 3-level ancestor category scope', async () => {
      const catCoupon = makeCouponRow({
        id: '01950000-0000-7000-b000-000000000010',
        code: 'FAWN10',
        discountType: 'PERCENTAGE',
        discountValue: 10n,
        maxDiscountAmount: 80_000n,
        scopeType: 'SPECIFIC_CATEGORIES',
        scopes: [{ id: 's1', couponId: 'c1', targetType: 'CATEGORY', targetId: 'cat-l0' }],
      });
      const freeship = makeCouponRow({
        id: '01950000-0000-7000-b000-000000001968',
        code: 'FAWN1968',
        discountType: 'FREE_SHIPPING',
        discountValue: 0n,
        maxDiscountAmount: 30_000n,
      });
      const service = new CouponService(
        makeCouponPrisma([catCoupon, freeship]),
        makeProductsMock(),
      );
      const result = await service.preview({
        codes: ['FAWN10', 'FAWN1968'],
        items: [{ sku_id: 'sku-1', quantity: 2 }],
        shipping_fee: 35_000,
      });
      expect(result.applied_coupons).toHaveLength(2);
      // 10% of 1,000,000 = 100,000 capped at 80,000
      expect(result.total_product_discount).toBe(80_000);
      // shipping 35,000 capped at 30,000
      expect(result.total_shipping_discount).toBe(30_000);
      expect(result.estimated_grand_total).toBe(925_000);
    });

    it('blocks stacking 2 discount coupons (same type group)', async () => {
      const c1 = makeCouponRow({
        id: 'c1',
        code: 'SALE10',
        discountType: 'PERCENTAGE',
        discountValue: 10n,
        maxDiscountAmount: 50_000n,
      });
      const c2 = makeCouponRow({
        id: 'c2',
        code: 'SALE20K',
        discountType: 'FIXED_AMOUNT',
        discountValue: 20_000n,
      });
      const service = new CouponService(
        makeCouponPrisma([c1, c2]),
        makeProductsMock(),
      );
      await expect(
        service.preview({
          codes: ['SALE10', 'SALE20K'],
          items: [{ sku_id: 'sku-1', quantity: 1 }],
          shipping_fee: 0,
        }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({
          error: expect.objectContaining({ code: 'COUPON_STACKING_NOT_ALLOWED' }),
        }),
      });
    });

    it('rejects expired, depleted, and under-minimum coupons, and never allows negative totals', async () => {
      const service = new CouponService(
        makeCouponPrisma([
          makeCouponRow({
            code: 'OLD2020',
            endsAt: new Date('2020-01-01T00:00:00Z'),
          }),
          makeCouponRow({ code: 'LIMIT10', maxUses: 10, usedCount: 10 }),
          makeCouponRow({
            code: 'BIGORDER',
            discountType: 'FIXED_AMOUNT',
            discountValue: 50_000n,
            minOrderAmount: 1_000_000n,
          }),
          makeCouponRow({
            code: 'HUGEFIX',
            discountType: 'FIXED_AMOUNT',
            discountValue: 900_000n,
            minOrderAmount: 0n,
          }),
        ]),
        makeProductsMock(),
      );

      await expect(
        service.preview({
          codes: ['OLD2020'],
          items: [{ sku_id: 'sku-1', quantity: 1 }],
          shipping_fee: 0,
        }),
      ).rejects.toMatchObject({ errorCode: 'COUPON_EXPIRED_OR_INACTIVE' });

      await expect(
        service.preview({
          codes: ['LIMIT10'],
          items: [{ sku_id: 'sku-1', quantity: 1 }],
          shipping_fee: 0,
        }),
      ).rejects.toMatchObject({ errorCode: 'COUPON_EXHAUSTED' });

      await expect(
        service.preview({
          codes: ['BIGORDER'],
          items: [{ sku_id: 'sku-1', quantity: 1 }],
          shipping_fee: 0,
        }),
      ).rejects.toMatchObject({ errorCode: 'COUPON_MIN_ORDER_NOT_MET' });

      // FIXED_AMOUNT 900k on 500k subtotal -> capped at 500k, never negative or eating shipping
      const capped = await service.preview({
        codes: ['HUGEFIX'],
        items: [{ sku_id: 'sku-1', quantity: 1 }],
        shipping_fee: 30_000,
      });
      expect(capped.total_product_discount).toBe(500_000);
      expect(capped.estimated_grand_total).toBe(30_000);
    });

    it('hides max_uses & used_count in listAvailable and enforces adminUpdate locks when used_count > 0', async () => {
      const activeUsed = makeCouponRow({
        id: '01950000-0000-7000-b000-000000000099',
        code: 'FAWN1968',
        minOrderAmount: 600_000n,
        maxUses: 100,
        usedCount: 5,
      });
      const service = new CouponService(
        makeCouponPrisma([activeUsed]),
        makeProductsMock(),
      );

      const publicList = await service.listAvailable(null, 450_000);
      expect(publicList).toHaveLength(1);
      expect(publicList[0]).not.toHaveProperty('max_uses');
      expect(publicList[0]).not.toHaveProperty('used_count');
      expect(publicList[0].remaining_to_min_order).toBe(150_000);
      expect(publicList[0].is_eligible).toBe(false);

      // Percentage > 90% rejected
      await expect(
        service.adminCreate(
          {
            code: 'OVER95',
            name: 'Over 95%',
            discount_type: 'PERCENTAGE',
            discount_value: 95,
            max_discount_amount: 100_000,
            starts_at: '2026-01-01T00:00:00.000Z',
            ends_at: '2027-12-31T00:00:00.000Z',
          },
          'admin-1',
        ),
      ).rejects.toMatchObject({ errorCode: 'VALIDATION_ERROR' });

      // When usedCount > 0: modifying min_order_amount or shrinking ends_at to past is blocked
      await expect(
        service.adminUpdate(String(activeUsed.id), { min_order_amount: 100_000 }),
      ).rejects.toMatchObject({ errorCode: 'VALIDATION_ERROR' });

      await expect(
        service.adminUpdate(String(activeUsed.id), {
          ends_at: '2020-01-01T00:00:00.000Z',
        }),
      ).rejects.toMatchObject({ errorCode: 'VALIDATION_ERROR' });
    });

    it('TC-EDGE-08: enforces atomic max_uses last-slot race, per-customer advisory lock race, real discount_amount, and idempotent releaseUsage', async () => {
      // Stateful mutex-backed transactional harness simulating Postgres FOR UPDATE + pg_advisory_xact_lock
      let txChain: Promise<unknown> = Promise.resolve();
      const withTxLock = <T>(fn: () => Promise<T>): Promise<T> => {
        const next = txChain.then(fn, fn);
        txChain = next.then(
          () => undefined,
          () => undefined,
        );
        return next;
      };

      const couponsDb = new Map<
        string,
        {
          id: string;
          code: string;
          name: string;
          description: string | null;
          discount_type: 'PERCENTAGE' | 'FIXED_AMOUNT' | 'FREE_SHIPPING';
          discount_value: bigint;
          max_discount_amount: bigint | null;
          min_order_amount: bigint;
          scope_type: 'ALL_SHOP' | 'SPECIFIC_CATEGORIES' | 'SPECIFIC_PRODUCTS';
          max_uses: number | null;
          used_count: number;
          max_uses_per_customer: number;
          is_public: boolean;
          status: 'ACTIVE' | 'DEPLETED';
          starts_at: Date;
          ends_at: Date;
          deleted_at: null;
        }
      >();

      couponsDb.set('FLASH50K', {
        id: '01950000-0000-7000-b000-000000000f50',
        code: 'FLASH50K',
        name: 'Flash 50K',
        description: null,
        discount_type: 'FIXED_AMOUNT',
        discount_value: 50_000n,
        max_discount_amount: null,
        min_order_amount: 300_000n,
        scope_type: 'ALL_SHOP',
        max_uses: 100,
        used_count: 99,
        max_uses_per_customer: 1,
        is_public: true,
        status: 'ACTIVE',
        starts_at: new Date('2026-01-01T00:00:00Z'),
        ends_at: new Date('2028-01-01T00:00:00Z'),
        deleted_at: null,
      });

      couponsDb.set('WELCOME20', {
        id: '01950000-0000-7000-b000-000000000e20',
        code: 'WELCOME20',
        name: 'Welcome 20%',
        description: null,
        discount_type: 'PERCENTAGE',
        discount_value: 20n,
        max_discount_amount: 80_000n,
        min_order_amount: 300_000n,
        scope_type: 'ALL_SHOP',
        max_uses: 500,
        used_count: 0,
        max_uses_per_customer: 1,
        is_public: true,
        status: 'ACTIVE',
        starts_at: new Date('2026-01-01T00:00:00Z'),
        ends_at: new Date('2028-01-01T00:00:00Z'),
        deleted_at: null,
      });

      const usagesDb: Array<{
        id: string;
        couponId: string;
        userId: string;
        orderId: string;
        discountAmount: bigint;
        status: 'APPLIED' | 'RELEASED';
        releasedAt: Date | null;
      }> = [];

      const makeTx = (): Prisma.TransactionClient =>
        ({
          $queryRaw: jest.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
            const sql = strings.join('?');
            if (sql.includes('FROM coupons') && sql.includes('FOR UPDATE')) {
              const code = String(values[0]);
              const c = couponsDb.get(code);
              return c ? [{ ...c }] : [];
            }
            if (sql.includes('WITH released AS')) {
              const orderId = String(values[0]);
              const countsByCoupon = new Map<string, number>();
              for (const u of usagesDb) {
                if (u.orderId === orderId && u.status === 'APPLIED') {
                  u.status = 'RELEASED';
                  u.releasedAt = new Date();
                  countsByCoupon.set(
                    u.couponId,
                    (countsByCoupon.get(u.couponId) ?? 0) + 1,
                  );
                }
              }
              const out: Array<{ coupon_id: string; released_cnt: number }> = [];
              for (const c of couponsDb.values()) {
                const cnt = countsByCoupon.get(c.id) ?? 0;
                if (cnt > 0) {
                  c.used_count = Math.max(0, c.used_count - cnt);
                  if (
                    c.status === 'DEPLETED' &&
                    c.ends_at >= new Date() &&
                    (c.max_uses === null || c.used_count < c.max_uses)
                  ) {
                    c.status = 'ACTIVE';
                  }
                  out.push({ coupon_id: c.id, released_cnt: cnt });
                }
              }
              return out;
            }
            return [];
          }),
          $executeRaw: jest.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
            const sql = strings.join('?');
            if (sql.includes('pg_advisory_xact_lock')) {
              return 1;
            }
            if (sql.includes('UPDATE coupons')) {
              const couponId = String(values[0]);
              const c = Array.from(couponsDb.values()).find((r) => r.id === couponId);
              if (
                !c ||
                c.status !== 'ACTIVE' ||
                (c.max_uses !== null && c.used_count >= c.max_uses)
              ) {
                return 0;
              }
              c.used_count += 1;
              if (c.max_uses !== null && c.used_count >= c.max_uses) {
                c.status = 'DEPLETED';
              }
              return 1;
            }
            return 0;
          }),
          couponScope: {
            findMany: jest.fn().mockResolvedValue([]),
          },
          couponUsage: {
            count: jest.fn(
              async ({
                where,
              }: {
                where: { couponId: string; userId: string; status: string };
              }) =>
                usagesDb.filter(
                  (u) =>
                    u.couponId === where.couponId &&
                    u.userId === where.userId &&
                    u.status === where.status,
                ).length,
            ),
            create: jest.fn(
              async ({
                data,
              }: {
                data: {
                  id: string;
                  couponId: string;
                  userId: string;
                  orderId: string;
                  discountAmount: bigint;
                  status: 'APPLIED';
                };
              }) => {
                usagesDb.push({ ...data, releasedAt: null });
                return data;
              },
            ),
          },
        }) as unknown as Prisma.TransactionClient;

      const service = new CouponService({} as PrismaService, makeProductsMock());

      // Branch A: 10 concurrent customers fight for the 100th (last) slot of FLASH50K
      const raceA = await Promise.allSettled(
        Array.from({ length: 10 }, (_, idx) =>
          withTxLock(() =>
            service.beginUsage(makeTx(), {
              couponCode: 'FLASH50K',
              userId: `01950000-0000-7000-9000-000000000c${String(idx).padStart(2, '0')}`,
              orderId: `01950000-0000-7000-d000-000000000a${String(idx).padStart(2, '0')}`,
              items: [{ sku_id: 'sku-1', quantity: 1 }],
            }),
          ),
        ),
      );

      const fulfilledA = raceA.filter(
        (r): r is PromiseFulfilledResult<Awaited<ReturnType<CouponService['beginUsage']>>> =>
          r.status === 'fulfilled',
      );
      const rejectedA = raceA.filter((r) => r.status === 'rejected');
      expect(fulfilledA).toHaveLength(1);
      expect(rejectedA).toHaveLength(9);
      expect(fulfilledA[0].value.discount_amount).toBe(50_000);
      expect(couponsDb.get('FLASH50K')?.used_count).toBe(100);
      expect(couponsDb.get('FLASH50K')?.status).toBe('DEPLETED');

      const flashUsage = usagesDb.find(
        (u) => u.couponId === couponsDb.get('FLASH50K')!.id,
      );
      expect(flashUsage?.discountAmount).toBe(50_000n);

      // Branch B: 1 customer opens 2 tabs concurrently for WELCOME20 (maxUsesPerCustomer = 1)
      const sameUser = '01950000-0000-7000-9000-000000000c99';
      const raceB = await Promise.allSettled([
        withTxLock(() =>
          service.beginUsage(makeTx(), {
            couponCode: 'WELCOME20',
            userId: sameUser,
            orderId: '01950000-0000-7000-d000-000000000b01',
            items: [{ sku_id: 'sku-1', quantity: 1 }],
          }),
        ),
        withTxLock(() =>
          service.beginUsage(makeTx(), {
            couponCode: 'WELCOME20',
            userId: sameUser,
            orderId: '01950000-0000-7000-d000-000000000b02',
            items: [{ sku_id: 'sku-1', quantity: 1 }],
          }),
        ),
      ]);
      expect(raceB.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(raceB.filter((r) => r.status === 'rejected')).toHaveLength(1);

      // Release winning order from Branch A -> used_count 100 -> 99, DEPLETED -> ACTIVE, idempotent on retry
      const winningOrderId = flashUsage!.orderId;
      const rel1 = await withTxLock(() =>
        service.releaseUsage(makeTx(), winningOrderId),
      );
      expect(rel1.released_count).toBe(1);
      expect(couponsDb.get('FLASH50K')?.used_count).toBe(99);
      expect(couponsDb.get('FLASH50K')?.status).toBe('ACTIVE');
      expect(flashUsage?.status).toBe('RELEASED');

      const rel2 = await withTxLock(() =>
        service.releaseUsage(makeTx(), winningOrderId),
      );
      expect(rel2.released_count).toBe(0);
      expect(couponsDb.get('FLASH50K')?.used_count).toBe(99);
    });
  });

  describe('CartService: 1-variant default product, soft-delete boundary, INSUFFICIENT_STOCK subtotal, Guest TTL & Merge', () => {
    const anonId = '01950000-0000-7000-9000-00000000000a';
    const userId = '01950000-0000-7000-9000-00000000000b';
    const varDefault = '01950000-0000-7000-9000-00000000000c';
    const varLowStock = '01950000-0000-7000-9000-00000000000d';

    function buildInMemoryCartHarness(opts: {
      carts: Array<Record<string, unknown>>;
      variants: Record<string, CatalogVariantForCart>;
      stock: Record<string, number>;
    }) {
      const carts = opts.carts;
      const findCart = (pred: (c: Record<string, unknown>) => boolean) =>
        carts.find(pred) ?? null;

      const client = {
        cart: {
          updateMany: jest.fn(
            async ({
              where,
              data,
            }: {
              where: {
                anonymousSessionId?: string;
                status?: string;
                expiresAt?: { lte: Date };
              };
              data: Record<string, unknown>;
            }) => {
              let count = 0;
              for (const c of carts) {
                const exp = c['expiresAt'] as Date | null;
                if (
                  c['userId'] === null &&
                  c['anonymousSessionId'] === where.anonymousSessionId &&
                  c['status'] === where.status &&
                  exp &&
                  where.expiresAt &&
                  exp.getTime() <= where.expiresAt.lte.getTime()
                ) {
                  Object.assign(c, data);
                  count += 1;
                }
              }
              return { count };
            },
          ),
          findFirst: jest.fn(
            async ({ where }: { where: Record<string, unknown> }) => {
              if (where['userId']) {
                return findCart(
                  (c) =>
                    c['userId'] === where['userId'] &&
                    c['status'] === where['status'],
                );
              }
              if (where['anonymousSessionId']) {
                const now = new Date();
                return findCart((c) => {
                  const exp = c['expiresAt'] as Date | null;
                  return (
                    c['anonymousSessionId'] === where['anonymousSessionId'] &&
                    c['status'] === where['status'] &&
                    (exp === null || exp.getTime() > now.getTime())
                  );
                });
              }
              return null;
            },
          ),
          findUnique: jest.fn(async ({ where }: { where: { id: string } }) =>
            findCart((c) => c['id'] === where.id),
          ),
          create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
            const row = {
              appliedDiscountCode: null,
              appliedFreeshipCode: null,
              ...data,
              items: [],
            };
            carts.push(row);
            return row;
          }),
          update: jest.fn(
            async ({
              where,
              data,
            }: {
              where: { id: string };
              data: Record<string, unknown>;
            }) => {
              const row = findCart((c) => c['id'] === where.id);
              if (row) Object.assign(row, data);
              return row;
            },
          ),
        },
        cartItem: {
          update: jest.fn(
            async ({
              where,
              data,
            }: {
              where: { id: string };
              data: Record<string, unknown>;
            }) => {
              for (const c of carts) {
                const items = c['items'] as Array<Record<string, unknown>>;
                const item = items.find((i) => i['id'] === where.id);
                if (item) {
                  Object.assign(item, data);
                  return item;
                }
              }
              return null;
            },
          ),
          create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
            const item = {
              createdAt: new Date(),
              updatedAt: new Date(),
              ...data,
            };
            const cart = findCart((c) => c['id'] === data['cartId']);
            if (cart) (cart['items'] as Array<Record<string, unknown>>).push(item);
            return item;
          }),
          delete: jest.fn(async ({ where }: { where: { id: string } }) => {
            for (const c of carts) {
              const items = c['items'] as Array<Record<string, unknown>>;
              const idx = items.findIndex((i) => i['id'] === where.id);
              if (idx >= 0) items.splice(idx, 1);
            }
            return {};
          }),
          deleteMany: jest.fn(),
        },
      };

      const prisma = {
        ...client,
        $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
          fn(client),
        ),
      } as unknown as PrismaService;

      const inventory = {
        getAvailabilityMap: jest.fn(async (ids: string[]) => {
          const m = new Map<
            string,
            {
              variantId: string;
              onHandQty: number;
              reservedQty: number;
              availableQty: number;
            }
          >();
          for (const id of ids) {
            const q = opts.stock[id] ?? 0;
            m.set(id, {
              variantId: id,
              onHandQty: q,
              reservedQty: 0,
              availableQty: q,
            });
          }
          return m;
        }),
      } as unknown as InventoryService;

      const products = {
        findVariantsForCart: jest.fn(async (ids: string[]) => {
          const m = new Map<string, CatalogVariantForCart>();
          for (const id of ids) {
            if (opts.variants[id]) m.set(id, opts.variants[id]);
          }
          return m;
        }),
      } as unknown as ProductsService;

      const coupons = {
        validateForCart: jest.fn(
          async (
            codes: string[],
            lines: Array<{ unitPrice: number; quantity: number }>,
          ) => {
            const sub = lines.reduce((s, l) => s + l.unitPrice * l.quantity, 0);
            if (codes.includes('MIN1M') && sub < 1_000_000) {
              return {
                applied: [],
                invalid: [
                  {
                    code: 'MIN1M',
                    error_code: 'COUPON_MIN_ORDER_NOT_MET',
                    message: 'Đơn hàng chưa đạt 1.000.000₫.',
                  },
                ],
                preview: null,
                valid_codes: [],
              };
            }
            return {
              applied: [],
              invalid: [],
              preview: null,
              valid_codes: codes,
            };
          },
        ),
        preview: jest.fn(),
        getByCode: jest.fn(),
      } as unknown as CouponService;

      return {
        service: new CartService(prisma, inventory, coupons, products),
        carts,
      };
    }

    it('renders 1-variant default product with variant_label + compare_at_price, excludes INSUFFICIENT_STOCK from subtotal, and auto-drops invalid coupon', async () => {
      const { service, carts } = buildInMemoryCartHarness({
        carts: [
          {
            id: '01950000-0000-7000-9000-00000000ca10',
            userId,
            anonymousSessionId: null,
            status: 'ACTIVE',
            appliedDiscountCode: 'MIN1M',
            appliedFreeshipCode: null,
            expiresAt: null,
            items: [
              {
                id: '01950000-0000-7000-9000-000000001111',
                cartId: '01950000-0000-7000-9000-00000000ca10',
                variantId: varDefault,
                quantity: 1,
                unitPriceAtAdded: 650_000n,
                isSelected: true,
                createdAt: new Date(),
                updatedAt: new Date(),
              },
              {
                id: '01950000-0000-7000-9000-000000002222',
                cartId: '01950000-0000-7000-9000-00000000ca10',
                variantId: varLowStock,
                quantity: 3, // exceeds availableQty = 1 -> INSUFFICIENT_STOCK
                unitPriceAtAdded: 500_000n,
                isSelected: true,
                createdAt: new Date(),
                updatedAt: new Date(),
              },
            ],
          },
        ],
        variants: {
          [varDefault]: {
            variantId: varDefault,
            sku: 'FW-SCF-06-DEF',
            variantLabel: 'Mặc định',
            productId: 'prod-scarf',
            productName: 'Khăn Lụa Tơ Tằm 1968',
            productSlug: 'khan-lua-to-tam-1968',
            categoryId: 'cat-acc',
            categoryIds: ['cat-acc'],
            currentPrice: 650_000,
            compareAtPrice: 790_000,
            thumbnailUrl: '/images/blazer_fabric.jpg',
            isPurchasable: true,
          },
          [varLowStock]: {
            variantId: varLowStock,
            sku: 'FW-BLZ-01-CAT-M',
            variantLabel: 'Cát Sa Mạc / M',
            productId: 'prod-blazer',
            productName: 'Blazer Dạ Cát',
            productSlug: 'blazer-da-cat',
            categoryId: 'cat-blz',
            categoryIds: ['cat-root', 'cat-blz'],
            currentPrice: 500_000,
            compareAtPrice: null,
            thumbnailUrl: '/images/look_blazer_sand.jpg',
            isPurchasable: true,
          },
        },
        stock: {
          [varDefault]: 10,
          [varLowStock]: 1,
        },
      });

      const view = await service.getCart({ userId });
      expect(view.items[0].variant_label).toBe('Mặc định');
      expect(view.items[0].compare_at_price).toBe(790_000);
      expect(view.items[1].line_status).toBe('INSUFFICIENT_STOCK');
      // Only the AVAILABLE line (650,000) is counted in subtotal!
      expect(view.summary.subtotal).toBe(650_000);
      expect(view.summary.has_blocking_issues).toBe(true);
      // Because AVAILABLE subtotal (650k) < 1,000k, MIN1M was auto-removed with message!
      expect(carts[0]['appliedDiscountCode']).toBeNull();
      expect(view.coupon_messages.join(' ')).toContain('MIN1M');
    });

    it('skips expired Guest Cart on getCart & mergeGuestCartToUser (expiresAt <= NOW)', async () => {
      const expiredAnon = '01950000-0000-7000-9000-00000000e999';
      const { service, carts } = buildInMemoryCartHarness({
        carts: [
          {
            id: '01950000-0000-7000-9000-00000000ca20',
            userId: null,
            anonymousSessionId: expiredAnon,
            status: 'ACTIVE',
            appliedDiscountCode: null,
            appliedFreeshipCode: null,
            expiresAt: new Date(Date.now() - 60_000),
            items: [
              {
                id: '01950000-0000-7000-9000-000000003333',
                cartId: '01950000-0000-7000-9000-00000000ca20',
                variantId: varDefault,
                quantity: 2,
                unitPriceAtAdded: 650_000n,
                isSelected: true,
                createdAt: new Date(),
                updatedAt: new Date(),
              },
            ],
          },
        ],
        variants: {},
        stock: { [varDefault]: 10 },
      });

      const mergeRes = await service.mergeGuestCartToUser(userId, expiredAnon);
      expect(mergeRes.merged).toBe(false);
      expect(mergeRes.merged_items_count).toBe(0);
      expect(mergeRes.cart.items).toHaveLength(0);
      expect(carts[0]['status']).toBe('ABANDONED');
    });

    it('caps merged duplicate SKU, preserves Customer unitPriceAtAdded, emits structured warnings, and prevents double merge', async () => {
      const { service } = buildInMemoryCartHarness({
        carts: [
          {
            id: '01950000-0000-7000-9000-00000000ca30',
            userId: null,
            anonymousSessionId: anonId,
            status: 'ACTIVE',
            appliedDiscountCode: null,
            appliedFreeshipCode: null,
            expiresAt: new Date(Date.now() + 86_400_000),
            items: [
              {
                id: '01950000-0000-7000-9000-000000004441',
                cartId: '01950000-0000-7000-9000-00000000ca30',
                variantId: varDefault,
                quantity: 5,
                unitPriceAtAdded: 650_000n,
                isSelected: true,
                createdAt: new Date(),
                updatedAt: new Date(),
              },
            ],
          },
          {
            id: '01950000-0000-7000-9000-00000000ca31',
            userId,
            anonymousSessionId: null,
            status: 'ACTIVE',
            appliedDiscountCode: null,
            appliedFreeshipCode: null,
            expiresAt: null,
            items: [
              {
                id: '01950000-0000-7000-9000-000000004442',
                cartId: '01950000-0000-7000-9000-00000000ca31',
                variantId: varDefault,
                quantity: 18,
                // Customer originally added at 600,000 before price rose to 650,000
                unitPriceAtAdded: 600_000n,
                isSelected: true,
                createdAt: new Date(),
                updatedAt: new Date(),
              },
            ],
          },
        ],
        variants: {
          [varDefault]: {
            variantId: varDefault,
            sku: 'FW-SCF-06-DEF',
            variantLabel: 'Mặc định',
            productId: 'prod-scarf',
            productName: 'Khăn Lụa Tơ Tằm 1968',
            productSlug: 'khan-lua-to-tam-1968',
            categoryId: 'cat-acc',
            categoryIds: ['cat-acc'],
            currentPrice: 650_000,
            compareAtPrice: 790_000,
            thumbnailUrl: '/images/blazer_fabric.jpg',
            isPurchasable: true,
          },
        },
        stock: { [varDefault]: 25 },
      });

      const firstMerge = await service.mergeGuestCartToUser(userId, anonId);
      expect(firstMerge.merged).toBe(true);
      expect(firstMerge.merged_items_count).toBe(1);
      expect(firstMerge.cart.items[0].quantity).toBe(20);
      // Preserved original unit_price_at_added = 600,000 so price_changed stays true!
      expect(firstMerge.cart.items[0].unit_price_at_added).toBe(600_000);
      expect(firstMerge.cart.items[0].price_changed).toBe(true);
      expect(firstMerge.warnings).toEqual([
        expect.objectContaining({
          sku: 'FW-SCF-06-DEF',
          code: 'QTY_CAPPED_TO_MAX',
        }),
      ]);

      // Second merge call with same cookie is a safe no-op (zero double-add)
      const secondMerge = await service.mergeGuestCartToUser(userId, anonId);
      expect(secondMerge.merged).toBe(false);
      expect(secondMerge.cart.items[0].quantity).toBe(20);
    });
  });

  describe('ProductsService.findVariantsForCart (cross-module boundary & soft-delete guard)', () => {
    it('resolves 1-variant default label, compareAtPrice, 3-level materializedPath, and blocks soft-deleted entities', async () => {
      const mockPrisma = {
        productVariant: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'var-default-1',
              productId: 'prod-1',
              sku: 'FW-SCF-06-DEF',
              variantLabel: 'Mặc định',
              priceOverride: null,
              compareAtPriceOverride: null,
              isActive: true,
              deletedAt: null,
              attributeValues: [],
              product: {
                id: 'prod-1',
                name: 'Khăn Lụa Tơ Tằm 1968',
                slug: 'khan-lua-to-tam-1968',
                categoryId: 'cat-l2',
                basePrice: 650_000n,
                baseCompareAtPrice: 790_000n,
                status: 'ACTIVE',
                deletedAt: null,
                category: {
                  id: 'cat-l2',
                  isActive: true,
                  deletedAt: null,
                  materializedPath: '/cat-l0/cat-l1/cat-l2/',
                },
                images: [
                  {
                    imageUrl: '/images/blazer_fabric.jpg',
                    colorAttributeValueId: null,
                    isPrimary: true,
                    sortOrder: 0,
                  },
                ],
              },
            },
            {
              id: 'var-soft-deleted',
              productId: 'prod-2',
              sku: 'FW-DEL-01',
              variantLabel: 'Đen / M',
              priceOverride: 500_000n,
              compareAtPriceOverride: null,
              isActive: true,
              deletedAt: new Date('2026-12-20T00:00:00Z'),
              attributeValues: [],
              product: {
                id: 'prod-2',
                name: 'Áo Đã Xóa',
                slug: 'ao-da-xoa',
                categoryId: 'cat-l0',
                basePrice: 500_000n,
                baseCompareAtPrice: null,
                status: 'ACTIVE',
                deletedAt: null,
                category: {
                  id: 'cat-l0',
                  isActive: true,
                  deletedAt: null,
                  materializedPath: '/cat-l0/',
                },
                images: [],
              },
            },
          ]),
        },
        category: {
          findMany: jest
            .fn()
            .mockResolvedValue([
              { id: 'cat-l0' },
              { id: 'cat-l1' },
              { id: 'cat-l2' },
            ]),
        },
      } as unknown as PrismaService;

      const productsService = new ProductsService(
        mockPrisma,
        {} as never,
        {} as never,
      );
      const map = await productsService.findVariantsForCart([
        'var-default-1',
        'var-soft-deleted',
      ]);

      const def = map.get('var-default-1')!;
      expect(def.variantLabel).toBe('Mặc định');
      expect(def.currentPrice).toBe(650_000);
      expect(def.compareAtPrice).toBe(790_000);
      expect(def.categoryIds).toEqual(['cat-l0', 'cat-l1', 'cat-l2']);
      expect(def.isPurchasable).toBe(true);

      const del = map.get('var-soft-deleted')!;
      expect(del.isPurchasable).toBe(false);
    });
  });
});
