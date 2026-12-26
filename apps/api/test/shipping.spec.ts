import { HttpStatus, ValidationPipe, VersioningType } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import * as request from 'supertest';
import { JwtAuthGuard } from '../src/auth/jwt-auth.guard';
import {
  ROLE_CODES,
  ROLE_PERMISSION_MATRIX,
  type RoleCode,
} from '../src/auth/rbac.constants';
import { ProductsService } from '../src/catalog/products.service';
import { BusinessException } from '../src/common/api-response';
import { InventoryService } from '../src/inventory/inventory.service';
import { JOB_QUEUE, type JobQueue } from '../src/job-queue/job-queue.interface';
import { OrdersService } from '../src/orders/orders.service';
import { PaymentsService } from '../src/payments/payments.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { MockGhnAdapter } from '../src/shipping/adapters/mock-ghn.adapter';
import { AdminShipmentsController } from '../src/shipping/admin-shipments.controller';
import { ShippingLocationsService } from '../src/shipping/ghn-locations.service';
import { SHIPPING_CARRIER_ADAPTER } from '../src/shipping/shipping-carrier-adapter.interface';
import { ShippingWebhooksController } from '../src/shipping/shipping-webhooks.controller';
import { ShippingController } from '../src/shipping/shipping.controller';
import { ShippingService } from '../src/shipping/shipping.service';
import {
  assertShippingSecurityConfig,
  mapGhnStatusToShipmentStatus,
  shouldAdvanceShipmentStatus,
} from '../src/shipping/shipping.types';
import { AddressesService } from '../src/users/addresses.service';

const CUSTOMER_A = '01950000-0000-7000-8000-0000000000a1';
const CUSTOMER_B = '01950000-0000-7000-8000-0000000000b2';
const STAFF_USER = '01950000-0000-7000-8000-0000000000c3';
const WAREHOUSE_USER = '01950000-0000-7000-8000-0000000000d4';
const WAREHOUSE_ID = '01950000-0000-7000-8000-0000000000f1';
const ADDRESS_A_ID = '01950000-0000-7000-8000-000000002001';
const SKU_1_ID = '01950000-0000-7000-8000-000000003001';
const SKU_HEAVY_ID = '01950000-0000-7000-8000-000000003002';
const ORDER_COD_ID = '01950000-0000-7000-8000-000000004001';
const ORDER_ZALOPAY_UNPAID_ID = '01950000-0000-7000-8000-000000004002';
const ORDER_ZALOPAY_PAID_ID = '01950000-0000-7000-8000-000000004003';
const ORDER_RETURN_ID = '01950000-0000-7000-8000-000000004004';

function makeAuthUser(id: string, role: RoleCode = ROLE_CODES.CUSTOMER) {
  return {
    id,
    email: `${role.toLowerCase()}@fawn.vn`,
    fullName: 'Fawn User',
    avatarUrl: null,
    roles: [role],
    permissions: ROLE_PERMISSION_MATRIX[role],
    sessionId: '01950000-0000-7000-8000-0000000000f9',
    tokenVersion: 1,
  };
}

interface StoredOrder {
  id: string;
  orderCode: string;
  userId: string;
  warehouseId: string;
  orderStatus: string;
  paymentStatus: string;
  shipmentStatus: string;
  paymentMethod: string;
  subtotalAmount: bigint;
  shippingFee: bigint;
  grandTotal: bigint;
  customerNote: string | null;
  pickedUpAt: Date | null;
  deliveredAt: Date | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
  shippingAddressSnapshot: Record<string, unknown>;
  warehouse: {
    id: string;
    name: string;
    contactName: string;
    contactPhone: string;
    provinceId: number;
    districtId: number | null;
    wardCode: string;
    streetAddress: string;
  };
  items: Array<{
    id: string;
    variantId: string;
    productNameSnapshot: string;
    skuSnapshot: string;
    unitPriceSnapshot: bigint;
    weightGramsSnapshot: number;
    quantity: number;
  }>;
}

