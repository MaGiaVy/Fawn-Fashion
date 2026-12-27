import { HttpStatus, ValidationPipe, VersioningType } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import * as request from 'supertest';
import { JwtAuthGuard } from '../src/auth/jwt-auth.guard';
import { PermissionsGuard } from '../src/auth/permissions.guard';
import {
  ROLE_CODES,
  ROLE_PERMISSION_MATRIX,
  type RoleCode,
} from '../src/auth/rbac.constants';
import { CartService } from '../src/cart/cart.service';
import { CategoriesService } from '../src/catalog/categories.service';
import {
  ProductsService,
  type CatalogVariantForCart,
} from '../src/catalog/products.service';
import { BusinessException } from '../src/common/api-response';
import { CouponService } from '../src/coupon/coupon.service';
import { InventoryService } from '../src/inventory/inventory.service';
import { OrdersController } from '../src/orders/orders.controller';
import { OrdersService } from '../src/orders/orders.service';
import {
  allocateProRataDiscounts,
  calculateFallbackShippingFee,
  generateOrderCode,
} from '../src/orders/orders.types';
import { PrismaService } from '../src/prisma/prisma.service';
import type { StorageProvider } from '../src/storage/storage-provider.interface';
import { AddressesService } from '../src/users/addresses.service';

const CUSTOMER_A = '01950000-0000-7000-8000-0000000000a1';
const CUSTOMER_B = '01950000-0000-7000-8000-0000000000b2';
const ADDRESS_A = '01950000-0000-7000-8000-00000000ad01';
const ADDRESS_B = '01950000-0000-7000-8000-00000000ad02';
const WAREHOUSE_ID = '01950000-0000-7000-8000-0000000000w1'.replace('w', 'f');
const SKU_1 = '01950000-0000-7000-8000-000000000011';
const SKU_2 = '01950000-0000-7000-8000-000000000012';
const PROD_1 = '01950000-0000-7000-8000-000000000101';
const PROD_2 = '01950000-0000-7000-8000-000000000102';
const IDEM_KEY_1 = '550e8400-e29b-41d4-a716-446655440001';
const IDEM_KEY_2 = '550e8400-e29b-41d4-a716-446655440002';
const IDEM_KEY_3 = '550e8400-e29b-41d4-a716-446655440003';

function makeAuthUser(id: string, role: RoleCode = ROLE_CODES.CUSTOMER) {
  return {
    id,
    email: `${id.slice(-4)}@fawn.vn`,
    fullName: 'Fawn Customer',
    avatarUrl: null,
    roles: [role],
    permissions: ROLE_PERMISSION_MATRIX[role],
    sessionId: '01950000-0000-7000-8000-0000000000f1',
    tokenVersion: 1,
  };
}

interface StoredIdempotency {
  id: string;
  userId: string | null;
  endpoint: string;
  idempotencyKey: string;
  requestHash: string;
  status: 'PROCESSING' | 'COMPLETED' | 'FAILED_RETRYABLE';
  responseStatusCode: number | null;
  responseBody: unknown;
  resourceType: string | null;
  resourceId: string | null;
  expiresAt: Date;
}

interface StoredOrder {
  id: string;
  orderCode: string;
  userId: string;
  warehouseId: string;
  idempotencyKey: string;
  orderStatus: string;
  paymentStatus: string;
  shipmentStatus: string;
  returnStatus: string;
  paymentMethod: string;
  subtotalAmount: bigint;
  productDiscountAmount: bigint;
  shippingFee: bigint;
  shippingDiscountAmount: bigint;
  shippingFeeSource: string;
  grandTotal: bigint;
  shippingAddressSnapshot: unknown;
  couponSnapshots: unknown;
  customerNote: string | null;
  internalNote: string | null;
  cancelReason: string | null;
  cancelledBy: string | null;
  paymentExpiresAt: Date | null;
  confirmedAt: Date | null;
  pickedUpAt: Date | null;
  deliveredAt: Date | null;
  completedAt: Date | null;
  cancelledAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  items: Array<Record<string, unknown>>;
  statusHistory: Array<Record<string, unknown>>;
}

