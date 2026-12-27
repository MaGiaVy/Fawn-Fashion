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
import { ProductsService } from '../src/catalog/products.service';
import { CouponService } from '../src/coupon/coupon.service';
import { InventoryService } from '../src/inventory/inventory.service';
import { AdminOrdersController } from '../src/orders/admin-orders.controller';
import { AdminReturnsController } from '../src/orders/admin-returns.controller';
import { OrdersController } from '../src/orders/orders.controller';
import { OrdersService } from '../src/orders/orders.service';
import { ReturnsController } from '../src/orders/returns.controller';
import { ReturnsService } from '../src/orders/returns.service';
import {
  calculateReturnLineRefundAmount,
  isWithinReturnWindow,
  RETURN_WINDOW_MS,
} from '../src/orders/returns.types';
import { PaymentsService } from '../src/payments/payments.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { ShippingService } from '../src/shipping/shipping.service';
import { CloudinaryStorageAdapter } from '../src/storage/cloudinary-storage.adapter';
import { STORAGE_PROVIDER } from '../src/storage/storage-provider.interface';
import { UploadsController } from '../src/storage/uploads.controller';
import { AddressesService } from '../src/users/addresses.service';

const CUSTOMER_A = '01950000-0000-7000-8000-0000000000a1';
const CUSTOMER_B = '01950000-0000-7000-8000-0000000000b2';
const STAFF_ORDER = '01950000-0000-7000-8000-0000000000c1';
const STAFF_CS = '01950000-0000-7000-8000-0000000000c2';
const STAFF_WH = '01950000-0000-7000-8000-0000000000c3';
const WAREHOUSE_ID = '01950000-0000-7000-8000-0000000000f1';
const TEST_CLOUD_NAME =
  process.env.CLOUDINARY_CLOUD_NAME?.trim() || 'fawn-local-mock';
const validReturnEvidenceUrl = (file: string) =>
  `https://res.cloudinary.com/${TEST_CLOUD_NAME}/image/upload/fawn/returns/${file}`;

function makeAuthUser(id: string, role: RoleCode) {
  return {
    id,
    email: `${role.toLowerCase()}@fawn.vn`,
    fullName: `Fawn ${role}`,
    avatarUrl: null,
    roles: [role],
    permissions: ROLE_PERMISSION_MATRIX[role],
    sessionId: '01950000-0000-7000-8000-0000000000e1',
    tokenVersion: 1,
  };
}

interface StoredOrderItem {
  id: string;
  orderId: string;
  productId: string;
  variantId: string;
  productNameSnapshot: string;
  variantLabelSnapshot: string;
  skuSnapshot: string;
  imageUrlSnapshot: string;
  originalPriceSnapshot: bigint | null;
  unitPriceSnapshot: bigint;
  weightGramsSnapshot: number;
  quantity: number;
  lineSubtotal: bigint;
  allocatedDiscount: bigint;
  lineTotal: bigint;
  createdAt: Date;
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
}

interface StoredHistory {
  id: bigint;
  orderId: string;
  axis: string;
  fromStatus: string | null;
  toStatus: string;
  actorType: string;
  actorId: string | null;
  reason: string | null;
  createdAt: Date;
}

interface StoredReturnItem {
  id: string;
  returnRequestId: string;
  orderItemId: string;
  returnQty: number;
  refundAmount: bigint;
  inspectionResult: string | null;
  restockedQty: number;
  damagedQty: number;
  inspectionNote: string | null;
}

interface StoredReturn {
  id: string;
  returnCode: string;
  orderId: string;
  userId: string;
  status: string;
  reasonCode: string;
  description: string;
  evidenceUrls: unknown;
  refundBankInfo: unknown;
  calculatedRefundAmount: bigint;
  carrierName: string | null;
  trackingCode: string | null;
  rejectionReason: string | null;
  reviewedBy: string | null;
  reviewedAt: Date | null;
  returnShipDeadline: Date | null;
  receivedBy: string | null;
  receivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

describe('Unit: Pro-rata Return Refund & 7-Day Window Helpers', () => {
  it('computes exact BigInt pro-rata refund respecting allocated_discount and never exceeds lineTotal', () => {
    // 3 units x 300,000 = 900,000; allocated_discount = 100,000 => lineTotal = 800,000
    const lineTotal = 800_000n;
    const oneUnit = calculateReturnLineRefundAmount({
      lineTotal,
      orderedQty: 3,
      returnQty: 1,
    });
    const twoUnits = calculateReturnLineRefundAmount({
      lineTotal,
      orderedQty: 3,
      returnQty: 2,
    });
    const fullThree = calculateReturnLineRefundAmount({
      lineTotal,
      orderedQty: 3,
      returnQty: 3,
    });

    expect(oneUnit).toBe(266_666n);
    expect(twoUnits).toBe(533_333n);
    expect(oneUnit + twoUnits <= lineTotal).toBe(true);
    expect(fullThree).toBe(800_000n);
  });

  it('caps refund at lineTotal if returnQty exceeds orderedQty', () => {
    const refund = calculateReturnLineRefundAmount({
      lineTotal: 450_000n,
      orderedQty: 2,
      returnQty: 5,
    });
    expect(refund).toBe(450_000n);
  });

  it('enforces exact 7-day return window from delivered_at', () => {
    const now = new Date('2026-12-27T12:00:00.000Z');
    const delivered3DaysAgo = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000);
    const deliveredExact7Days = new Date(now.getTime() - RETURN_WINDOW_MS);
    const deliveredExpired = new Date(now.getTime() - RETURN_WINDOW_MS - 1);

    expect(isWithinReturnWindow(delivered3DaysAgo, now)).toBe(true);
    expect(isWithinReturnWindow(deliveredExact7Days, now)).toBe(true);
    expect(isWithinReturnWindow(deliveredExpired, now)).toBe(false);
    expect(isWithinReturnWindow(null, now)).toBe(false);
  });
});