interface StoredShipment {
  id: string;
  orderId: string;
  carrier: string;
  trackingCode: string;
  status: string;
  weightGrams: number;
  codAmount: bigint;
  actualCarrierFee: bigint;
  requiredNote: string;
  deliveryAttemptCount: number;
  carrierIncidentFlag: boolean;
  pendingWarehouseRestock: boolean;
  restockedAt: Date | null;
  restockedBy: string | null;
  expectedDeliveryAt: Date | null;
  pickedUpAt: Date | null;
  deliveredAt: Date | null;
  lastSyncedAt: Date;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

interface StoredEvent {
  id: bigint;
  shipmentId: string;
  eventDedupKey: string;
  carrierStatus: string;
  mappedStatus: string;
  description: string | null;
  location: string | null;
  occurredAt: Date;
  createdAt: Date;
}

interface StoredWebhookLog {
  id: bigint;
  carrier: string;
  trackingCode: string | null;
  signatureValid: boolean;
  duplicateIgnored: boolean;
  rawPayload: unknown;
  errorMessage: string | null;
  receivedAt: Date;
}

function createHarness() {
  const warehouse = {
    id: WAREHOUSE_ID,
    name: 'Kho Fawn TP.HCM',
    contactName: 'Fawn Atelier',
    contactPhone: '0901234567',
    provinceId: 202,
    districtId: 1442,
    wardCode: '20101',
    streetAddress: '123 Lê Lợi',
  };

  const baseAddress = {
    id: ADDRESS_A_ID,
    recipient_name: 'Nguyễn Văn A',
    recipient_phone: '0909888777',
    province_id: 202,
    province_name: 'TP. Hồ Chí Minh',
    district_id: 1442,
    district_name: 'Quận 1',
    ward_code: '20101',
    ward_name: 'Phường Bến Nghé',
    street_address: '45 Đồng Khởi',
    address_type: 'HOME',
    address_mode: 'NEW_2_LEVEL',
  };

  const orders = new Map<string, StoredOrder>([
    [
      ORDER_COD_ID,
      {
        id: ORDER_COD_ID,
        orderCode: 'ORD-20261226-COD001',
        userId: CUSTOMER_A,
        warehouseId: WAREHOUSE_ID,
        orderStatus: 'CONFIRMED',
        paymentStatus: 'UNPAID',
        shipmentStatus: 'NOT_CREATED',
        paymentMethod: 'COD',
        subtotalAmount: 850_000n,
        shippingFee: 25_000n,
        grandTotal: 875_000n,
        customerNote: 'Giao giờ hành chính',
        pickedUpAt: null,
        deliveredAt: null,
        cancelledAt: null,
        cancelReason: null,
        shippingAddressSnapshot: baseAddress,
        warehouse,
        items: [
          {
            id: 'oi-1',
            variantId: SKU_1_ID,
            productNameSnapshot: 'Áo Blazer Linen',
            skuSnapshot: 'BLZ-SAND-M',
            unitPriceSnapshot: 850_000n,
            weightGramsSnapshot: 450,
            quantity: 2,
          },
        ],
      },
    ],
    [
      ORDER_ZALOPAY_UNPAID_ID,
      {
        id: ORDER_ZALOPAY_UNPAID_ID,
        orderCode: 'ORD-20261226-ZLP001',
        userId: CUSTOMER_A,
        warehouseId: WAREHOUSE_ID,
        orderStatus: 'CONFIRMED',
        paymentStatus: 'PENDING',
        shipmentStatus: 'NOT_CREATED',
        paymentMethod: 'ZALOPAY',
        subtotalAmount: 850_000n,
        shippingFee: 25_000n,
        grandTotal: 875_000n,
        customerNote: null,
        pickedUpAt: null,
        deliveredAt: null,
        cancelledAt: null,
        cancelReason: null,
        shippingAddressSnapshot: baseAddress,
        warehouse,
        items: [
          {
            id: 'oi-2',
            variantId: SKU_1_ID,
            productNameSnapshot: 'Áo Blazer Linen',
            skuSnapshot: 'BLZ-SAND-M',
            unitPriceSnapshot: 850_000n,
            weightGramsSnapshot: 450,
            quantity: 1,
          },
        ],
      },
    ],
    [
      ORDER_ZALOPAY_PAID_ID,
      {
        id: ORDER_ZALOPAY_PAID_ID,
        orderCode: 'ORD-20261226-ZLP002',
        userId: CUSTOMER_A,
        warehouseId: WAREHOUSE_ID,
        orderStatus: 'CONFIRMED',
        paymentStatus: 'PAID',
        shipmentStatus: 'NOT_CREATED',
        paymentMethod: 'ZALOPAY',
        subtotalAmount: 850_000n,
        shippingFee: 25_000n,
        grandTotal: 875_000n,
        customerNote: null,
        pickedUpAt: null,
        deliveredAt: null,
        cancelledAt: null,
        cancelReason: null,
        shippingAddressSnapshot: baseAddress,
        warehouse,
        items: [
          {
            id: 'oi-3',
            variantId: SKU_1_ID,
            productNameSnapshot: 'Áo Blazer Linen',
            skuSnapshot: 'BLZ-SAND-M',
            unitPriceSnapshot: 850_000n,
            weightGramsSnapshot: 450,
            quantity: 1,
          },
        ],
      },
    ],
    [
      ORDER_RETURN_ID,
      {
        id: ORDER_RETURN_ID,
        orderCode: 'ORD-20261226-RET001',
        userId: CUSTOMER_A,
        warehouseId: WAREHOUSE_ID,
        orderStatus: 'CONFIRMED',
        paymentStatus: 'PAID',
        shipmentStatus: 'NOT_CREATED',
        paymentMethod: 'ZALOPAY',
        subtotalAmount: 850_000n,
        shippingFee: 25_000n,
        grandTotal: 875_000n,
        customerNote: null,
        pickedUpAt: null,
        deliveredAt: null,
        cancelledAt: null,
        cancelReason: null,
        shippingAddressSnapshot: baseAddress,
        warehouse,
        items: [
          {
            id: 'oi-4',
            variantId: SKU_1_ID,
            productNameSnapshot: 'Áo Blazer Linen',
            skuSnapshot: 'BLZ-SAND-M',
            unitPriceSnapshot: 850_000n,
            weightGramsSnapshot: 450,
            quantity: 2,
          },
        ],
      },
    ],
  ]);

  const shipments = new Map<string, StoredShipment>();
  const events: StoredEvent[] = [];
  const webhookLogs: StoredWebhookLog[] = [];
  const committedStockOutOrderIds = new Set<string>();
  const codPaidOrderIds = new Set<string>();
  const refundPendingOrderIds = new Set<string>();
  const restockCalls: Array<{ shipmentId: string; totalRestocked: number }> = [];
  const enqueuedJobs: Array<{ jobType: string; dedupeKey?: string }> = [];
  let eventSeq = 1n;
  let logSeq = 1n;

  const attachEvents = (s: StoredShipment, include?: Record<string, unknown>) => {
    const out: Record<string, unknown> = { ...s };
    if (include?.trackingEvents) {
      out.trackingEvents = events
        .filter((e) => e.shipmentId === s.id)
        .sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());
    }
    if (include?.order) {
      const ord = orders.get(s.orderId);
      out.order = ord
        ? { orderCode: ord.orderCode, shippingFee: ord.shippingFee }
        : undefined;
    }
    return out;
  };