function createOrderTestHarness() {
  const idempotencyStore = new Map<string, StoredIdempotency>();
  const ordersStore = new Map<string, StoredOrder>();
  const catalogVariants = new Map<string, CatalogVariantForCart>([
    [
      SKU_1,
      {
        variantId: SKU_1,
        sku: 'FAWN-BLZ-SAND-M',
        variantLabel: 'Cát / M',
        productId: PROD_1,
        productName: 'Blazer Dạ Tweed 1968',
        productSlug: 'blazer-da-tweed-1968',
        categoryId: '01950000-0000-7000-8000-00000000c001',
        categoryIds: ['01950000-0000-7000-8000-00000000c001'],
        currentPrice: 1_200_000,
        compareAtPrice: 1_500_000,
        weightGrams: 500,
        thumbnailUrl: '/images/look_blazer_sand.jpg',
        isPurchasable: true,
      },
    ],
    [
      SKU_2,
      {
        variantId: SKU_2,
        sku: 'FAWN-SKT-IVORY-S',
        variantLabel: 'Ngà / S',
        productId: PROD_2,
        productName: 'Chân Váy Xếp Ly Ngà',
        productSlug: 'chan-vay-xep-ly-nga',
        categoryId: '01950000-0000-7000-8000-00000000c001',
        categoryIds: ['01950000-0000-7000-8000-00000000c001'],
        currentPrice: 800_000,
        compareAtPrice: null,
        weightGrams: 350,
        thumbnailUrl: '/images/look_ivory_vest.jpg',
        isPurchasable: true,
      },
    ],
  ]);

  let historySeq = 1n;

  const makeTxClient = () => {
    // Stage writes in tx and commit only if callback resolves (true atomic rollback semantics)
    const stagedOrders = new Map(ordersStore);
    const stagedIdempotency = new Map(idempotencyStore);

    const tx = {
      order: {
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          const now = new Date();
          const itemsCreate = (data.items as { create: Array<Record<string, unknown>> }).create;
          const histCreate = (data.statusHistory as { create: Array<Record<string, unknown>> })
            .create;
          const record: StoredOrder = {
            id: data.id as string,
            orderCode: data.orderCode as string,
            userId: data.userId as string,
            warehouseId: data.warehouseId as string,
            idempotencyKey: data.idempotencyKey as string,
            orderStatus: data.orderStatus as string,
            paymentStatus: data.paymentStatus as string,
            shipmentStatus: (data.shipmentStatus as string) ?? 'NOT_CREATED',
            returnStatus: (data.returnStatus as string) ?? 'NONE',
            paymentMethod: data.paymentMethod as string,
            subtotalAmount: data.subtotalAmount as bigint,
            productDiscountAmount: (data.productDiscountAmount as bigint) ?? 0n,
            shippingFee: (data.shippingFee as bigint) ?? 0n,
            shippingDiscountAmount: (data.shippingDiscountAmount as bigint) ?? 0n,
            shippingFeeSource: (data.shippingFeeSource as string) ?? 'FALLBACK',
            grandTotal: data.grandTotal as bigint,
            shippingAddressSnapshot: data.shippingAddressSnapshot,
            couponSnapshots: data.couponSnapshots ?? [],
            customerNote: (data.customerNote as string | null) ?? null,
            internalNote: null,
            cancelReason: null,
            cancelledBy: null,
            paymentExpiresAt: (data.paymentExpiresAt as Date | null) ?? null,
            confirmedAt: (data.confirmedAt as Date | null) ?? null,
            pickedUpAt: null,
            deliveredAt: null,
            completedAt: null,
            cancelledAt: null,
            createdAt: now,
            updatedAt: now,
            items: itemsCreate.map((it) => ({ ...it, createdAt: now })),
            statusHistory: histCreate.map((h) => ({
              id: historySeq++,
              ...h,
              createdAt: now,
            })),
          };
          for (const existing of stagedOrders.values()) {
            if (
              existing.userId === (data.userId as string) &&
              existing.idempotencyKey === (data.idempotencyKey as string)
            ) {
              const dupErr = new Error('Unique constraint failed: uq_orders_idempotency_key') as Error & {
                code: string;
              };
              dupErr.code = 'P2002';
              throw dupErr;
            }
          }
          stagedOrders.set(record.id, record);
          return record;
        }),
        findFirst: jest.fn(
          async ({ where }: { where: { orderCode?: string; userId?: string } }) => {
            for (const o of stagedOrders.values()) {
              if (where.orderCode && o.orderCode !== where.orderCode) continue;
              if (where.userId && o.userId !== where.userId) continue;
              return o;
            }
            return null;
          },
        ),
        findUniqueOrThrow: jest.fn(async ({ where }: { where: { id: string } }) => {
          const found = stagedOrders.get(where.id);
          if (!found) throw new Error('Order not found');
          return found;
        }),
        update: jest.fn(
          async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
            const existing = stagedOrders.get(where.id)!;
            const next = { ...existing, ...data, updatedAt: new Date() };
            stagedOrders.set(where.id, next);
            return next;
          },
        ),
        findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
          return stagedOrders.get(where.id) ?? null;
        }),
        updateMany: jest.fn(
          async ({
            where,
            data,
          }: {
            where: { id: string; orderStatus?: string };
            data: Record<string, unknown>;
          }) => {
            const existing = stagedOrders.get(where.id);
            if (!existing) return { count: 0 };
            if (where.orderStatus && existing.orderStatus !== where.orderStatus) {
              return { count: 0 };
            }
            stagedOrders.set(where.id, { ...existing, ...data, updatedAt: new Date() });
            return { count: 1 };
          },
        ),
      },
      orderItem: {
        count: jest.fn(
          async ({ where }: { where: { variantId?: string | { in: string[] } } }) => {
            let cnt = 0;
            for (const o of stagedOrders.values()) {
              for (const item of o.items) {
                if (typeof where.variantId === 'string') {
                  if (item.variantId === where.variantId) cnt += 1;
                } else if (where.variantId && 'in' in where.variantId) {
                  if (where.variantId.in.includes(item.variantId as string)) cnt += 1;
                }
              }
            }
            return cnt;
          },
        ),
      },
      orderStatusHistory: {
        createMany: jest.fn(async ({ data }: { data: Array<Record<string, unknown>> }) => {
          for (const entry of data) {
            const order = stagedOrders.get(entry.orderId as string);
            if (order) {
              order.statusHistory.push({
                id: historySeq++,
                ...entry,
                createdAt: new Date(),
              });
            }
          }
          return { count: data.length };
        }),
      },
      idempotencyKey: {
        update: jest.fn(
          async ({ where, data }: { where: { id: string }; data: Partial<StoredIdempotency> }) => {
            for (const [k, v] of stagedIdempotency.entries()) {
              if (v.id === where.id) {
                const updated = { ...v, ...data };
                stagedIdempotency.set(k, updated);
                return updated;
              }
            }
            throw new Error('IdempotencyKey not found');
          },
        ),
      },
    };

    const commit = () => {
      ordersStore.clear();
      stagedOrders.forEach((v, k) => ordersStore.set(k, v));
      idempotencyStore.clear();
      stagedIdempotency.forEach((v, k) => idempotencyStore.set(k, v));
    };

    return { tx, commit };
  };

  const prismaMock = {
    $transaction: jest.fn(async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
      const { tx, commit } = makeTxClient();
      const result = await fn(tx);
      commit();
      return result;
    }),
    idempotencyKey: {
      findUnique: jest.fn(
        async ({
          where,
        }: {
          where: {
            userId_endpoint_idempotencyKey: {
              userId: string;
              endpoint: string;
              idempotencyKey: string;
            };
          };
        }) => {
          const w = where.userId_endpoint_idempotencyKey;
          return idempotencyStore.get(`${w.userId}:${w.endpoint}:${w.idempotencyKey}`) ?? null;
        },
      ),
      create: jest.fn(async ({ data }: { data: StoredIdempotency }) => {
        const key = `${data.userId}:${data.endpoint}:${data.idempotencyKey}`;
        idempotencyStore.set(key, {
          ...data,
          responseStatusCode: null,
          responseBody: null,
          resourceType: null,
          resourceId: null,
        });
        return idempotencyStore.get(key);
      }),
      update: jest.fn(
        async ({ where, data }: { where: { id: string }; data: Partial<StoredIdempotency> }) => {
          for (const [k, v] of idempotencyStore.entries()) {
            if (v.id === where.id) {
              const updated = { ...v, ...data };
              idempotencyStore.set(k, updated);
              return updated;
            }
          }
          return null;
        },
      ),
    },
    order: {
      count: jest.fn(async ({ where }: { where: { userId?: string } }) => {
        let cnt = 0;
        for (const o of ordersStore.values()) {
          if (!where.userId || o.userId === where.userId) cnt += 1;
        }
        return cnt;
      }),
      findMany: jest.fn(async ({ where }: { where: { userId?: string } }) =>
        Array.from(ordersStore.values()).filter(
          (o) => !where.userId || o.userId === where.userId,
        ),
      ),
      findFirst: jest.fn(
        async ({ where }: { where: { orderCode?: string; userId?: string } }) => {
          for (const o of ordersStore.values()) {
            if (where.orderCode && o.orderCode !== where.orderCode) continue;
            if (where.userId && o.userId !== where.userId) continue;
            return o;
          }
          return null;
        },
      ),
    },
    orderItem: {
      count: jest.fn(
        async ({ where }: { where: { variantId?: string | { in: string[] } } }) => {
          let cnt = 0;
          for (const o of ordersStore.values()) {
            for (const item of o.items) {
              if (typeof where.variantId === 'string') {
                if (item.variantId === where.variantId) cnt += 1;
              } else if (where.variantId && 'in' in where.variantId) {
                if (where.variantId.in.includes(item.variantId as string)) cnt += 1;
              }
            }
          }
          return cnt;
        },
      ),
    },
  };

  const productsMock = {
    findVariantsForCart: jest.fn(async (ids: string[]) => {
      const m = new Map<string, CatalogVariantForCart>();
      for (const id of ids) {
        const v = catalogVariants.get(id);
        if (v) m.set(id, { ...v });
      }
      return m;
    }),
  };

  const inventoryMock = {
    registerOrderExpiredHandler: jest.fn(),
    reserveStock: jest.fn(async (input: { mode: 'ONLINE' | 'COD'; items: Array<{ variantId: string; qty: number }> }) => ({
      warehouseId: WAREHOUSE_ID,
      expiresAt: input.mode === 'ONLINE' ? new Date(Date.now() + 15 * 60 * 1000) : null,
      items: input.items.map((i) => ({
        variantId: i.variantId,
        qty: i.qty,
        onHandQty: 10,
        reservedQty: i.qty,
        availableQty: 10 - i.qty,
        version: 1,
      })),
    })),
    releaseReservation: jest.fn(async () => 1),
  };

  const couponsMock = {
    beginUsage: jest.fn(
      async (
        _tx: unknown,
        input: { couponCode: string; shippingFee?: number },
      ) => ({
        usage_id: '01950000-0000-7000-8000-00000000cc01',
        coupon_id: '01950000-0000-7000-8000-00000000c001',
        code: input.couponCode,
        type: input.couponCode.startsWith('FREE') ? 'FREE_SHIPPING' : 'FIXED_AMOUNT',
        discount_value: input.couponCode.startsWith('FREE') ? 30_000 : 200_000,
        max_discount_amount: input.couponCode.startsWith('FREE') ? 30_000 : null,
        discount_amount: input.couponCode.startsWith('FREE')
          ? (input.shippingFee ?? 30_000)
          : 200_000,
        min_order_amount: 0,
        scope_type: 'ALL_SHOP',
        eligible_subtotal: 2_000_000,
        eligible_sku_ids: [SKU_1, SKU_2],
      }),
    ),
    releaseUsage: jest.fn(async () => ({ released_count: 1, coupon_ids: [] })),
  };

  const cartMock = {
    getSelectedItemsForOrder: jest.fn(async () => ({
      cartId: '01950000-0000-7000-8000-00000000ca01',
      items: [
        { sku_id: SKU_1, quantity: 1 },
        { sku_id: SKU_2, quantity: 1 },
      ],
      appliedCouponCodes: [],
    })),
    removeOrderedVariantsFromCart: jest.fn(async () => undefined),
  };

  const addressesMock = {
    findAddressSnapshotForUser: jest.fn(async (userId: string, addressId: string) => {
      if (userId === CUSTOMER_A && addressId === ADDRESS_A) {
        return {
          id: ADDRESS_A,
          recipient_name: 'Nguyễn Minh Anh',
          recipient_phone: '0901234567',
          province_id: 202,
          province_name: 'TP. Hồ Chí Minh',
          district_id: null,
          district_name: null,
          ward_code: '20101',
          ward_name: 'Phường Bến Nghé',
          street_address: '123 Lê Lợi',
          address_type: 'HOME' as const,
          address_mode: 'NEW_2_LEVEL' as const,
        };
      }
      if (userId === CUSTOMER_B && addressId === ADDRESS_B) {
        return {
          id: ADDRESS_B,
          recipient_name: 'Trần Quốc Bảo',
          recipient_phone: '0909888777',
          province_id: 201,
          province_name: 'Hà Nội',
          district_id: null,
          district_name: null,
          ward_code: '10101',
          ward_name: 'Phường Tràng Tiền',
          street_address: '45 Hàng Bài',
          address_type: 'OFFICE' as const,
          address_mode: 'NEW_2_LEVEL' as const,
        };
      }
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy địa chỉ giao hàng.',
        HttpStatus.NOT_FOUND,
      );
    }),
  };

  const jobQueueMock = {
    enqueue: jest.fn(async () => undefined),
  };

  const service = new OrdersService(
    prismaMock as unknown as PrismaService,
    productsMock as unknown as ProductsService,
    inventoryMock as unknown as InventoryService,
    couponsMock as unknown as CouponService,
    cartMock as unknown as CartService,
    addressesMock as unknown as AddressesService,
    jobQueueMock as never,
  );

  return {
    service,
    prismaMock,
    productsMock,
    inventoryMock,
    couponsMock,
    cartMock,
    addressesMock,
    jobQueueMock,
    catalogVariants,
    ordersStore,
    idempotencyStore,
  };
}