describe('HTTP Integration: Order Cancellation, Admin Cancel & 7-Day Return Requests (#11)', () => {
  let app: NestExpressApplication;
  let ordersStore: Map<string, StoredOrder>;
  let orderItemsStore: Map<string, StoredOrderItem>;
  let historyStore: StoredHistory[];
  let returnsStore: Map<string, StoredReturn>;
  let returnItemsStore: Map<string, StoredReturnItem>;
  let historySeq = 1n;

  let releaseReservationMock: jest.Mock;
  let restockReturnRequestInTxMock: jest.Mock;
  let releaseCouponMock: jest.Mock;
  let syncPaymentCancelMock: jest.Mock;
  let markRefundPendingReturnMock: jest.Mock;
  let cancelActiveShipmentMock: jest.Mock;

  let activeUser = makeAuthUser(CUSTOMER_A, ROLE_CODES.CUSTOMER);

  function seedOrder(overrides: Partial<StoredOrder> & { id: string; orderCode: string }) {
    const now = new Date();
    const order: StoredOrder = {
      userId: CUSTOMER_A,
      warehouseId: WAREHOUSE_ID,
      idempotencyKey: '550e8400-e29b-41d4-a716-446655440099',
      orderStatus: 'CONFIRMED',
      paymentStatus: 'PAID',
      shipmentStatus: 'NOT_CREATED',
      returnStatus: 'NONE',
      paymentMethod: 'ZALOPAY',
      subtotalAmount: 900_000n,
      productDiscountAmount: 100_000n,
      shippingFee: 30_000n,
      shippingDiscountAmount: 0n,
      shippingFeeSource: 'CARRIER',
      grandTotal: 830_000n,
      shippingAddressSnapshot: {
        id: '01950000-0000-7000-8000-00000000ad01',
        recipient_name: 'Nguyễn Minh Thư',
        recipient_phone: '0901234567',
        province_id: 202,
        province_name: 'TP. Hồ Chí Minh',
        district_id: null,
        district_name: null,
        ward_code: '20101',
        ward_name: 'Phường Bến Nghé',
        street_address: '123 Lê Lợi',
        address_type: 'HOME',
        address_mode: 'NEW_2_LEVEL',
      },
      couponSnapshots: [],
      customerNote: null,
      internalNote: null,
      cancelReason: null,
      cancelledBy: null,
      paymentExpiresAt: null,
      confirmedAt: now,
      pickedUpAt: null,
      deliveredAt: null,
      completedAt: null,
      cancelledAt: null,
      createdAt: now,
      updatedAt: now,
      ...overrides,
    };
    ordersStore.set(order.id, order);
    return order;
  }

  function seedOrderItem(
    overrides: Partial<StoredOrderItem> & { id: string; orderId: string },
  ) {
    const item: StoredOrderItem = {
      productId: '01950000-0000-7000-8000-000000001001',
      variantId: '01950000-0000-7000-8000-000000002001',
      productNameSnapshot: 'Áo Blazer Vải Lanh Cát',
      variantLabelSnapshot: 'Cát / M',
      skuSnapshot: 'FWN-BLZ-SND-M',
      imageUrlSnapshot: '/images/look_blazer_sand.jpg',
      originalPriceSnapshot: 350_000n,
      unitPriceSnapshot: 300_000n,
      weightGramsSnapshot: 400,
      quantity: 3,
      lineSubtotal: 900_000n,
      allocatedDiscount: 100_000n,
      lineTotal: 800_000n,
      createdAt: new Date(),
      ...overrides,
    };
    orderItemsStore.set(item.id, item);
    return item;
  }

  function hydrateOrder(o: StoredOrder, include?: Record<string, unknown>) {
    const items = Array.from(orderItemsStore.values()).filter(
      (i) => i.orderId === o.id,
    );
    const statusHistory = historyStore.filter((h) => h.orderId === o.id);
    const returnRequest =
      Array.from(returnsStore.values()).find((r) => r.orderId === o.id) ?? null;
    return {
      ...o,
      ...(include?.items ? { items } : {}),
      ...(include?.statusHistory ? { statusHistory } : {}),
      ...(include?.returnRequest ? { returnRequest } : {}),
    };
  }

  function hydrateReturn(r: StoredReturn, include?: Record<string, unknown>) {
    const items = Array.from(returnItemsStore.values())
      .filter((i) => i.returnRequestId === r.id)
      .map((i) => ({
        ...i,
        orderItem: orderItemsStore.get(i.orderItemId),
      }));
    const order = ordersStore.get(r.orderId);
    return {
      ...r,
      ...(include?.items ? { items } : {}),
      ...(include?.order ? { order } : {}),
    };
  }

  beforeAll(async () => {
    ordersStore = new Map();
    orderItemsStore = new Map();
    historyStore = [];
    returnsStore = new Map();
    returnItemsStore = new Map();
    historySeq = 1n;
    activeUser = makeAuthUser(CUSTOMER_A, ROLE_CODES.CUSTOMER);

    releaseReservationMock = jest.fn().mockResolvedValue(undefined);
    restockReturnRequestInTxMock = jest.fn().mockResolvedValue(1);
    releaseCouponMock = jest.fn().mockResolvedValue(undefined);
    syncPaymentCancelMock = jest.fn().mockResolvedValue(true);
    markRefundPendingReturnMock = jest.fn().mockResolvedValue(true);
    cancelActiveShipmentMock = jest.fn().mockResolvedValue(true);

    const mockPrisma: Record<string, unknown> = {
      order: {
        findFirst: jest.fn(
          async ({
            where,
            include,
          }: {
            where: { orderCode?: string; userId?: string; id?: string };
            include?: Record<string, unknown>;
          }) => {
            const match = Array.from(ordersStore.values()).find(
              (o) =>
                (where.orderCode === undefined || o.orderCode === where.orderCode) &&
                (where.userId === undefined || o.userId === where.userId) &&
                (where.id === undefined || o.id === where.id),
            );
            return match ? hydrateOrder(match, include) : null;
          },
        ),
        findUnique: jest.fn(
          async ({
            where,
            include,
          }: {
            where: { id: string };
            include?: Record<string, unknown>;
          }) => {
            const o = ordersStore.get(where.id);
            return o ? hydrateOrder(o, include) : null;
          },
        ),
        findUniqueOrThrow: jest.fn(
          async ({
            where,
            include,
          }: {
            where: { id: string };
            include?: Record<string, unknown>;
          }) => {
            const o = ordersStore.get(where.id);
            if (!o) throw new Error('Order not found');
            return hydrateOrder(o, include);
          },
        ),
        update: jest.fn(
          async ({
            where,
            data,
          }: {
            where: { id: string };
            data: Partial<StoredOrder>;
          }) => {
            const o = ordersStore.get(where.id)!;
            Object.assign(o, data, { updatedAt: new Date() });
            return o;
          },
        ),
        updateMany: jest.fn(
          async ({
            where,
            data,
          }: {
            where: {
              id?: string;
              userId?: string;
              orderStatus?: string | { in: string[] };
              shipmentStatus?: string | { in: string[] };
            };
            data: Partial<StoredOrder>;
          }) => {
            let count = 0;
            for (const o of ordersStore.values()) {
              if (where.id !== undefined && o.id !== where.id) continue;
              if (where.userId !== undefined && o.userId !== where.userId) continue;
              if (where.orderStatus !== undefined) {
                const ok =
                  typeof where.orderStatus === 'string'
                    ? o.orderStatus === where.orderStatus
                    : where.orderStatus.in.includes(o.orderStatus);
                if (!ok) continue;
              }
              if (where.shipmentStatus !== undefined) {
                const ok =
                  typeof where.shipmentStatus === 'string'
                    ? o.shipmentStatus === where.shipmentStatus
                    : where.shipmentStatus.in.includes(o.shipmentStatus);
                if (!ok) continue;
              }
              Object.assign(o, data, { updatedAt: new Date() });
              count += 1;
            }
            return { count };
          },
        ),
        count: jest.fn(async () => ordersStore.size),
        findMany: jest.fn(
          async ({
            where,
            include,
          }: {
            where?: { userId?: string };
            include?: Record<string, unknown>;
          }) => {
            return Array.from(ordersStore.values())
              .filter((o) => !where?.userId || o.userId === where.userId)
              .map((o) => hydrateOrder(o, include));
          },
        ),
      },
      orderStatusHistory: {
        create: jest.fn(
          async ({
            data,
          }: {
            data: Omit<StoredHistory, 'id' | 'createdAt'>;
          }) => {
            const row: StoredHistory = {
              id: historySeq++,
              ...data,
              createdAt: new Date(),
            };
            historyStore.push(row);
            return row;
          },
        ),
        createMany: jest.fn(
          async ({
            data,
          }: {
            data: Array<Omit<StoredHistory, 'id' | 'createdAt'>>;
          }) => {
            for (const item of data) {
              historyStore.push({
                id: historySeq++,
                ...item,
                createdAt: new Date(),
              });
            }
            return { count: data.length };
          },
        ),
      },
      returnRequest: {
        create: jest.fn(
          async ({
            data,
            include,
          }: {
            data: StoredReturn & {
              items?: { create: Array<Omit<StoredReturnItem, 'returnRequestId' | 'inspectionResult' | 'restockedQty' | 'damagedQty' | 'inspectionNote'>> };
            };
            include?: Record<string, unknown>;
          }) => {
            const now = new Date();
            const row: StoredReturn = {
              id: data.id,
              returnCode: data.returnCode,
              orderId: data.orderId,
              userId: data.userId,
              status: data.status ?? 'REQUESTED',
              reasonCode: data.reasonCode,
              description: data.description,
              evidenceUrls: data.evidenceUrls ?? [],
              refundBankInfo: data.refundBankInfo ?? null,
              calculatedRefundAmount: data.calculatedRefundAmount,
              carrierName: null,
              trackingCode: null,
              rejectionReason: null,
              reviewedBy: null,
              reviewedAt: null,
              returnShipDeadline: null,
              receivedBy: null,
              receivedAt: null,
              createdAt: now,
              updatedAt: now,
            };
            returnsStore.set(row.id, row);
            if (data.items?.create) {
              for (const it of data.items.create) {
                returnItemsStore.set(it.id, {
                  id: it.id,
                  returnRequestId: row.id,
                  orderItemId: it.orderItemId,
                  returnQty: it.returnQty,
                  refundAmount: it.refundAmount,
                  inspectionResult: null,
                  restockedQty: 0,
                  damagedQty: 0,
                  inspectionNote: null,
                });
              }
            }
            return hydrateReturn(row, include);
          },
        ),
        findFirst: jest.fn(
          async ({
            where,
            include,
          }: {
            where: { id?: string; userId?: string };
            include?: Record<string, unknown>;
          }) => {
            const match = Array.from(returnsStore.values()).find(
              (r) =>
                (where.id === undefined || r.id === where.id) &&
                (where.userId === undefined || r.userId === where.userId),
            );
            return match ? hydrateReturn(match, include) : null;
          },
        ),
        findUnique: jest.fn(
          async ({
            where,
            include,
          }: {
            where: { id: string };
            include?: Record<string, unknown>;
          }) => {
            const r = returnsStore.get(where.id);
            return r ? hydrateReturn(r, include) : null;
          },
        ),
        update: jest.fn(
          async ({
            where,
            data,
            include,
          }: {
            where: { id: string };
            data: Partial<StoredReturn>;
            include?: Record<string, unknown>;
          }) => {
            const r = returnsStore.get(where.id)!;
            Object.assign(r, data, { updatedAt: new Date() });
            return hydrateReturn(r, include);
          },
        ),
        updateMany: jest.fn(
          async ({
            where,
            data,
          }: {
            where: { id?: string; status?: string | { in: string[] } };
            data: Partial<StoredReturn>;
          }) => {
            let count = 0;
            for (const r of returnsStore.values()) {
              if (where.id !== undefined && r.id !== where.id) continue;
              if (where.status !== undefined) {
                const ok =
                  typeof where.status === 'string'
                    ? r.status === where.status
                    : where.status.in.includes(r.status);
                if (!ok) continue;
              }
              Object.assign(r, data, { updatedAt: new Date() });
              count += 1;
            }
            return { count };
          },
        ),
        count: jest.fn(async () => returnsStore.size),
        findMany: jest.fn(
          async ({
            where,
            include,
          }: {
            where?: { userId?: string; status?: string };
            include?: Record<string, unknown>;
          }) => {
            return Array.from(returnsStore.values())
              .filter(
                (r) =>
                  (!where?.userId || r.userId === where.userId) &&
                  (!where?.status || r.status === where.status),
              )
              .map((r) => hydrateReturn(r, include));
          },
        ),
      },
      returnRequestItem: {
        findMany: jest.fn(
          async ({
            where,
          }: {
            where: { orderItemId?: { in: string[] } };
          }) => {
            const allowedIds = new Set(where.orderItemId?.in ?? []);
            return Array.from(returnItemsStore.values()).filter((ri) => {
              if (!allowedIds.has(ri.orderItemId)) return false;
              const parent = returnsStore.get(ri.returnRequestId);
              return (
                parent &&
                parent.status !== 'REJECTED' &&
                parent.status !== 'CANCELLED_BY_CUSTOMER'
              );
            });
          },
        ),
        update: jest.fn(
          async ({
            where,
            data,
          }: {
            where: { id: string };
            data: Partial<StoredReturnItem>;
          }) => {
            const ri = returnItemsStore.get(where.id)!;
            Object.assign(ri, data);
            return ri;
          },
        ),
      },
    };
    mockPrisma.$transaction = jest.fn(
      async (cb: (tx: Record<string, unknown>) => Promise<unknown>) => cb(mockPrisma),
    );

    const inventoryMock = {
      registerOrderExpiredHandler: jest.fn(),
      releaseReservation: releaseReservationMock,
      restockReturnRequestInTx: restockReturnRequestInTxMock,
    } as unknown as InventoryService;
    const couponMock = { releaseUsage: releaseCouponMock } as unknown as CouponService;
    const paymentsMock = {
      syncPaymentStatusForOrderCancelInTx: syncPaymentCancelMock,
      markRefundPendingForReturnedOrderInTx: markRefundPendingReturnMock,
    } as unknown as PaymentsService;
    const shippingMock = {
      cancelActiveShipmentForOrder: cancelActiveShipmentMock,
    } as unknown as ShippingService;
    const storageAdapter = new CloudinaryStorageAdapter();

    const ordersServiceInstance = new OrdersService(
      mockPrisma as unknown as PrismaService,
      {} as ProductsService,
      inventoryMock,
      couponMock,
      {} as CartService,
      {} as AddressesService,
      undefined,
      paymentsMock,
      shippingMock,
    );
    const returnsServiceInstance = new ReturnsService(
      mockPrisma as unknown as PrismaService,
      ordersServiceInstance,
      inventoryMock,
      paymentsMock,
      storageAdapter,
    );

    const moduleRef = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100 }])],
      controllers: [
        OrdersController,
        AdminOrdersController,
        ReturnsController,
        AdminReturnsController,
        UploadsController,
      ],
      providers: [
        { provide: OrdersService, useValue: ordersServiceInstance },
        { provide: ReturnsService, useValue: returnsServiceInstance },
        PermissionsGuard,
        { provide: STORAGE_PROVIDER, useValue: storageAdapter },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (ctx: {
          switchToHttp: () => { getRequest: () => { user?: unknown } };
        }) => {
          ctx.switchToHttp().getRequest().user = activeUser;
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

  beforeEach(() => {
    ordersStore.clear();
    orderItemsStore.clear();
    historyStore.length = 0;
    returnsStore.clear();
    returnItemsStore.clear();
    historySeq = 1n;
    activeUser = makeAuthUser(CUSTOMER_A, ROLE_CODES.CUSTOMER);
    releaseReservationMock.mockClear();
    restockReturnRequestInTxMock.mockClear();
    releaseCouponMock.mockClear();
    syncPaymentCancelMock.mockClear();
    syncPaymentCancelMock.mockResolvedValue(true);
    markRefundPendingReturnMock.mockClear();
    markRefundPendingReturnMock.mockResolvedValue(true);
    cancelActiveShipmentMock.mockClear();
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('allows customer self-cancel on CONFIRMED PAID order, releases stock & coupon, sets REFUND_PENDING, and writes audit history', async () => {
    const orderId = '01950000-0000-7000-8000-000000010001';
    seedOrder({
      id: orderId,
      orderCode: 'ORD-20261227-CONF01',
      orderStatus: 'CONFIRMED',
      paymentStatus: 'PAID',
      shipmentStatus: 'NOT_CREATED',
    });
    seedOrderItem({
      id: '01950000-0000-7000-8000-000000020001',
      orderId,
    });

    const res = await request(app.getHttpServer())
      .post('/api/v1/orders/ORD-20261227-CONF01/cancel')
      .send({ reason: 'Khách đổi ý muốn đổi size khác' })
      .expect(HttpStatus.OK);

    expect(res.body.success).toBe(true);
    expect(res.body.data.order_status).toBe('CANCELLED');
    expect(res.body.data.payment_status).toBe('REFUND_PENDING');
    expect(releaseReservationMock).toHaveBeenCalledWith(
      orderId,
      CUSTOMER_A,
      'Khách đổi ý muốn đổi size khác',
      expect.anything(),
    );
    expect(releaseCouponMock).toHaveBeenCalledWith(expect.anything(), orderId);
    expect(syncPaymentCancelMock).toHaveBeenCalledWith(
      expect.anything(),
      orderId,
      'REFUND_PENDING',
    );
    expect(historyStore.some((h) => h.axis === 'ORDER' && h.toStatus === 'CANCELLED')).toBe(true);
    expect(historyStore.some((h) => h.axis === 'PAYMENT' && h.toStatus === 'REFUND_PENDING')).toBe(true);
  });

  it('blocks customer self-cancel on PACKING and DELIVERED orders (409 ORDER_CANCEL_NOT_ALLOWED)', async () => {
    seedOrder({
      id: '01950000-0000-7000-8000-000000010002',
      orderCode: 'ORD-20261227-PACK01',
      orderStatus: 'PACKING',
      paymentStatus: 'PAID',
      shipmentStatus: 'NOT_CREATED',
    });
    seedOrder({
      id: '01950000-0000-7000-8000-000000010003',
      orderCode: 'ORD-20261227-DELV01',
      orderStatus: 'DELIVERED',
      paymentStatus: 'PAID',
      shipmentStatus: 'DELIVERED',
      deliveredAt: new Date(),
    });

    const resPack = await request(app.getHttpServer())
      .post('/api/v1/orders/ORD-20261227-PACK01/cancel')
      .send({ reason: 'Muốn hủy khi đang đóng gói' })
      .expect(HttpStatus.CONFLICT);
    expect(resPack.body.error.code).toBe('ORDER_CANCEL_NOT_ALLOWED');

    const resDelv = await request(app.getHttpServer())
      .post('/api/v1/orders/ORD-20261227-DELV01/cancel')
      .send({ reason: 'Muốn hủy sau khi đã giao' })
      .expect(HttpStatus.CONFLICT);
    expect(resDelv.body.error.code).toBe('ORDER_CANCEL_NOT_ALLOWED');
  });

  it('allows ORDER_STAFF to cancel PACKING order before PICKED_UP (cancels GHN shipment), blocks after PICKED_UP, and blocks CUSTOMER (403)', async () => {
    const packingId = '01950000-0000-7000-8000-000000010004';
    const pickedId = '01950000-0000-7000-8000-000000010005';
    seedOrder({
      id: packingId,
      orderCode: 'ORD-20261227-STFF01',
      orderStatus: 'PACKING',
      paymentStatus: 'PAID',
      shipmentStatus: 'READY_TO_PICK',
    });
    seedOrder({
      id: pickedId,
      orderCode: 'ORD-20261227-PICK01',
      orderStatus: 'PACKING',
      paymentStatus: 'PAID',
      shipmentStatus: 'PICKED_UP',
    });

    // Customer -> 403 Forbidden
    await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${packingId}/cancel`)
      .send({ reason: 'Khách cố gọi admin cancel' })
      .expect(HttpStatus.FORBIDDEN);

    // ORDER_STAFF -> 200 OK on READY_TO_PICK
    activeUser = makeAuthUser(STAFF_ORDER, ROLE_CODES.ORDER_STAFF);
    const resOk = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${packingId}/cancel`)
      .send({ reason: 'Khách liên hệ CSKH hủy trước khi bưu tá lấy hàng' })
      .expect(HttpStatus.OK);
    expect(resOk.body.data.order_status).toBe('CANCELLED');
    expect(resOk.body.data.payment_status).toBe('REFUND_PENDING');
    expect(cancelActiveShipmentMock).toHaveBeenCalledWith(
      STAFF_ORDER,
      packingId,
      'Khách liên hệ CSKH hủy trước khi bưu tá lấy hàng',
    );

    // ORDER_STAFF -> 409 on PICKED_UP
    const resBlocked = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${pickedId}/cancel`)
      .send({ reason: 'Cố hủy sau khi shipper đã lấy hàng' })
      .expect(HttpStatus.CONFLICT);
    expect(resBlocked.body.error.code).toBe('ORDER_CANCEL_NOT_ALLOWED');
  });

  it('creates a 7-day Return Request with exact pro-rata BigInt refund and updates return_status independently', async () => {
    const orderId = '01950000-0000-7000-8000-000000010006';
    const itemId = '01950000-0000-7000-8000-000000020006';
    seedOrder({
      id: orderId,
      orderCode: 'ORD-20261227-RET001',
      orderStatus: 'DELIVERED',
      paymentStatus: 'PAID',
      shipmentStatus: 'DELIVERED',
      returnStatus: 'NONE',
      paymentMethod: 'ZALOPAY',
      deliveredAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000),
    });
    // 3 units, lineTotal = 800,000 (allocated_discount = 100,000) -> returning 2 units = floor(800,000 * 2 / 3) = 533,333
    seedOrderItem({
      id: itemId,
      orderId,
      quantity: 3,
      lineSubtotal: 900_000n,
      allocatedDiscount: 100_000n,
      lineTotal: 800_000n,
    });

    const res = await request(app.getHttpServer())
      .post('/api/v1/orders/ORD-20261227-RET001/returns')
      .send({
        items: [{ order_item_id: itemId, quantity: 2 }],
        reason_code: 'WRONG_SIZE_COLOR',
        description: 'Áo hơi rộng vai so với bảng size, còn nguyên tem mác chưa giặt.',
        evidence_urls: [validReturnEvidenceUrl('img1.webp')],
      })
      .expect(HttpStatus.CREATED);

    expect(res.body.data.status).toBe('REQUESTED');
    expect(res.body.data.calculated_refund_amount).toBe(533_333);
    expect(res.body.data.items[0].refund_amount).toBe(533_333);
    expect(ordersStore.get(orderId)!.returnStatus).toBe('REQUESTED');
    expect(ordersStore.get(orderId)!.orderStatus).toBe('DELIVERED');

    // Duplicate Return Request on same order -> 409 RETURN_ALREADY_EXISTS
    const dup = await request(app.getHttpServer())
      .post('/api/v1/orders/ORD-20261227-RET001/returns')
      .send({
        items: [{ order_item_id: itemId, quantity: 1 }],
        reason_code: 'WRONG_SIZE_COLOR',
        description: 'Gửi thêm yêu cầu trả hàng lần 2 trên cùng đơn.',
        evidence_urls: [validReturnEvidenceUrl('img2.webp')],
      })
      .expect(HttpStatus.CONFLICT);
    expect(dup.body.error.code).toBe('RETURN_ALREADY_EXISTS');
  });

  it('rejects Return Request after 7-day window (400 RETURN_WINDOW_EXPIRED) and when return_qty > ordered_qty', async () => {
    const expiredOrderId = '01950000-0000-7000-8000-000000010007';
    const expiredItemId = '01950000-0000-7000-8000-000000020007';
    seedOrder({
      id: expiredOrderId,
      orderCode: 'ORD-20261227-EXP001',
      orderStatus: 'DELIVERED',
      paymentStatus: 'PAID',
      shipmentStatus: 'DELIVERED',
      deliveredAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000),
    });
    seedOrderItem({ id: expiredItemId, orderId: expiredOrderId, quantity: 2 });

    const resExp = await request(app.getHttpServer())
      .post('/api/v1/orders/ORD-20261227-EXP001/returns')
      .send({
        items: [{ order_item_id: expiredItemId, quantity: 1 }],
        reason_code: 'DEFECTIVE_PRODUCT',
        description: 'Quá hạn 7 ngày vẫn gửi yêu cầu trả hàng.',
        evidence_urls: [validReturnEvidenceUrl('img1.webp')],
      })
      .expect(HttpStatus.BAD_REQUEST);
    expect(resExp.body.error.code).toBe('RETURN_WINDOW_EXPIRED');

    // Within 7 days, but return_qty > ordered_qty
    const validOrderId = '01950000-0000-7000-8000-000000010008';
    const validItemId = '01950000-0000-7000-8000-000000020008';
    seedOrder({
      id: validOrderId,
      orderCode: 'ORD-20261227-QTY001',
      orderStatus: 'DELIVERED',
      paymentStatus: 'PAID',
      shipmentStatus: 'DELIVERED',
      deliveredAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
    });
    seedOrderItem({ id: validItemId, orderId: validOrderId, quantity: 1 });

    const resOver = await request(app.getHttpServer())
      .post('/api/v1/orders/ORD-20261227-QTY001/returns')
      .send({
        items: [{ order_item_id: validItemId, quantity: 2 }],
        reason_code: 'DEFECTIVE_PRODUCT',
        description: 'Số lượng yêu cầu trả vượt quá số lượng đã mua.',
        evidence_urls: [validReturnEvidenceUrl('img1.webp')],
      })
      .expect(HttpStatus.BAD_REQUEST);
    expect(resOver.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('enforces COD bank_info requirement and executes approve -> tracking -> receive-inspect (RESELLABLE restock vs DAMAGED no-restock)', async () => {
    const orderId = '01950000-0000-7000-8000-000000010009';
    const itemId = '01950000-0000-7000-8000-000000020009';
    seedOrder({
      id: orderId,
      orderCode: 'ORD-20261227-COD001',
      orderStatus: 'DELIVERED',
      paymentStatus: 'PAID',
      shipmentStatus: 'DELIVERED',
      paymentMethod: 'COD',
      deliveredAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000),
    });
    seedOrderItem({ id: itemId, orderId, quantity: 2 });

    // Missing bank_info on COD -> 400
    await request(app.getHttpServer())
      .post('/api/v1/orders/ORD-20261227-COD001/returns')
      .send({
        items: [{ order_item_id: itemId, quantity: 2 }],
        reason_code: 'DEFECTIVE_PRODUCT',
        description: 'Một chiếc bị lỗi chỉ, một chiếc không vừa size.',
        evidence_urls: [validReturnEvidenceUrl('cod1.webp')],
      })
      .expect(HttpStatus.BAD_REQUEST);

    // With bank_info -> 201
    const createRes = await request(app.getHttpServer())
      .post('/api/v1/orders/ORD-20261227-COD001/returns')
      .send({
        items: [{ order_item_id: itemId, quantity: 2 }],
        reason_code: 'DEFECTIVE_PRODUCT',
        description: 'Một chiếc bị lỗi chỉ, một chiếc không vừa size.',
        evidence_urls: [validReturnEvidenceUrl('cod1.webp')],
        bank_info: {
          bank_name: 'Vietcombank',
          account_number: '0123456789',
          account_holder: 'NGUYEN MINH THU',
        },
      })
      .expect(HttpStatus.CREATED);
    const returnId = createRes.body.data.id as string;
    const returnItemId = createRes.body.data.items[0].id as string;

    // CS_STAFF approves -> APPROVED
    activeUser = makeAuthUser(STAFF_CS, ROLE_CODES.CS_STAFF);
    const approveRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/returns/${returnId}/approve`)
      .expect(HttpStatus.OK);
    expect(approveRes.body.data.status).toBe('APPROVED');
    expect(approveRes.body.data.return_ship_deadline).toBeTruthy();

    // Customer submits return tracking -> RETURN_SHIPPING
    activeUser = makeAuthUser(CUSTOMER_A, ROLE_CODES.CUSTOMER);
    const trackRes = await request(app.getHttpServer())
      .patch(`/api/v1/returns/${returnId}/tracking`)
      .send({ carrier_name: 'GHN', tracking_code: 'GHN-RET-998877' })
      .expect(HttpStatus.OK);
    expect(trackRes.body.data.status).toBe('RETURN_SHIPPING');

    // WAREHOUSE_MANAGER receives & inspects: 1 RESELLABLE + 1 DAMAGED
    activeUser = makeAuthUser(STAFF_WH, ROLE_CODES.WAREHOUSE_MANAGER);
    const inspectRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/returns/${returnId}/receive-inspect`)
      .send({
        items: [
          {
            return_item_id: returnItemId,
            resellable_qty: 1,
            damaged_qty: 1,
            inspection_note: '1 chiếc nguyên tem nhập kho, 1 chiếc rách chỉ loại kho lỗi',
          },
        ],
      })
      .expect(HttpStatus.OK);

    expect(inspectRes.body.data.status).toBe('REFUND_PENDING');
    expect(ordersStore.get(orderId)!.returnStatus).toBe('REFUND_PENDING');
    expect(ordersStore.get(orderId)!.paymentStatus).toBe('REFUND_PENDING');

    // Inventory restock called with ONLY resellable_qty = 1 (DAMAGED = 1 is NOT restocked!)
    expect(restockReturnRequestInTxMock).toHaveBeenCalledTimes(1);
    expect(restockReturnRequestInTxMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        warehouseId: WAREHOUSE_ID,
        returnRequestId: returnId,
        items: [{ variantId: '01950000-0000-7000-8000-000000002001', restockQty: 1 }],
      }),
    );
    expect(markRefundPendingReturnMock).toHaveBeenCalledWith(
      expect.anything(),
      orderId,
    );
  });

  it('prevents IDOR (Customer B gets 404 on Customer A order & return) and signs Cloudinary upload for returns folder', async () => {
    const orderId = '01950000-0000-7000-8000-000000010010';
    const itemId = '01950000-0000-7000-8000-000000020010';
    seedOrder({
      id: orderId,
      orderCode: 'ORD-20261227-IDOR01',
      userId: CUSTOMER_A,
      orderStatus: 'DELIVERED',
      paymentStatus: 'PAID',
      shipmentStatus: 'DELIVERED',
      deliveredAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
    });
    seedOrderItem({ id: itemId, orderId, quantity: 1 });

    // Customer A creates return request
    const created = await request(app.getHttpServer())
      .post('/api/v1/orders/ORD-20261227-IDOR01/returns')
      .send({
        items: [{ order_item_id: itemId, quantity: 1 }],
        reason_code: 'CHANGE_OF_MIND',
        description: 'Sản phẩm nguyên vẹn, muốn hoàn tiền trong 7 ngày.',
        evidence_urls: [validReturnEvidenceUrl('idor1.webp')],
      })
      .expect(HttpStatus.CREATED);
    const returnId = created.body.data.id as string;

    // Customer A signs Cloudinary upload for `returns` folder
    const signRes = await request(app.getHttpServer())
      .post('/api/v1/uploads/signature')
      .send({
        folder: 'returns',
        mime_type: 'image/webp',
        file_size_bytes: 512_000,
      })
      .expect(HttpStatus.CREATED);
    expect(signRes.body.data.folder).toBe('fawn/returns');
    expect(signRes.body.data.signature).toBeTruthy();

    // Switch to Customer B -> all attempts return 404 RESOURCE_NOT_FOUND
    activeUser = makeAuthUser(CUSTOMER_B, ROLE_CODES.CUSTOMER);

    await request(app.getHttpServer())
      .get('/api/v1/orders/ORD-20261227-IDOR01')
      .expect(HttpStatus.NOT_FOUND);

    await request(app.getHttpServer())
      .post('/api/v1/orders/ORD-20261227-IDOR01/cancel')
      .send({ reason: 'Customer B cố hủy đơn Customer A' })
      .expect(HttpStatus.NOT_FOUND);

    await request(app.getHttpServer())
      .post('/api/v1/orders/ORD-20261227-IDOR01/returns')
      .send({
        items: [{ order_item_id: itemId, quantity: 1 }],
        reason_code: 'CHANGE_OF_MIND',
        description: 'Customer B cố tạo yêu cầu trả hàng đơn người khác.',
        evidence_urls: [validReturnEvidenceUrl('idor2.webp')],
      })
      .expect(HttpStatus.NOT_FOUND);

    await request(app.getHttpServer())
      .get(`/api/v1/returns/${returnId}`)
      .expect(HttpStatus.NOT_FOUND);
  });

  it('rejects untrusted / wrong-cloud / wrong-folder / local-path evidence URLs with 400 VALIDATION_ERROR', async () => {
    const orderId = '01950000-0000-7000-8000-000000010011';
    const itemId = '01950000-0000-7000-8000-000000020011';
    seedOrder({
      id: orderId,
      orderCode: 'ORD-20261227-EVD001',
      orderStatus: 'DELIVERED',
      paymentStatus: 'PAID',
      shipmentStatus: 'DELIVERED',
      deliveredAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
    });
    seedOrderItem({ id: itemId, orderId, quantity: 1 });

    const invalidPayloads = [
      { evidence_urls: ['https://evil.example.com/fake.webp'] },
      { evidence_urls: ['https://res.cloudinary.com/evil-cloud/image/upload/fawn/returns/img.webp'] },
      { evidence_urls: [`https://res.cloudinary.com/${TEST_CLOUD_NAME}/image/upload/fawn/avatars/img.webp`] },
      { evidence_urls: ['/images/look_blazer_sand.jpg'] },
      {
        evidence_media: [
          {
            object_key: 'fawn/returns/valid-key',
            secure_url: 'https://res.cloudinary.com/evil-cloud/image/upload/fawn/returns/valid-key.webp',
          },
        ],
      },
    ];

    for (const payload of invalidPayloads) {
      const res = await request(app.getHttpServer())
        .post('/api/v1/orders/ORD-20261227-EVD001/returns')
        .send({
          items: [{ order_item_id: itemId, quantity: 1 }],
          reason_code: 'DEFECTIVE_PRODUCT',
          description: 'Kiểm tra chặn URL ảnh minh chứng không hợp lệ.',
          ...payload,
        })
        .expect(HttpStatus.BAD_REQUEST);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('blocks repeat receive-inspect with 409 without double-restocking, and skips restock on 100% DAMAGED', async () => {
    // Case 1: repeat receive-inspect -> 409 and restock called only once
    const orderId1 = '01950000-0000-7000-8000-000000010012';
    const itemId1 = '01950000-0000-7000-8000-000000020012';
    seedOrder({
      id: orderId1,
      orderCode: 'ORD-20261227-DUP001',
      orderStatus: 'DELIVERED',
      paymentStatus: 'PAID',
      shipmentStatus: 'DELIVERED',
      deliveredAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
    });
    seedOrderItem({ id: itemId1, orderId: orderId1, quantity: 2 });

    const created1 = await request(app.getHttpServer())
      .post('/api/v1/orders/ORD-20261227-DUP001/returns')
      .send({
        items: [{ order_item_id: itemId1, quantity: 2 }],
        reason_code: 'WRONG_SIZE_COLOR',
        description: 'Trả 2 sản phẩm còn nguyên tem mác để kiểm tra chống double-restock.',
        evidence_urls: [validReturnEvidenceUrl('dup1.webp')],
      })
      .expect(HttpStatus.CREATED);
    const retId1 = created1.body.data.id as string;
    const retItemId1 = created1.body.data.items[0].id as string;

    activeUser = makeAuthUser(STAFF_CS, ROLE_CODES.CS_STAFF);
    await request(app.getHttpServer())
      .post(`/api/v1/admin/returns/${retId1}/approve`)
      .expect(HttpStatus.OK);

    activeUser = makeAuthUser(STAFF_WH, ROLE_CODES.WAREHOUSE_MANAGER);
    await request(app.getHttpServer())
      .post(`/api/v1/admin/returns/${retId1}/receive-inspect`)
      .send({
        items: [{ return_item_id: retItemId1, resellable_qty: 2, damaged_qty: 0 }],
      })
      .expect(HttpStatus.OK);

    const repeatRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/returns/${retId1}/receive-inspect`)
      .send({
        items: [{ return_item_id: retItemId1, resellable_qty: 2, damaged_qty: 0 }],
      })
      .expect(HttpStatus.CONFLICT);
    expect(repeatRes.body.error.code).toBe('ORDER_INVALID_TRANSITION');
    expect(restockReturnRequestInTxMock).toHaveBeenCalledTimes(1);

    // Case 2: 100% DAMAGED -> does NOT call restockReturnRequestInTx, and does NOT set orders.payment_status=REFUND_PENDING if payments sync returns false
    restockReturnRequestInTxMock.mockClear();
    markRefundPendingReturnMock.mockResolvedValueOnce(false);
    activeUser = makeAuthUser(CUSTOMER_A, ROLE_CODES.CUSTOMER);
    const orderId2 = '01950000-0000-7000-8000-000000010013';
    const itemId2 = '01950000-0000-7000-8000-000000020013';
    seedOrder({
      id: orderId2,
      orderCode: 'ORD-20261227-DMG001',
      orderStatus: 'DELIVERED',
      paymentStatus: 'UNPAID',
      shipmentStatus: 'DELIVERED',
      paymentMethod: 'COD',
      deliveredAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
    });
    seedOrderItem({ id: itemId2, orderId: orderId2, quantity: 1 });

    const created2 = await request(app.getHttpServer())
      .post('/api/v1/orders/ORD-20261227-DMG001/returns')
      .send({
        items: [{ order_item_id: itemId2, quantity: 1 }],
        reason_code: 'DEFECTIVE_PRODUCT',
        description: 'Sản phẩm bị rách vải hoàn toàn, không thể tái bán.',
        evidence_urls: [validReturnEvidenceUrl('dmg1.webp')],
        bank_info: {
          bank_name: 'Techcombank',
          account_number: '190012345678',
          account_holder: 'NGUYEN MINH THU',
        },
      })
      .expect(HttpStatus.CREATED);
    const retId2 = created2.body.data.id as string;
    const retItemId2 = created2.body.data.items[0].id as string;

    activeUser = makeAuthUser(STAFF_CS, ROLE_CODES.CS_STAFF);
    await request(app.getHttpServer())
      .post(`/api/v1/admin/returns/${retId2}/approve`)
      .expect(HttpStatus.OK);

    activeUser = makeAuthUser(STAFF_WH, ROLE_CODES.WAREHOUSE_MANAGER);
    await request(app.getHttpServer())
      .post(`/api/v1/admin/returns/${retId2}/receive-inspect`)
      .send({
        items: [{ return_item_id: retItemId2, resellable_qty: 0, damaged_qty: 1 }],
      })
      .expect(HttpStatus.OK);

    expect(restockReturnRequestInTxMock).not.toHaveBeenCalled();
    expect(ordersStore.get(orderId2)!.paymentStatus).toBe('UNPAID');
  });

  it('maps Prisma P2002 unique violation in createReturnRequest to 409 RETURN_ALREADY_EXISTS', async () => {
    const orderId = '01950000-0000-7000-8000-000000010014';
    const itemId = '01950000-0000-7000-8000-000000020014';
    seedOrder({
      id: orderId,
      orderCode: 'ORD-20261227-P2002A',
      orderStatus: 'DELIVERED',
      paymentStatus: 'PAID',
      shipmentStatus: 'DELIVERED',
      deliveredAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
    });
    seedOrderItem({ id: itemId, orderId, quantity: 1 });

    // Simulate concurrent insert hitting uq_return_requests_order_id (P2002)
    const returnsService = app.get(ReturnsService);
    const prismaRef = (returnsService as unknown as {
      prisma: { returnRequest: { create: jest.Mock } };
    }).prisma;
    prismaRef.returnRequest.create.mockRejectedValueOnce(
      Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }),
    );

    const res = await request(app.getHttpServer())
      .post('/api/v1/orders/ORD-20261227-P2002A/returns')
      .send({
        items: [{ order_item_id: itemId, quantity: 1 }],
        reason_code: 'CHANGE_OF_MIND',
        description: 'Mô phỏng race condition P2002 tạo trùng yêu cầu trả hàng.',
        evidence_urls: [validReturnEvidenceUrl('p2002.webp')],
      })
      .expect(HttpStatus.CONFLICT);

    expect(res.body.error.code).toBe('RETURN_ALREADY_EXISTS');
  });
});