  const prismaMock: Record<string, unknown> = {
    $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>): Promise<unknown> => fn(prismaMock)),
    $queryRaw: jest.fn(async () => [{ id: 'locked' }]),
    shipment: {
      findFirst: jest.fn(async (args: { where: Record<string, unknown>; include?: Record<string, unknown> }) => {
        const list = Array.from(shipments.values())
          .filter((s) => {
            if (args.where.orderId && s.orderId !== args.where.orderId) return false;
            if (args.where.id && s.id !== args.where.id) return false;
            const st = args.where.status as { not?: string } | string | undefined;
            if (typeof st === 'string' && s.status !== st) return false;
            if (typeof st === 'object' && st?.not && s.status === st.not) return false;
            return true;
          })
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        return list[0] ? attachEvents(list[0], args.include) : null;
      }),
      findUnique: jest.fn(async (args: { where: { id?: string; trackingCode?: string }; include?: Record<string, unknown> }) => {
        const found = args.where.id
          ? shipments.get(args.where.id)
          : Array.from(shipments.values()).find(
              (s) => s.trackingCode === args.where.trackingCode,
            );
        return found ? attachEvents(found, args.include) : null;
      }),
      findUniqueOrThrow: jest.fn(async (args: { where: { id: string }; include?: Record<string, unknown> }) => {
        const found = shipments.get(args.where.id);
        if (!found) throw new Error('Shipment not found');
        return attachEvents(found, args.include);
      }),
      create: jest.fn(async (args: { data: Record<string, unknown>; include?: Record<string, unknown> }) => {
        const d = args.data;
        // Enforce partial unique index uq_shipments_one_active_per_order
        const activeConflict = Array.from(shipments.values()).find(
          (s) => s.orderId === d.orderId && s.status !== 'CANCELLED',
        );
        if (activeConflict) {
          throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
        }
        const now = new Date();
        const row: StoredShipment = {
          id: d.id as string,
          orderId: d.orderId as string,
          carrier: (d.carrier as string) ?? 'GHN',
          trackingCode: d.trackingCode as string,
          status: (d.status as string) ?? 'READY_TO_PICK',
          weightGrams: d.weightGrams as number,
          codAmount: (d.codAmount as bigint) ?? 0n,
          actualCarrierFee: (d.actualCarrierFee as bigint) ?? 0n,
          requiredNote: (d.requiredNote as string) ?? 'CHOXEMHANGKHONGTHU',
          deliveryAttemptCount: 0,
          carrierIncidentFlag: false,
          pendingWarehouseRestock: false,
          restockedAt: null,
          restockedBy: null,
          expectedDeliveryAt: (d.expectedDeliveryAt as Date | null) ?? null,
          pickedUpAt: null,
          deliveredAt: null,
          lastSyncedAt: (d.lastSyncedAt as Date) ?? now,
          createdBy: (d.createdBy as string | null) ?? null,
          createdAt: now,
          updatedAt: now,
        };
        shipments.set(row.id, row);

        const nestedEvent = (d.trackingEvents as { create?: Record<string, unknown> } | undefined)?.create;
        if (nestedEvent) {
          events.push({
            id: eventSeq++,
            shipmentId: row.id,
            eventDedupKey: nestedEvent.eventDedupKey as string,
            carrierStatus: nestedEvent.carrierStatus as string,
            mappedStatus: nestedEvent.mappedStatus as string,
            description: (nestedEvent.description as string | null) ?? null,
            location: (nestedEvent.location as string | null) ?? null,
            occurredAt: nestedEvent.occurredAt as Date,
            createdAt: now,
          });
        }
        return attachEvents(row, args.include);
      }),
      update: jest.fn(async (args: { where: { id: string }; data: Record<string, unknown>; include?: Record<string, unknown> }) => {
        const row = shipments.get(args.where.id);
        if (!row) throw new Error('Shipment not found');
        const d = args.data;
        if (d.status !== undefined) row.status = d.status as string;
        if (d.lastSyncedAt !== undefined) row.lastSyncedAt = d.lastSyncedAt as Date;
        if (d.pickedUpAt !== undefined) row.pickedUpAt = d.pickedUpAt as Date | null;
        if (d.deliveredAt !== undefined) row.deliveredAt = d.deliveredAt as Date | null;
        if (d.carrierIncidentFlag !== undefined)
          row.carrierIncidentFlag = d.carrierIncidentFlag as boolean;
        if (d.pendingWarehouseRestock !== undefined)
          row.pendingWarehouseRestock = d.pendingWarehouseRestock as boolean;
        if (d.restockedAt !== undefined) row.restockedAt = d.restockedAt as Date | null;
        if (d.restockedBy !== undefined) row.restockedBy = d.restockedBy as string | null;
        const inc = d.deliveryAttemptCount as { increment?: number } | undefined;
        if (inc?.increment) row.deliveryAttemptCount += inc.increment;
        row.updatedAt = new Date();

        const nestedEvent = (d.trackingEvents as { create?: Record<string, unknown> } | undefined)?.create;
        if (nestedEvent) {
          events.push({
            id: eventSeq++,
            shipmentId: row.id,
            eventDedupKey: nestedEvent.eventDedupKey as string,
            carrierStatus: nestedEvent.carrierStatus as string,
            mappedStatus: nestedEvent.mappedStatus as string,
            description: (nestedEvent.description as string | null) ?? null,
            location: (nestedEvent.location as string | null) ?? null,
            occurredAt: nestedEvent.occurredAt as Date,
            createdAt: new Date(),
          });
        }
        return attachEvents(row, args.include);
      }),
      count: jest.fn(async () => shipments.size),
      findMany: jest.fn(async (args: { include?: Record<string, unknown> }) =>
        Array.from(shipments.values()).map((s) => attachEvents(s, args.include)),
      ),
    },
    shipmentTrackingEvent: {
      findUnique: jest.fn(
        async (args: {
          where: { shipmentId_eventDedupKey: { shipmentId: string; eventDedupKey: string } };
        }) => {
          const { shipmentId, eventDedupKey } = args.where.shipmentId_eventDedupKey;
          return (
            events.find(
              (e) => e.shipmentId === shipmentId && e.eventDedupKey === eventDedupKey,
            ) ?? null
          );
        },
      ),
      create: jest.fn(async (args: { data: Record<string, unknown> }) => {
        const d = args.data;
        const dup = events.find(
          (e) => e.shipmentId === d.shipmentId && e.eventDedupKey === d.eventDedupKey,
        );
        if (dup) {
          throw Object.assign(new Error('Duplicate tracking event'), { code: 'P2002' });
        }
        const ev: StoredEvent = {
          id: eventSeq++,
          shipmentId: d.shipmentId as string,
          eventDedupKey: d.eventDedupKey as string,
          carrierStatus: d.carrierStatus as string,
          mappedStatus: d.mappedStatus as string,
          description: (d.description as string | null) ?? null,
          location: (d.location as string | null) ?? null,
          occurredAt: d.occurredAt as Date,
          createdAt: new Date(),
        };
        events.push(ev);
        return ev;
      }),
    },
    shippingWebhookLog: {
      create: jest.fn(async (args: { data: Record<string, unknown> }) => {
        const log: StoredWebhookLog = {
          id: logSeq++,
          carrier: (args.data.carrier as string) ?? 'GHN',
          trackingCode: (args.data.trackingCode as string | null) ?? null,
          signatureValid: Boolean(args.data.signatureValid),
          duplicateIgnored: Boolean(args.data.duplicateIgnored),
          rawPayload: args.data.rawPayload,
          errorMessage: (args.data.errorMessage as string | null) ?? null,
          receivedAt: new Date(),
        };
        webhookLogs.push(log);
        return log;
      }),
    },
  };

  const ordersServiceMock = {
    getOrderForShipment: jest.fn(async (orderId: string) => {
      const ord = orders.get(orderId);
      if (!ord) {
        throw new BusinessException(
          'RESOURCE_NOT_FOUND',
          'Không tìm thấy đơn hàng.',
          HttpStatus.NOT_FOUND,
        );
      }
      return ord;
    }),
    findOrderSummaryForCustomer: jest.fn(async (userId: string, orderCode: string) => {
      const ord = Array.from(orders.values()).find(
        (o) => o.orderCode === orderCode && o.userId === userId,
      );
      if (!ord) {
        throw new BusinessException(
          'RESOURCE_NOT_FOUND',
          'Không tìm thấy đơn hàng.',
          HttpStatus.NOT_FOUND,
        );
      }
      return {
        id: ord.id,
        orderCode: ord.orderCode,
        orderStatus: ord.orderStatus,
        paymentStatus: ord.paymentStatus,
        shipmentStatus: ord.shipmentStatus,
      };
    }),
    syncOrderShipmentInTx: jest.fn(
      async (
        _tx: unknown,
        input: {
          orderId: string;
          shipmentStatus: string;
          nextOrderStatus?: string;
          nextPaymentStatus?: string;
          pickedUpAt?: Date | null;
          deliveredAt?: Date | null;
          cancelledAt?: Date | null;
          cancelReason?: string | null;
        },
      ) => {
        const ord = orders.get(input.orderId);
        if (!ord) return;
        expect(input.nextOrderStatus).not.toBe('SHIPPED');
        ord.shipmentStatus = input.shipmentStatus;
        if (input.nextOrderStatus) ord.orderStatus = input.nextOrderStatus;
        if (input.nextPaymentStatus) ord.paymentStatus = input.nextPaymentStatus;
        if (input.pickedUpAt !== undefined) ord.pickedUpAt = input.pickedUpAt;
        if (input.deliveredAt !== undefined) ord.deliveredAt = input.deliveredAt;
        if (input.cancelledAt !== undefined) ord.cancelledAt = input.cancelledAt;
        if (input.cancelReason !== undefined) ord.cancelReason = input.cancelReason;
      },
    ),
  };

  const inventoryServiceMock = {
    resolveWarehouse: jest.fn(async () => warehouse),
    commitStockOut: jest.fn(async (orderId: string) => {
      if (committedStockOutOrderIds.has(orderId)) return 0;
      committedStockOutOrderIds.add(orderId);
      return 1;
    }),
    restockReturnedOrderInTx: jest.fn(
      async (
        _tx: unknown,
        input: {
          shipmentId: string;
          items: Array<{ variantId: string; restockQty: number }>;
        },
      ) => {
        const total = input.items.reduce((sum, i) => sum + i.restockQty, 0);
        restockCalls.push({ shipmentId: input.shipmentId, totalRestocked: total });
        return total;
      },
    ),
  };

  const paymentsServiceMock = {
    markCodPaidInTx: jest.fn(async (_tx: unknown, orderId: string) => {
      if (codPaidOrderIds.has(orderId)) return false;
      codPaidOrderIds.add(orderId);
      return true;
    }),
    markRefundPendingForReturnedOrderInTx: jest.fn(
      async (_tx: unknown, orderId: string) => {
        if (refundPendingOrderIds.has(orderId)) return false;
        refundPendingOrderIds.add(orderId);
        return true;
      },
    ),
  };

  const productsServiceMock = {
    findVariantsForCart: jest.fn(async (skuIds: string[]) => {
      const map = new Map<string, Record<string, unknown>>();
      for (const id of skuIds) {
        if (id === SKU_1_ID) {
          map.set(id, {
            variantId: SKU_1_ID,
            productId: 'prod-1',
            productName: 'Áo Blazer Linen',
            variantLabel: 'Be / M',
            sku: 'BLZ-SAND-M',
            currentPrice: 850_000,
            weightGrams: 450,
            isPurchasable: true,
          });
        } else if (id === SKU_HEAVY_ID) {
          map.set(id, {
            variantId: SKU_HEAVY_ID,
            productId: 'prod-2',
            productName: 'Áo Khoác Dạ Dày',
            variantLabel: 'Đen / XL',
            sku: 'COAT-HEAVY',
            currentPrice: 900_000,
            weightGrams: 20_000,
            isPurchasable: true,
          });
        }
      }
      return map;
    }),
  };

  const addressesServiceMock = {
    findAddressSnapshotForUser: jest.fn(async (userId: string, addressId: string) => {
      if (userId === CUSTOMER_A && addressId === ADDRESS_A_ID) {
        return baseAddress;
      }
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy địa chỉ giao hàng.',
        HttpStatus.NOT_FOUND,
      );
    }),
  };

  const getCurrentMode = (): 'NEW_2_LEVEL' | 'LEGACY_3_LEVEL' =>
    (process.env.GHN_ADDRESS_MODE ?? '').toUpperCase() === 'LEGACY_3_LEVEL'
      ? 'LEGACY_3_LEVEL'
      : 'NEW_2_LEVEL';

  const locationsServiceMock = {
    getCurrentMode: jest.fn(getCurrentMode),
    validateAddressLocation: jest.fn(
      async (input: { provinceId: number; districtId?: number | null; wardCode: string }) => {
        const mode = getCurrentMode();
        if (mode === 'LEGACY_3_LEVEL' && !input.districtId) {
          throw new BusinessException(
            'ADDRESS_INVALID_LOCATION',
            'Chế độ địa chỉ 3 cấp yêu cầu chọn Quận/Huyện hợp lệ.',
            HttpStatus.BAD_REQUEST,
          );
        }
        return {
          mode,
          province: { id: input.provinceId, name: input.provinceId === 202 ? 'TP.HCM' : 'Hà Nội' },
          district: input.districtId ? { id: input.districtId, name: 'Quận 1' } : null,
          ward: {
            code: input.wardCode,
            name: 'Phường Bến Nghé',
            provinceId: input.provinceId,
            districtId: input.districtId ?? null,
          },
        };
      },
    ),
  };

  const jobQueueMock: JobQueue = {
    enqueue: jest.fn(async (job) => {
      enqueuedJobs.push({ jobType: job.jobType, dedupeKey: job.dedupeKey });
      return {
        id: 'job-1',
        jobType: job.jobType,
        dedupeKey: job.dedupeKey ?? null,
        payload: {},
        status: 'QUEUED' as const,
        priority: job.priority ?? 5,
        attempts: 0,
        maxAttempts: job.maxAttempts ?? 5,
        runAt: job.runAt ?? new Date(),
        lockedAt: null,
        lockedBy: null,
        lastError: null,
        completedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
    }),
    registerHandler: jest.fn(),
    reclaimStaleJobs: jest.fn(async () => 0),
    runOnce: jest.fn(async () => 0),
  };

  const mockGhnAdapter = new MockGhnAdapter();

  return {
    orders,
    shipments,
    events,
    webhookLogs,
    committedStockOutOrderIds,
    codPaidOrderIds,
    refundPendingOrderIds,
    restockCalls,
    enqueuedJobs,
    prismaMock,
    ordersServiceMock,
    inventoryServiceMock,
    paymentsServiceMock,
    productsServiceMock,
    addressesServiceMock,
    locationsServiceMock,
    jobQueueMock,
    mockGhnAdapter,
  };
}