describe('Orders pure helpers (BigInt & Order Code)', () => {
  it('generates ORD-YYYYMMDD-XXXXXX using Crockford Base32 without ambiguous chars', () => {
    const code = generateOrderCode(new Date('2026-12-26T02:00:00.000Z'));
    expect(code).toMatch(/^ORD-20261226-[ABCDEFGHJKMNPQRSTVWXYZ23456789]{6}$/);
  });

  it('allocates pro-rata BigInt discounts with zero rounding drift', () => {
    // 3 equal lines of 333,333đ with 100,000đ discount -> 33,333 + 33,333 + 33,334 = 100,000
    const allocated = allocateProRataDiscounts(
      [333_333n, 333_333n, 333_333n],
      100_000n,
    );
    expect(allocated).toEqual([33_333n, 33_333n, 33_334n]);
    expect(allocated.reduce((a, b) => a + b, 0n)).toBe(100_000n);
  });

  it('computes fallback shipping fee in BigInt VND (0 above 3M threshold)', () => {
    expect(calculateFallbackShippingFee(2_000_000n, 202).shippingFee).toBe(30_000n);
    expect(calculateFallbackShippingFee(2_000_000n, 205).shippingFee).toBe(35_000n);
    expect(calculateFallbackShippingFee(3_000_000n, 205).shippingFee).toBe(0n);
  });
});

describe('OrdersService — Atomic Checkout, Idempotency, Rollback & Snapshot', () => {
  it('creates COD order with 4 independent axes, immutable snapshot, pro-rata discount & clears cart', async () => {
    const h = createOrderTestHarness();

    // Subtotal = 1,200,000 + 800,000 = 2,000,000; discount = 200,000; ship = 30,000 -> total = 1,830,000
    const res = await h.service.createOrder(CUSTOMER_A, IDEM_KEY_1, {
      address_id: ADDRESS_A,
      payment_method: 'COD',
      items: [
        { sku_id: SKU_1, quantity: 1 },
        { sku_id: SKU_2, quantity: 1 },
      ],
      coupon_codes: ['FAWN200K'],
      expected_total: 1_830_000,
      customer_note: '<b>Giao giờ hành chính</b>',
    });

    expect(res.replayed).toBe(false);
    expect(res.order.order_code).toMatch(/^ORD-\d{8}-[A-Z2-9]{6}$/);
    expect(res.order.order_status).toBe('PENDING_CONFIRMATION');
    expect(res.order.payment_status).toBe('UNPAID');
    expect(res.order.shipment_status).toBe('NOT_CREATED');
    expect(res.order.return_status).toBe('NONE');
    expect(res.order.subtotal_amount).toBe(2_000_000);
    expect(res.order.product_discount_amount).toBe(200_000);
    expect(res.order.shipping_fee).toBe(30_000);
    expect(res.order.grand_total).toBe(1_830_000);
    expect(res.order.customer_note).toBe('Giao giờ hành chính'); // HTML stripped

    // Pro-rata: 1.2M / 2M * 200k = 120k; 0.8M / 2M * 200k = 80k
    expect(res.order.items[0].allocated_discount).toBe(120_000);
    expect(res.order.items[1].allocated_discount).toBe(80_000);
    expect(
      res.order.items.reduce((s, i) => s + i.allocated_discount, 0),
    ).toBe(200_000);

    expect(h.inventoryMock.reserveStock).toHaveBeenCalledTimes(1);
    expect(h.couponsMock.beginUsage).toHaveBeenCalledTimes(1);
    expect(h.cartMock.removeOrderedVariantsFromCart).toHaveBeenCalledTimes(1);

    // Mutating product catalog price afterwards must NOT change stored Order Snapshot
    h.catalogVariants.get(SKU_1)!.currentPrice = 9_999_000;
    const fetched = await h.service.getForCustomer(CUSTOMER_A, res.order.order_code);
    expect(fetched.items[0].unit_price_snapshot).toBe(1_200_000);
    expect(fetched.grand_total).toBe(1_830_000);
  });

  it('replays identical order on repeated Idempotency-Key without double-reserving stock or creating duplicates', async () => {
    const h = createOrderTestHarness();
    const payload = {
      address_id: ADDRESS_A,
      payment_method: 'COD' as const,
      items: [{ sku_id: SKU_1, quantity: 1 }],
    };

    const first = await h.service.createOrder(CUSTOMER_A, IDEM_KEY_1, payload);
    const second = await h.service.createOrder(CUSTOMER_A, IDEM_KEY_1, payload);

    expect(first.replayed).toBe(false);
    expect(second.replayed).toBe(true);
    expect(second.order.id).toBe(first.order.id);
    expect(second.order.order_code).toBe(first.order.order_code);
    expect(h.ordersStore.size).toBe(1);
    expect(h.inventoryMock.reserveStock).toHaveBeenCalledTimes(1);
    expect(h.cartMock.removeOrderedVariantsFromCart).toHaveBeenCalledTimes(1);
  });

  it('rejects Idempotency-Key reuse with different payload (422 IDEMPOTENCY_KEY_MISMATCH)', async () => {
    const h = createOrderTestHarness();
    await h.service.createOrder(CUSTOMER_A, IDEM_KEY_1, {
      address_id: ADDRESS_A,
      payment_method: 'COD',
      items: [{ sku_id: SKU_1, quantity: 1 }],
    });

    await expect(
      h.service.createOrder(CUSTOMER_A, IDEM_KEY_1, {
        address_id: ADDRESS_A,
        payment_method: 'ZALOPAY',
        items: [{ sku_id: SKU_1, quantity: 1 }],
      }),
    ).rejects.toMatchObject({ errorCode: 'IDEMPOTENCY_KEY_MISMATCH' });
  });

  it('rolls back cleanly on 409 oversell without consuming coupon or clearing cart', async () => {
    const h = createOrderTestHarness();
    h.inventoryMock.reserveStock.mockRejectedValueOnce(
      new BusinessException(
        'INVENTORY_INSUFFICIENT_STOCK',
        'Sản phẩm không đủ tồn kho khả dụng.',
        HttpStatus.CONFLICT,
      ),
    );

    await expect(
      h.service.createOrder(CUSTOMER_A, IDEM_KEY_2, {
        address_id: ADDRESS_A,
        payment_method: 'COD',
        items: [{ sku_id: SKU_1, quantity: 5 }],
        coupon_codes: ['FAWN200K'],
      }),
    ).rejects.toMatchObject({ errorCode: 'INVENTORY_INSUFFICIENT_STOCK' });

    expect(h.ordersStore.size).toBe(0);
    expect(h.couponsMock.beginUsage).not.toHaveBeenCalled();
    expect(h.cartMock.removeOrderedVariantsFromCart).not.toHaveBeenCalled();
  });

  it('creates ZALOPAY order with 15-min expiry and releases stock + coupon on PAYMENT_TIMEOUT', async () => {
    const h = createOrderTestHarness();
    const res = await h.service.createOrder(CUSTOMER_A, IDEM_KEY_3, {
      address_id: ADDRESS_A,
      payment_method: 'ZALOPAY',
      items: [{ sku_id: SKU_1, quantity: 1 }],
      coupon_codes: ['FAWN200K'],
    });

    expect(res.order.order_status).toBe('PENDING_PAYMENT');
    expect(res.order.payment_status).toBe('PENDING');
    expect(res.order.payment_expires_at).not.toBeNull();

    const expired = await h.service.expirePendingPaymentOrder(
      res.order.id,
      'PAYMENT_TIMEOUT',
    );
    expect(expired.expired).toBe(true);
    expect(h.inventoryMock.releaseReservation).toHaveBeenCalledWith(
      res.order.id,
      null,
      'PAYMENT_TIMEOUT',
      expect.anything(),
    );
    expect(h.couponsMock.releaseUsage).toHaveBeenCalledWith(
      expect.anything(),
      res.order.id,
    );

    const updated = await h.service.getForCustomer(CUSTOMER_A, res.order.order_code);
    expect(updated.order_status).toBe('CANCELLED');
    expect(updated.payment_status).toBe('EXPIRED');
  });

  it('rolls back cleanly when CouponService.beginUsage fails after reserveStock', async () => {
    const h = createOrderTestHarness();
    h.couponsMock.beginUsage.mockRejectedValueOnce(
      new BusinessException(
        'COUPON_EXHAUSTED',
        'Mã giảm giá FAWN200K vừa hết lượt sử dụng.',
        HttpStatus.CONFLICT,
      ),
    );

    await expect(
      h.service.createOrder(CUSTOMER_A, IDEM_KEY_2, {
        address_id: ADDRESS_A,
        payment_method: 'COD',
        items: [{ sku_id: SKU_1, quantity: 1 }],
        coupon_codes: ['FAWN200K'],
      }),
    ).rejects.toMatchObject({ errorCode: 'COUPON_EXHAUSTED' });

    expect(h.inventoryMock.reserveStock).toHaveBeenCalledTimes(1);
    expect(h.ordersStore.size).toBe(0);
    expect(h.cartMock.removeOrderedVariantsFromCart).not.toHaveBeenCalled();
    const idemRecord = Array.from(h.idempotencyStore.values())[0];
    expect(idemRecord.status).toBe('FAILED_RETRYABLE');
  });

  it('allocates pro-rata discount ONLY to eligible SKUs for SPECIFIC_PRODUCTS/SPECIFIC_CATEGORIES coupons (BR-ORD-12) and saves full coupon_snapshots', async () => {
    const h = createOrderTestHarness();
    h.couponsMock.beginUsage.mockResolvedValueOnce({
      usage_id: '01950000-0000-7000-8000-00000000cc02',
      coupon_id: '01950000-0000-7000-8000-00000000c002',
      code: 'BLAZER150K',
      type: 'FIXED_AMOUNT',
      discount_value: 150_000,
      max_discount_amount: 150_000,
      discount_amount: 150_000,
      min_order_amount: 500_000,
      scope_type: 'SPECIFIC_PRODUCTS',
      eligible_subtotal: 1_200_000,
      eligible_sku_ids: [SKU_1],
    });

    const res = await h.service.createOrder(CUSTOMER_A, IDEM_KEY_1, {
      address_id: ADDRESS_A,
      payment_method: 'COD',
      items: [
        { sku_id: SKU_1, quantity: 1 },
        { sku_id: SKU_2, quantity: 1 },
      ],
      coupon_codes: ['BLAZER150K'],
    });

    const line1 = res.order.items.find((i) => i.variant_id === SKU_1)!;
    const line2 = res.order.items.find((i) => i.variant_id === SKU_2)!;
    expect(line1.allocated_discount).toBe(150_000);
    expect(line1.line_total).toBe(1_050_000);
    expect(line2.allocated_discount).toBe(0);
    expect(line2.line_total).toBe(800_000);
    expect(res.order.coupon_snapshots).toEqual([
      {
        coupon_id: '01950000-0000-7000-8000-00000000c002',
        code: 'BLAZER150K',
        discount_type: 'FIXED_AMOUNT',
        discount_value: 150_000,
        max_discount_amount: 150_000,
        applied_discount_amount: 150_000,
      },
    ]);
  });

  it('wires InventoryService.sweepExpiredReservations -> OrdersService.expirePendingPaymentOrder end-to-end across all 3 tables', async () => {
    const h = createOrderTestHarness();
    const res = await h.service.createOrder(CUSTOMER_A, IDEM_KEY_3, {
      address_id: ADDRESS_A,
      payment_method: 'ZALOPAY',
      items: [{ sku_id: SKU_1, quantity: 1 }],
      coupon_codes: ['FAWN200K'],
    });
    const orderId = res.order.id;

    let reservationStatus = 'ACTIVE';
    let reservedQty = 1;
    const txWithInventory = {
      ...h.prismaMock,
      $queryRaw: jest.fn(async (strings: TemplateStringsArray) => {
        const sql = strings.join(' ');
        if (sql.includes('UPDATE stock_reservations') && sql.includes("SET status = 'EXPIRED'")) {
          if (reservationStatus !== 'ACTIVE') return [];
          reservationStatus = 'EXPIRED';
          return [
            {
              id: '01950000-0000-7000-8000-00000000sr01',
              order_id: orderId,
              warehouse_id: WAREHOUSE_ID,
              variant_id: SKU_1,
              qty: 1,
            },
          ];
        }
        if (sql.includes('UPDATE stock_reservations') && sql.includes("SET status = 'RELEASED'")) {
          // Already EXPIRED -> idempotent 0 rows
          return [];
        }
        if (sql.includes('UPDATE inventory_items')) {
          reservedQty = Math.max(0, reservedQty - 1);
          return [{ on_hand_qty: 10, reserved_qty: reservedQty }];
        }
        return [];
      }),
      inventoryTransaction: { create: jest.fn(async () => ({})) },
    };

    const sweepPrismaMock = {
      $queryRaw: jest.fn(async () => [{ order_id: orderId }]),
      $transaction: jest.fn(async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> =>
        (await h.prismaMock.$transaction(async (orderTx) => {
          const mergedTx = Object.assign({}, orderTx, {
            $queryRaw: txWithInventory.$queryRaw,
            inventoryTransaction: txWithInventory.inventoryTransaction,
          });
          return fn(mergedTx);
        })) as T,
      ),
    };

    const realInventory = new InventoryService(
      sweepPrismaMock as unknown as PrismaService,
    );
    const wiredOrders = new OrdersService(
      h.prismaMock as unknown as PrismaService,
      h.productsMock as unknown as ProductsService,
      realInventory,
      h.couponsMock as unknown as CouponService,
      h.cartMock as unknown as CartService,
      h.addressesMock as unknown as AddressesService,
      h.jobQueueMock as never,
    );
    wiredOrders.onModuleInit();

    const sweepResult = await realInventory.sweepExpiredReservations();
    expect(sweepResult.expired_orders_swept).toBe(1);
    expect(reservationStatus).toBe('EXPIRED');
    expect(reservedQty).toBe(0);
    expect(h.couponsMock.releaseUsage).toHaveBeenCalledWith(expect.anything(), orderId);

    const updatedOrder = await wiredOrders.getForCustomer(CUSTOMER_A, res.order.order_code);
    expect(updatedOrder.order_status).toBe('CANCELLED');
    expect(updatedOrder.payment_status).toBe('EXPIRED');
    expect(updatedOrder.status_history?.some((e) => e.axis === 'ORDER' && e.to_status === 'CANCELLED')).toBe(true);
    expect(updatedOrder.status_history?.some((e) => e.axis === 'PAYMENT' && e.to_status === 'EXPIRED')).toBe(true);

    // Calling expirePendingPaymentOrder a second time is idempotent
    const secondCall = await wiredOrders.expirePendingPaymentOrder(orderId, 'PAYMENT_TIMEOUT');
    expect(secondCall.expired).toBe(false);
  });

  it('handles expected_total mismatch (409 PRICE_CHANGED), COD limit (>5M), ZERO_AMOUNT, and cart is_selected checkout', async () => {
    const h = createOrderTestHarness();

    // 1. expected_total mismatch -> 409 PRICE_CHANGED
    await expect(
      h.service.createOrder(CUSTOMER_A, IDEM_KEY_1, {
        address_id: ADDRESS_A,
        payment_method: 'COD',
        items: [{ sku_id: SKU_1, quantity: 1 }],
        expected_total: 999_000,
      }),
    ).rejects.toMatchObject({ errorCode: 'PRICE_CHANGED' });

    // 2. COD limit > 5,000,000 VND -> 400 ORDER_COD_LIMIT_EXCEEDED
    await expect(
      h.service.createOrder(CUSTOMER_A, IDEM_KEY_2, {
        address_id: ADDRESS_A,
        payment_method: 'COD',
        items: [{ sku_id: SKU_1, quantity: 5 }], // 6,000,000 VND
      }),
    ).rejects.toMatchObject({ errorCode: 'ORDER_COD_LIMIT_EXCEEDED' });

    // 3. ZERO_AMOUNT (grand_total === 0) -> CONFIRMED + PAID
    h.couponsMock.beginUsage
      .mockResolvedValueOnce({
        usage_id: '01950000-0000-7000-8000-00000000cc03',
        coupon_id: '01950000-0000-7000-8000-00000000c003',
        code: 'FREEALL',
        type: 'FIXED_AMOUNT',
        discount_value: 1_200_000,
        max_discount_amount: null,
        discount_amount: 1_200_000,
        min_order_amount: 0,
        scope_type: 'ALL_SHOP',
        eligible_subtotal: 1_200_000,
        eligible_sku_ids: [SKU_1],
      })
      .mockResolvedValueOnce({
        usage_id: '01950000-0000-7000-8000-00000000cc04',
        coupon_id: '01950000-0000-7000-8000-00000000c004',
        code: 'FREESHIP30',
        type: 'FREE_SHIPPING',
        discount_value: 30_000,
        max_discount_amount: 30_000,
        discount_amount: 30_000,
        min_order_amount: 0,
        scope_type: 'ALL_SHOP',
        eligible_subtotal: 1_200_000,
        eligible_sku_ids: [SKU_1],
      });
    const zeroOrder = await h.service.createOrder(
      CUSTOMER_A,
      '550e8400-e29b-41d4-a716-446655440004',
      {
        address_id: ADDRESS_A,
        payment_method: 'COD',
        items: [{ sku_id: SKU_1, quantity: 1 }],
        coupon_codes: ['FREEALL', 'FREESHIP30'],
      },
    );
    expect(zeroOrder.order.grand_total).toBe(0);
    expect(zeroOrder.order.payment_method).toBe('ZERO_AMOUNT');
    expect(zeroOrder.order.order_status).toBe('CONFIRMED');
    expect(zeroOrder.order.payment_status).toBe('PAID');

    // 4. Checkout without explicit items -> reads selected items from Cart
    const cartOrder = await h.service.createOrder(
      CUSTOMER_A,
      '550e8400-e29b-41d4-a716-446655440005',
      {
        address_id: ADDRESS_A,
        payment_method: 'COD',
      },
    );
    expect(h.cartMock.getSelectedItemsForOrder).toHaveBeenCalledWith(CUSTOMER_A);
    expect(cartOrder.order.items).toHaveLength(2);
    expect(cartOrder.order.subtotal_amount).toBe(2_000_000);
  });
});