describe('ShippingModule — pure domain helpers & security guards', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('maps GHN statuses accurately and never produces SHIPPED for order_status', () => {
    expect(mapGhnStatusToShipmentStatus('picked')?.mappedStatus).toBe('PICKED_UP');
    expect(mapGhnStatusToShipmentStatus('delivering')?.mappedStatus).toBe('OUT_FOR_DELIVERY');
    expect(mapGhnStatusToShipmentStatus('delivered')?.mappedStatus).toBe('DELIVERED');
    expect(mapGhnStatusToShipmentStatus('waiting_to_return')?.mappedStatus).toBe('RETURNING');
    expect(mapGhnStatusToShipmentStatus('returned')?.mappedStatus).toBe('RETURNED');
    expect(mapGhnStatusToShipmentStatus('lost')).toEqual(
      expect.objectContaining({ mappedStatus: 'DELIVERY_FAILED', carrierIncident: true }),
    );
    expect(mapGhnStatusToShipmentStatus('unknown_xyz')).toBeNull();
  });

  it('enforces monotonic shipment status progression (BR-08-07)', () => {
    expect(shouldAdvanceShipmentStatus('READY_TO_PICK', 'PICKED_UP')).toBe(true);
    expect(shouldAdvanceShipmentStatus('DELIVERED', 'OUT_FOR_DELIVERY')).toBe(false);
    expect(shouldAdvanceShipmentStatus('RETURNED', 'RETURNING')).toBe(false);
    expect(shouldAdvanceShipmentStatus('OUT_FOR_DELIVERY', 'DELIVERY_FAILED')).toBe(true);
    expect(shouldAdvanceShipmentStatus('DELIVERY_FAILED', 'OUT_FOR_DELIVERY')).toBe(true);
    expect(shouldAdvanceShipmentStatus('DELIVERY_FAILED', 'RETURNING')).toBe(true);
  });

  it('blocks mock provider, localhost GHN_ENDPOINT, and missing GHN_TOKEN in production', () => {
    process.env.APP_ENV = 'production';
    process.env.SHIPPING_PROVIDER = 'mock';
    expect(() => assertShippingSecurityConfig()).toThrow(/SHIPPING_PROVIDER=mock/);

    process.env.SHIPPING_PROVIDER = 'ghn';
    process.env.GHN_ENDPOINT = 'http://localhost:8080/ghn';
    process.env.GHN_TOKEN = 'real-token';
    process.env.GHN_SHOP_ID = '123456';
    expect(() => assertShippingSecurityConfig()).toThrow(/localhost/);

    process.env.GHN_ENDPOINT = 'https://online-gateway.ghn.vn/shiip/public-api';
    delete process.env.GHN_TOKEN;
    expect(() => assertShippingSecurityConfig()).toThrow(/GHN_TOKEN/);

    process.env.GHN_TOKEN = 'real-token';
    process.env.ENABLE_WEBHOOK_SIMULATION = 'true';
    expect(() => assertShippingSecurityConfig()).toThrow(/ENABLE_WEBHOOK_SIMULATION/);
  });
});