describe('ProductsService — Block SKU rename & Product hard-delete when order_items exist', () => {
  it('blocks SKU rename (409 SKU_IMMUTABLE_HAS_HISTORY) when SKU exists in order_items', async () => {
    const ordersMock = {
      hasVariantOrderHistory: jest.fn(async () => true),
      hasAnyVariantOrderHistory: jest.fn(async () => true),
    };
    const prismaMock = {
      product: {
        findFirst: jest.fn(async () => ({
          id: PROD_1,
          basePrice: 1_200_000n,
          baseCompareAtPrice: null,
          status: 'ACTIVE',
          deletedAt: null,
          variants: [{ id: SKU_1 }],
        })),
      },
      productVariant: {
        findFirst: jest
          .fn()
          .mockResolvedValueOnce({
            id: SKU_1,
            productId: PROD_1,
            sku: 'FAWN-OLD-SKU',
            priceOverride: null,
            compareAtPriceOverride: null,
            isActive: true,
            deletedAt: null,
          })
          .mockResolvedValueOnce(null),
      },
      $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({}),
      ),
    };

    const productsService = new ProductsService(
      prismaMock as unknown as PrismaService,
      {} as CategoriesService,
      {} as StorageProvider,
      {
        hasVariantHistory: jest.fn(async () => false),
        hasAnyVariantHistory: jest.fn(async () => false),
      } as unknown as InventoryService,
      ordersMock as unknown as OrdersService,
    );

    await expect(
      productsService.updateVariant(PROD_1, SKU_1, { sku: 'FAWN-NEW-SKU' }),
    ).rejects.toMatchObject({ errorCode: 'SKU_IMMUTABLE_HAS_HISTORY' });
    expect(ordersMock.hasVariantOrderHistory).toHaveBeenCalledWith(SKU_1, expect.anything());

    await expect(productsService.softDeleteProduct(PROD_1)).rejects.toMatchObject({
      errorCode: 'SKU_IMMUTABLE_HAS_HISTORY',
    });
    expect(ordersMock.hasAnyVariantOrderHistory).toHaveBeenCalledWith(
      [SKU_1],
      expect.anything(),
    );
  });
});