describe('ShippingModule — HTTP & Supertest integration', () => {
  let app: NestExpressApplication;
  let harness: ReturnType<typeof createHarness>;
  let activeUser = makeAuthUser(CUSTOMER_A, ROLE_CODES.CUSTOMER);
  const originalEnv = { ...process.env };

  beforeEach(async () => {
    process.env = { ...originalEnv, NODE_ENV: 'test' };
    delete process.env.GHN_ADDRESS_MODE;
    harness = createHarness();
    activeUser = makeAuthUser(CUSTOMER_A, ROLE_CODES.CUSTOMER);

    const moduleRef = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 1000 }])],
      controllers: [
        ShippingController,
        ShippingWebhooksController,
        AdminShipmentsController,
      ],
      providers: [
        ShippingService,
        { provide: PrismaService, useValue: harness.prismaMock },
        { provide: OrdersService, useValue: harness.ordersServiceMock },
        { provide: InventoryService, useValue: harness.inventoryServiceMock },
        { provide: PaymentsService, useValue: harness.paymentsServiceMock },
        { provide: ProductsService, useValue: harness.productsServiceMock },
        { provide: AddressesService, useValue: harness.addressesServiceMock },
        { provide: ShippingLocationsService, useValue: harness.locationsServiceMock },
        { provide: SHIPPING_CARRIER_ADAPTER, useValue: harness.mockGhnAdapter },
        { provide: JOB_QUEUE, useValue: harness.jobQueueMock },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (ctx: { switchToHttp: () => { getRequest: () => { user?: unknown } } }) => {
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

  afterEach(async () => {
    if (app) {
      await app.close();
    }
    process.env = { ...originalEnv };
  });

  it('calculates dynamic shipping fee for 2-level & 3-level addresses, enforces 30kg cap, and falls back safely on GHN failure', async () => {
    // 2-level via owned address_id (intra-province 202 -> 202)
    const res2Level = await request(app.getHttpServer())
      .post('/api/v1/shipping/fee')
      .send({
        address_id: ADDRESS_A_ID,
        items: [{ sku_id: SKU_1_ID, quantity: 2 }],
      })
      .expect(200);

    expect(res2Level.body.data.carrier).toBe('GHN');
    expect(res2Level.body.data.total_weight_gram).toBe(900);
    expect(res2Level.body.data.fee_source).toBe('GHN_MOCK');
    expect(res2Level.body.data.shipping_fee).toBe(25_500);

    // 3-level legacy mode requires district_id
    process.env.GHN_ADDRESS_MODE = 'LEGACY_3_LEVEL';
    await request(app.getHttpServer())
      .post('/api/v1/shipping/fee')
      .send({
        province_id: 201,
        ward_code: '1A0101',
        items: [{ sku_id: SKU_1_ID, quantity: 1 }],
      })
      .expect(400);

    const res3Level = await request(app.getHttpServer())
      .post('/api/v1/shipping/fee')
      .send({
        province_id: 201,
        district_id: 1488,
        ward_code: '1A0101',
        items: [{ sku_id: SKU_1_ID, quantity: 1 }],
      })
      .expect(200);
    expect(res3Level.body.data.address_mode).toBe('LEGACY_3_LEVEL');
    expect(res3Level.body.data.shipping_fee).toBe(32_000);

    // Exceeding 30kg returns 400 SHIPPING_WEIGHT_EXCEEDED
    const resHeavy = await request(app.getHttpServer())
      .post('/api/v1/shipping/fee')
      .send({
        address_id: ADDRESS_A_ID,
        items: [{ sku_id: SKU_HEAVY_ID, quantity: 2 }],
      })
      .expect(400);
    expect(resHeavy.body.error.code).toBe('SHIPPING_WEIGHT_EXCEEDED');

    // GHN timeout/outage -> falls back to configurable intra-province 25,000đ without breaking checkout
    harness.mockGhnAdapter.setForceFeeFailure(new Error('GHN timeout'));
    const resFallback = await request(app.getHttpServer())
      .post('/api/v1/shipping/fee')
      .send({
        address_id: ADDRESS_A_ID,
        items: [{ sku_id: SKU_1_ID, quantity: 1 }],
      })
      .expect(200);
    expect(resFallback.body.data.fee_source).toBe('FALLBACK');
    expect(resFallback.body.data.shipping_fee).toBe(25_000);
    harness.mockGhnAdapter.setForceFeeFailure(null);

    // Anti-IDOR: Customer B cannot quote using Customer A's address_id
    activeUser = makeAuthUser(CUSTOMER_B, ROLE_CODES.CUSTOMER);
    await request(app.getHttpServer())
      .post('/api/v1/shipping/fee')
      .send({
        address_id: ADDRESS_A_ID,
        items: [{ sku_id: SKU_1_ID, quantity: 1 }],
      })
      .expect(404);
  });

  it('enforces RBAC, validates ZaloPay PAID precondition, prevents duplicate active shipments, and supports label/cancel', async () => {
    // Customer blocked from admin endpoint
    await request(app.getHttpServer())
      .post('/api/v1/admin/shipments')
      .send({ order_id: ORDER_COD_ID })
      .expect(403);

    activeUser = makeAuthUser(STAFF_USER, ROLE_CODES.ORDER_STAFF);

    // Non-whitelisted field rejected
    await request(app.getHttpServer())
      .post('/api/v1/admin/shipments')
      .send({ order_id: ORDER_COD_ID, hack_fee: 0 })
      .expect(400);

    // Unpaid ZaloPay order rejected
    await request(app.getHttpServer())
      .post('/api/v1/admin/shipments')
      .send({ order_id: ORDER_ZALOPAY_UNPAID_ID })
      .expect(409);

    // Valid COD CONFIRMED order succeeds
    const created = await request(app.getHttpServer())
      .post('/api/v1/admin/shipments')
      .send({ order_id: ORDER_COD_ID })
      .expect(201);

    const shipmentId = created.body.data.id as string;
    expect(created.body.data.status).toBe('READY_TO_PICK');
    expect(created.body.data.cod_amount).toBe(875_000);
    expect(harness.orders.get(ORDER_COD_ID)?.orderStatus).toBe('PACKING');

    // Duplicate active shipment rejected with 409 SHIPMENT_ALREADY_EXISTS
    const dup = await request(app.getHttpServer())
      .post('/api/v1/admin/shipments')
      .send({ order_id: ORDER_COD_ID })
      .expect(409);
    expect(dup.body.error.code).toBe('SHIPMENT_ALREADY_EXISTS');

    // Print label
    const labelRes = await request(app.getHttpServer())
      .get(`/api/v1/admin/shipments/${shipmentId}/label?format=80x80`)
      .expect(200);
    expect(labelRes.body.data.label_url).toContain('print80x80');

    // Cancel before pickup succeeds
    const cancelRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/shipments/${shipmentId}/cancel`)
      .send({ reason: 'Khách đổi địa chỉ trước khi lấy hàng' })
      .expect(200);
    expect(cancelRes.body.data.status).toBe('CANCELLED');
  });

  it('processes GHN webhooks idempotently: rejects bad token, commits stock on PICKED_UP, marks COD PAID on DELIVERED, and blocks status regression', async () => {
    activeUser = makeAuthUser(STAFF_USER, ROLE_CODES.ORDER_STAFF);
    const created = await request(app.getHttpServer())
      .post('/api/v1/admin/shipments')
      .send({ order_id: ORDER_COD_ID })
      .expect(201);

    const shipmentId = created.body.data.id as string;
    const trackingCode = created.body.data.tracking_code as string;
    const validToken = harness.mockGhnAdapter.getExpectedWebhookToken();

    // Invalid token -> 401 PAYMENT_SIGNATURE_INVALID
    await request(app.getHttpServer())
      .post('/api/v1/webhooks/ghn')
      .set('x-ghn-webhook-token', 'wrong-token')
      .send({
        OrderCode: trackingCode,
        Status: 'picked',
        Time: '2026-12-26T10:00:00.000Z',
      })
      .expect(401);
    expect(harness.webhookLogs[0].signatureValid).toBe(false);

    // Valid PICKED_UP webhook -> atomic commitStockOut + order_status remains PACKING (never SHIPPED)
    const pickedRes = await request(app.getHttpServer())
      .post('/api/v1/webhooks/ghn')
      .set('x-ghn-webhook-token', validToken)
      .send({
        OrderCode: trackingCode,
        Status: 'picked',
        Time: '2026-12-26T10:00:00.000Z',
        Warehouse: 'Bưu cục Quận 1',
      })
      .expect(200);
    expect(pickedRes.body.data.status).toBe('PICKED_UP');
    expect(harness.committedStockOutOrderIds.has(ORDER_COD_ID)).toBe(true);
    expect(harness.orders.get(ORDER_COD_ID)?.orderStatus).toBe('PACKING');

    // Duplicate PICKED_UP webhook -> idempotent, ignored
    const dupPicked = await request(app.getHttpServer())
      .post('/api/v1/webhooks/ghn')
      .set('x-ghn-webhook-token', validToken)
      .send({
        OrderCode: trackingCode,
        Status: 'picked',
        Time: '2026-12-26T10:00:00.000Z',
      })
      .expect(200);
    expect(dupPicked.body.data.duplicate).toBe(true);

    // Cancel after PICKED_UP is blocked (409 SHIPMENT_ALREADY_PICKED_UP)
    await request(app.getHttpServer())
      .post(`/api/v1/admin/shipments/${shipmentId}/cancel`)
      .send({ reason: 'Try late cancel' })
      .expect(409);

    // DELIVERED webhook -> order_status = DELIVERED + COD payment_status = PAID
    const deliveredRes = await request(app.getHttpServer())
      .post('/api/v1/webhooks/ghn')
      .set('x-ghn-webhook-token', validToken)
      .send({
        OrderCode: trackingCode,
        Status: 'delivered',
        Time: '2026-12-26T14:00:00.000Z',
      })
      .expect(200);
    expect(deliveredRes.body.data.status).toBe('DELIVERED');
    expect(harness.orders.get(ORDER_COD_ID)?.orderStatus).toBe('DELIVERED');
    expect(harness.orders.get(ORDER_COD_ID)?.paymentStatus).toBe('PAID');
    expect(harness.codPaidOrderIds.has(ORDER_COD_ID)).toBe(true);

    // Out-of-order delayed webhook (delivering after delivered) does not regress status
    const lateRes = await request(app.getHttpServer())
      .post('/api/v1/webhooks/ghn')
      .set('x-ghn-webhook-token', validToken)
      .send({
        OrderCode: trackingCode,
        Status: 'delivering',
        Time: '2026-12-26T12:00:00.000Z',
      })
      .expect(200);
    expect(lateRes.body.data.status).toBe('DELIVERED');
    expect(lateRes.body.data.outcome).toBe('OUT_OF_ORDER_LOGGED');

    // Customer A can read tracking timeline; Customer B gets 404 (anti-IDOR)
    activeUser = makeAuthUser(CUSTOMER_A, ROLE_CODES.CUSTOMER);
    const trackA = await request(app.getHttpServer())
      .get('/api/v1/orders/ORD-20261226-COD001/tracking')
      .expect(200);
    expect(trackA.body.data.shipment.tracking_code).toBe(trackingCode);
    expect(trackA.body.data.events.length).toBeGreaterThanOrEqual(3);

    activeUser = makeAuthUser(CUSTOMER_B, ROLE_CODES.CUSTOMER);
    await request(app.getHttpServer())
      .get('/api/v1/orders/ORD-20261226-COD001/tracking')
      .expect(404);
  });

  it('supports manual reconcile/sync-ghn and delivery-failed -> returning -> returned -> warehouse restock flow', async () => {
    activeUser = makeAuthUser(STAFF_USER, ROLE_CODES.ORDER_STAFF);
    const created = await request(app.getHttpServer())
      .post('/api/v1/admin/shipments')
      .send({ order_id: ORDER_RETURN_ID })
      .expect(201);

    const shipmentId = created.body.data.id as string;
    const trackingCode = created.body.data.tracking_code as string;
    const validToken = harness.mockGhnAdapter.getExpectedWebhookToken();

    // Advance via manual sync-ghn (ADR-0003)
    harness.mockGhnAdapter.setMockCarrierStatus(trackingCode, 'picked', {
      occurredAt: new Date('2026-12-26T09:00:00.000Z'),
    });
    const syncRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/shipments/${shipmentId}/sync-ghn`)
      .send({ note: 'Đối soát thủ công sau cold start' })
      .expect(200);
    expect(syncRes.body.data.shipment.status).toBe('PICKED_UP');
    expect(harness.committedStockOutOrderIds.has(ORDER_RETURN_ID)).toBe(true);

    // Delivery failed -> returning -> returned
    await request(app.getHttpServer())
      .post('/api/v1/webhooks/ghn')
      .set('x-ghn-webhook-token', validToken)
      .send({
        OrderCode: trackingCode,
        Status: 'delivery_fail',
        Reason: 'Khách không nghe máy',
        Time: '2026-12-26T11:00:00.000Z',
      })
      .expect(200);

    await request(app.getHttpServer())
      .post('/api/v1/webhooks/ghn')
      .set('x-ghn-webhook-token', validToken)
      .send({
        OrderCode: trackingCode,
        Status: 'returning',
        Time: '2026-12-26T13:00:00.000Z',
      })
      .expect(200);

    await request(app.getHttpServer())
      .post('/api/v1/webhooks/ghn')
      .set('x-ghn-webhook-token', validToken)
      .send({
        OrderCode: trackingCode,
        Status: 'returned',
        Time: '2026-12-26T16:00:00.000Z',
      })
      .expect(200);

    expect(harness.orders.get(ORDER_RETURN_ID)?.orderStatus).toBe('CANCELLED');
    expect(harness.orders.get(ORDER_RETURN_ID)?.paymentStatus).toBe('REFUND_PENDING');
    expect(harness.refundPendingOrderIds.has(ORDER_RETURN_ID)).toBe(true);

    // Warehouse manager inspects and restocks (1 good, 1 damaged = 2 ordered)
    activeUser = makeAuthUser(WAREHOUSE_USER, ROLE_CODES.WAREHOUSE_MANAGER);

    // Mismatched sum rejected
    await request(app.getHttpServer())
      .post(`/api/v1/admin/shipments/${shipmentId}/restock-returned`)
      .send({
        items: [{ sku_id: SKU_1_ID, restock_qty: 1, damaged_qty: 0 }],
      })
      .expect(400);

    const restockRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/shipments/${shipmentId}/restock-returned`)
      .send({
        items: [{ sku_id: SKU_1_ID, restock_qty: 1, damaged_qty: 1 }],
        note: '1 áo nguyên vẹn nhập lại kho, 1 áo bẩn bao bì',
      })
      .expect(200);
    expect(restockRes.body.data.total_restocked_qty).toBe(1);
    expect(restockRes.body.data.total_damaged_qty).toBe(1);
    expect(restockRes.body.data.shipment.pending_warehouse_restock).toBe(false);
    expect(harness.restockCalls).toEqual([{ shipmentId, totalRestocked: 1 }]);
  });

  it('reconciles order shipment via /admin/orders/:id/reconcile-shipment and delivers directly with idempotent commitStockOut', async () => {
    activeUser = makeAuthUser(STAFF_USER, ROLE_CODES.ORDER_STAFF);
    const created = await request(app.getHttpServer())
      .post('/api/v1/admin/shipments')
      .send({ order_id: ORDER_ZALOPAY_PAID_ID })
      .expect(201);

    const trackingCode = created.body.data.tracking_code as string;
    harness.mockGhnAdapter.setMockCarrierStatus(trackingCode, 'delivered', {
      occurredAt: new Date('2026-12-26T17:00:00.000Z'),
    });

    const reconcileRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${ORDER_ZALOPAY_PAID_ID}/reconcile-shipment`)
      .send({ note: 'Reconcile missed picked+delivered webhooks' })
      .expect(200);

    expect(reconcileRes.body.data.shipment.status).toBe('DELIVERED');
    expect(harness.orders.get(ORDER_ZALOPAY_PAID_ID)?.orderStatus).toBe('DELIVERED');
    expect(harness.committedStockOutOrderIds.has(ORDER_ZALOPAY_PAID_ID)).toBe(true);
  });

  it('commits stock out idempotently when RETURNED arrives after missed PICKED_UP so restock does not inflate on_hand_qty or leak reserved_qty', async () => {
    const stockLedger = { onHandQty: 10, reservedQty: 2 };
    harness.inventoryServiceMock.commitStockOut.mockImplementation(
      async (orderId: string) => {
        if (harness.committedStockOutOrderIds.has(orderId)) return 0;
        harness.committedStockOutOrderIds.add(orderId);
        stockLedger.onHandQty -= 2;
        stockLedger.reservedQty -= 2;
        return 1;
      },
    );
    harness.inventoryServiceMock.restockReturnedOrderInTx.mockImplementation(
      async (
        _tx: unknown,
        input: {
          shipmentId: string;
          items: Array<{ variantId: string; restockQty: number }>;
        },
      ) => {
        const total = input.items.reduce((sum, i) => sum + i.restockQty, 0);
        stockLedger.onHandQty += total;
        harness.restockCalls.push({ shipmentId: input.shipmentId, totalRestocked: total });
        return total;
      },
    );

    activeUser = makeAuthUser(STAFF_USER, ROLE_CODES.ORDER_STAFF);
    const created = await request(app.getHttpServer())
      .post('/api/v1/admin/shipments')
      .send({ order_id: ORDER_RETURN_ID })
      .expect(201);

    const shipmentId = created.body.data.id as string;
    const trackingCode = created.body.data.tracking_code as string;
    const validToken = harness.mockGhnAdapter.getExpectedWebhookToken();

    // PICKED_UP webhook was missed; RETURNED arrives directly from READY_TO_PICK
    const returnedRes = await request(app.getHttpServer())
      .post('/api/v1/webhooks/ghn')
      .set('x-ghn-webhook-token', validToken)
      .send({
        OrderCode: trackingCode,
        Status: 'returned',
        Time: '2026-12-26T16:30:00.000Z',
      })
      .expect(200);

    expect(returnedRes.body.data.status).toBe('RETURNED');
    expect(harness.committedStockOutOrderIds.has(ORDER_RETURN_ID)).toBe(true);
    expect(stockLedger).toEqual({ onHandQty: 8, reservedQty: 0 });

    // Warehouse inspects and restocks all 2 units: on_hand returns to 10 (not inflated to 12), reserved stays 0
    activeUser = makeAuthUser(WAREHOUSE_USER, ROLE_CODES.WAREHOUSE_MANAGER);
    const restockRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/shipments/${shipmentId}/restock-returned`)
      .send({
        items: [{ sku_id: SKU_1_ID, restock_qty: 2, damaged_qty: 0 }],
        note: 'Hoàn nguyên vẹn 2 sản phẩm sau khi miss webhook picked',
      })
      .expect(200);

    expect(restockRes.body.data.total_restocked_qty).toBe(2);
    expect(stockLedger).toEqual({ onHandQty: 10, reservedQty: 0 });
  });

  it('rejects malformed UUID :id params with 400 on all 5 admin shipment/order routes', async () => {
    activeUser = makeAuthUser(STAFF_USER, ROLE_CODES.ORDER_STAFF);

    await request(app.getHttpServer())
      .post('/api/v1/admin/shipments/not-a-uuid/cancel')
      .send({ reason: 'Invalid UUID test' })
      .expect(400);

    await request(app.getHttpServer())
      .get('/api/v1/admin/shipments/not-a-uuid/label')
      .expect(400);

    await request(app.getHttpServer())
      .post('/api/v1/admin/shipments/not-a-uuid/sync-ghn')
      .send({ note: 'Invalid UUID test' })
      .expect(400);

    await request(app.getHttpServer())
      .post('/api/v1/admin/orders/not-a-uuid/reconcile-shipment')
      .send({ note: 'Invalid UUID test' })
      .expect(400);

    activeUser = makeAuthUser(WAREHOUSE_USER, ROLE_CODES.WAREHOUSE_MANAGER);
    await request(app.getHttpServer())
      .post('/api/v1/admin/shipments/not-a-uuid/restock-returned')
      .send({
        items: [{ sku_id: SKU_1_ID, restock_qty: 1, damaged_qty: 0 }],
      })
      .expect(400);
  });
});