describe('OrdersController — Supertest HTTP (Idempotency, ValidationPipe, Anti-IDOR)', () => {
  let app: NestExpressApplication;
  let harness: ReturnType<typeof createOrderTestHarness>;
  let currentUser: ReturnType<typeof makeAuthUser> | null = null;

  beforeEach(async () => {
    harness = createOrderTestHarness();
    currentUser = makeAuthUser(CUSTOMER_A);

    const mod = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100 }])],
      controllers: [OrdersController],
      providers: [
        { provide: OrdersService, useValue: harness.service },
        PermissionsGuard,
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (ctx: { switchToHttp: () => { getRequest: () => { user?: unknown } } }) => {
          if (!currentUser) {
            throw new BusinessException(
              'AUTH_TOKEN_INVALID',
              'Vui lòng đăng nhập.',
              HttpStatus.UNAUTHORIZED,
            );
          }
          ctx.switchToHttp().getRequest().user = currentUser;
          return true;
        },
      })
      .compile();

    app = mod.createNestApplication<NestExpressApplication>();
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

  afterEach(async () => {
    await app.close();
  });

  it('rejects unauthenticated checkout (401) and missing Idempotency-Key (400)', async () => {
    currentUser = null;
    await request(app.getHttpServer())
      .post('/api/v1/orders')
      .send({ address_id: ADDRESS_A, payment_method: 'COD' })
      .expect(401);

    currentUser = makeAuthUser(CUSTOMER_A);
    const missingKey = await request(app.getHttpServer())
      .post('/api/v1/orders')
      .send({ address_id: ADDRESS_A, payment_method: 'COD' })
      .expect(400);
    expect(missingKey.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
  });

  it('rejects client-spoofed pricing fields via forbidNonWhitelisted (400)', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/orders')
      .set('Idempotency-Key', IDEM_KEY_1)
      .send({
        address_id: ADDRESS_A,
        payment_method: 'COD',
        grand_total: 1,
        unit_price: 1,
      })
      .expect(400);
  });

  it('creates order once and replays with Idempotent-Replayed: true on duplicate request', async () => {
    const first = await request(app.getHttpServer())
      .post('/api/v1/orders')
      .set('Idempotency-Key', IDEM_KEY_1)
      .send({
        address_id: ADDRESS_A,
        payment_method: 'COD',
        items: [{ sku_id: SKU_1, quantity: 1 }],
      })
      .expect(201);

    const orderCode = first.body.data.order_code as string;
    expect(orderCode).toMatch(/^ORD-\d{8}-[A-Z2-9]{6}$/);

    const replay = await request(app.getHttpServer())
      .post('/api/v1/orders')
      .set('Idempotency-Key', IDEM_KEY_1)
      .send({
        address_id: ADDRESS_A,
        payment_method: 'COD',
        items: [{ sku_id: SKU_1, quantity: 1 }],
      })
      .expect(201);

    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body.data.id).toBe(first.body.data.id);
    expect(replay.body.data.order_code).toBe(orderCode);
  });

  it('isolates Idempotency-Key per user (no 500 P2002 and no IDOR) and accepts note alias', async () => {
    const orderA = await request(app.getHttpServer())
      .post('/api/v1/orders')
      .set('Idempotency-Key', IDEM_KEY_1)
      .send({
        address_id: ADDRESS_A,
        payment_method: 'COD',
        items: [{ sku_id: SKU_1, quantity: 1 }],
        note: 'Giao buổi sáng',
      })
      .expect(201);
    expect(orderA.body.data.customer_note).toBe('Giao buổi sáng');

    // Customer B sends the EXACT same Idempotency-Key -> creates B's own order cleanly without 500 or IDOR
    currentUser = makeAuthUser(CUSTOMER_B);
    const orderB = await request(app.getHttpServer())
      .post('/api/v1/orders')
      .set('Idempotency-Key', IDEM_KEY_1)
      .send({
        address_id: ADDRESS_B,
        payment_method: 'COD',
        items: [{ sku_id: SKU_2, quantity: 1 }],
      })
      .expect(201);

    expect(orderB.headers['idempotent-replayed']).toBeUndefined();
    expect(orderB.body.data.id).not.toBe(orderA.body.data.id);
    expect(orderB.body.data.user_id).toBe(CUSTOMER_B);
  });

  it('prevents IDOR: Customer B gets 404 when viewing or cancelling Customer A order', async () => {
    const created = await request(app.getHttpServer())
      .post('/api/v1/orders')
      .set('Idempotency-Key', IDEM_KEY_1)
      .send({
        address_id: ADDRESS_A,
        payment_method: 'COD',
        items: [{ sku_id: SKU_1, quantity: 1 }],
      })
      .expect(201);

    const orderCode = created.body.data.order_code as string;

    // Customer A can read their own order
    await request(app.getHttpServer())
      .get(`/api/v1/orders/${orderCode}`)
      .expect(200);

    // Customer B receives 404 RESOURCE_NOT_FOUND (never 403 or leaking data)
    currentUser = makeAuthUser(CUSTOMER_B);
    const idorRead = await request(app.getHttpServer())
      .get(`/api/v1/orders/${orderCode}`)
      .expect(404);
    expect(idorRead.body.error.code).toBe('RESOURCE_NOT_FOUND');

    const idorCancel = await request(app.getHttpServer())
      .post(`/api/v1/orders/${orderCode}/cancel`)
      .send({ reason: 'Cố tình hủy đơn người khác' })
      .expect(404);
    expect(idorCancel.body.error.code).toBe('RESOURCE_NOT_FOUND');
  });

  it('calls shipping.calculateOrderShippingFee BEFORE prisma.$transaction and falls back safely to FALLBACK on GHN error/timeout', async () => {
    const callOrder: string[] = [];
    const origTx = harness.prismaMock.$transaction;
    harness.prismaMock.$transaction = jest.fn(async (fn) => {
      callOrder.push('db_tx');
      return origTx(fn);
    }) as typeof harness.prismaMock.$transaction;

    const shippingMock = {
      calculateOrderShippingFee: jest.fn(async () => {
        callOrder.push('shipping_fee');
        throw new Error('GHN Sandbox timeout after 5000ms');
      }),
    };

    const ordersWithShipping = new OrdersService(
      harness.prismaMock as unknown as PrismaService,
      harness.productsMock as unknown as ProductsService,
      harness.inventoryMock as unknown as InventoryService,
      harness.couponsMock as unknown as CouponService,
      harness.cartMock as unknown as CartService,
      harness.addressesMock as unknown as AddressesService,
      harness.jobQueueMock as never,
      undefined,
      shippingMock as never,
    );

    const created = await ordersWithShipping.createOrder(CUSTOMER_A, IDEM_KEY_3, {
      address_id: ADDRESS_A,
      payment_method: 'COD',
      items: [{ sku_id: SKU_1, quantity: 1 }],
    });

    expect(callOrder).toEqual(['shipping_fee', 'db_tx']);
    expect(created.order.shipping_fee_source).toBe('FALLBACK');
    expect(created.order.shipping_fee).toBe(30_000);
    expect(created.order.grand_total).toBe(1_230_000);
  });
});
