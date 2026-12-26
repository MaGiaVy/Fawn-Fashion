import { ValidationPipe, VersioningType } from '@nestjs/common';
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
import { InventoryService } from '../src/inventory/inventory.service';
import { JOB_QUEUE, type JobQueue } from '../src/job-queue/job-queue.interface';
import { OrdersService } from '../src/orders/orders.service';
import { CodPaymentAdapter } from '../src/payments/adapters/cod-payment.adapter';
import { MockZaloPayAdapter } from '../src/payments/adapters/mock-zalopay.adapter';
import { AdminPaymentsController } from '../src/payments/admin-payments.controller';
import {
  COD_GATEWAY_ADAPTER,
  ZALOPAY_GATEWAY_ADAPTER,
} from '../src/payments/payment-gateway-adapter.interface';
import { PaymentWebhooksController } from '../src/payments/payment-webhooks.controller';
import { PaymentsController } from '../src/payments/payments.controller';
import { PaymentsService } from '../src/payments/payments.service';
import {
  assertPaymentSecurityConfig,
  computeHmacSha256Hex,
  generateAppTransId,
  redactSensitivePayload,
  timingSafeHexEqual,
} from '../src/payments/payments.types';
import { PrismaService } from '../src/prisma/prisma.service';

const CUSTOMER_A = '01950000-0000-7000-8000-0000000000a1';
const CUSTOMER_B = '01950000-0000-7000-8000-0000000000b2';
const ADMIN_USER = '01950000-0000-7000-8000-0000000000ad';
const ORDER_1_ID = '01950000-0000-7000-8000-000000001001';
const ORDER_2_ID = '01950000-0000-7000-8000-000000001002';
const ORDER_3_ID = '01950000-0000-7000-8000-000000001003';
const ORDER_4_ID = '01950000-0000-7000-8000-000000001004';
const WAREHOUSE_ID = '01950000-0000-7000-8000-0000000000f1';
const IDEM_1 = '550e8400-e29b-41d4-a716-446655440101';
const IDEM_2 = '550e8400-e29b-41d4-a716-446655440102';
const IDEM_3 = '550e8400-e29b-41d4-a716-446655440103';
const IDEM_4 = '550e8400-e29b-41d4-a716-446655440104';
const IDEM_5 = '550e8400-e29b-41d4-a716-446655440105';
const IDEM_6 = '550e8400-e29b-41d4-a716-446655440106';
const IDEM_7 = '550e8400-e29b-41d4-a716-446655440107';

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
  returnStatus: string;
  paymentMethod: string;
  grandTotal: bigint;
  paymentExpiresAt: Date | null;
  confirmedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface StoredPayment {
  id: string;
  orderId: string;
  method: string;
  status: string;
  amount: bigint;
  totalRefundedAmount: bigint;
  currency: string;
  codCollected: boolean;
  latePaymentFlag: boolean;
  overpaymentFlag: boolean;
  reconciliationStatus: string;
  reconciliationNote: string | null;
  reconciledBy: string | null;
  reconciledAt: Date | null;
  expiresAt: Date | null;
  paidAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface StoredTx {
  id: string;
  paymentId: string;
  attemptNo: number;
  gateway: string;
  appTransId: string;
  gatewayTransactionId: string | null;
  idempotencyKey: string;
  amount: bigint;
  status: string;
  zpTransToken: string | null;
  paymentUrl: string | null;
  source: string | null;
  gatewayResponse: unknown;
  queryRetryCount: number;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface StoredRefund {
  id: string;
  paymentId: string;
  returnRequestId: string | null;
  idempotencyKey: string;
  channel: string;
  amount: bigint;
  status: string;
  reason: string;
  gatewayRefundId: string | null;
  bankTransferRef: string | null;
  refundProofUrl: string | null;
  processedBy: string | null;
  refundedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface StoredWebhookLog {
  id: bigint;
  gateway: string;
  appTransId: string | null;
  gatewayTransactionId: string | null;
  signatureValid: boolean;
  duplicateIgnored: boolean;
  httpStatusReturned: number | null;
  rawPayload: unknown;
  headers: unknown;
  errorMessage: string | null;
  receivedAt: Date;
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

function createPaymentsHarness() {
  const orders = new Map<string, StoredOrder>();
  const payments = new Map<string, StoredPayment>();
  const transactions = new Map<string, StoredTx>();
  const refunds = new Map<string, StoredRefund>();
  const webhookLogs: StoredWebhookLog[] = [];
  const historyLogs: Array<Record<string, unknown>> = [];
  const idempotencyKeys = new Map<string, StoredIdempotency>();
  let webhookSeq = 1n;

  const seedOrder = (o: Partial<StoredOrder> & { id: string; orderCode: string; userId: string }) => {
    const now = new Date();
    const record: StoredOrder = {
      warehouseId: WAREHOUSE_ID,
      orderStatus: 'PENDING_PAYMENT',
      paymentStatus: 'PENDING',
      shipmentStatus: 'NOT_CREATED',
      returnStatus: 'NONE',
      paymentMethod: 'ZALOPAY',
      grandTotal: 600_000n,
      paymentExpiresAt: new Date(Date.now() + 15 * 60 * 1000),
      confirmedAt: null,
      createdAt: now,
      updatedAt: now,
      ...o,
    };
    orders.set(record.id, record);
    return record;
  };

  const buildPaymentRelations = (p: StoredPayment, include?: Record<string, unknown>) => {
    const out: Record<string, unknown> = { ...p };
    if (include?.order) {
      out.order = orders.get(p.orderId);
    }
    if (include?.transactions) {
      out.transactions = Array.from(transactions.values())
        .filter((t) => t.paymentId === p.id)
        .sort((a, b) => b.attemptNo - a.attemptNo);
    }
    if (include?.refunds) {
      out.refunds = Array.from(refunds.values()).filter((r) => r.paymentId === p.id);
    }
    return out;
  };

  const db: Record<string, unknown> = {
    $queryRaw: jest.fn(async () => [{ id: 'locked' }]),
    $transaction: jest.fn(async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => fn(db)),
    order: {
      findFirst: jest.fn(async ({ where }: { where: { orderCode?: string; userId?: string } }) => {
        for (const o of orders.values()) {
          if (where.orderCode && o.orderCode !== where.orderCode) continue;
          if (where.userId && o.userId !== where.userId) continue;
          return o;
        }
        return null;
      }),
      findUniqueOrThrow: jest.fn(async ({ where }: { where: { id: string } }) => {
        const found = orders.get(where.id);
        if (!found) throw new Error('Order not found');
        return found;
      }),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const existing = orders.get(where.id)!;
        const next = { ...existing, ...data, updatedAt: new Date() };
        orders.set(where.id, next);
        return next;
      }),
    },
    payment: {
      findUnique: jest.fn(
        async ({ where, include }: { where: { id?: string; orderId?: string }; include?: Record<string, unknown> }) => {
          let found: StoredPayment | undefined;
          if (where.id) found = payments.get(where.id);
          else if (where.orderId) {
            found = Array.from(payments.values()).find((p) => p.orderId === where.orderId);
          }
          if (!found) return null;
          return include ? buildPaymentRelations(found, include) : found;
        },
      ),
      findUniqueOrThrow: jest.fn(
        async ({ where, include }: { where: { id: string }; include?: Record<string, unknown> }) => {
          const found = payments.get(where.id);
          if (!found) throw new Error('Payment not found');
          return include ? buildPaymentRelations(found, include) : found;
        },
      ),
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const now = new Date();
        const record: StoredPayment = {
          id: data.id as string,
          orderId: data.orderId as string,
          method: data.method as string,
          status: data.status as string,
          amount: data.amount as bigint,
          totalRefundedAmount: (data.totalRefundedAmount as bigint) ?? 0n,
          currency: (data.currency as string) ?? 'VND',
          codCollected: Boolean(data.codCollected ?? false),
          latePaymentFlag: Boolean(data.latePaymentFlag ?? false),
          overpaymentFlag: Boolean(data.overpaymentFlag ?? false),
          reconciliationStatus: (data.reconciliationStatus as string) ?? 'UNRECONCILED',
          reconciliationNote: (data.reconciliationNote as string | null) ?? null,
          reconciledBy: (data.reconciledBy as string | null) ?? null,
          reconciledAt: (data.reconciledAt as Date | null) ?? null,
          expiresAt: (data.expiresAt as Date | null) ?? null,
          paidAt: (data.paidAt as Date | null) ?? null,
          createdAt: now,
          updatedAt: now,
        };
        payments.set(record.id, record);
        return record;
      }),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const existing = payments.get(where.id)!;
        const next = { ...existing, ...data, updatedAt: new Date() };
        payments.set(where.id, next);
        return next;
      }),
      updateMany: jest.fn(async ({ where, data }: { where: { id?: { in: string[] } }; data: Record<string, unknown> }) => {
        let count = 0;
        for (const p of payments.values()) {
          if (where.id?.in && !where.id.in.includes(p.id)) continue;
          payments.set(p.id, { ...p, ...data, updatedAt: new Date() });
          count += 1;
        }
        return { count };
      }),
      count: jest.fn(async () => payments.size),
      findMany: jest.fn(async ({ include }: { include?: Record<string, unknown> } = {}) =>
        Array.from(payments.values()).map((p) =>
          include ? buildPaymentRelations(p, include) : p,
        ),
      ),
    },
    paymentTransaction: {
      findMany: jest.fn(async ({ where }: { where: { paymentId: string } }) =>
        Array.from(transactions.values())
          .filter((t) => t.paymentId === where.paymentId)
          .sort((a, b) => b.attemptNo - a.attemptNo),
      ),
      findUnique: jest.fn(async ({ where }: { where: { appTransId?: string; id?: string } }) => {
        if (where.id) return transactions.get(where.id) ?? null;
        return (
          Array.from(transactions.values()).find((t) => t.appTransId === where.appTransId) ??
          null
        );
      }),
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const now = new Date();
        const record: StoredTx = {
          id: data.id as string,
          paymentId: data.paymentId as string,
          attemptNo: data.attemptNo as number,
          gateway: data.gateway as string,
          appTransId: data.appTransId as string,
          gatewayTransactionId: (data.gatewayTransactionId as string | null) ?? null,
          idempotencyKey: data.idempotencyKey as string,
          amount: data.amount as bigint,
          status: (data.status as string) ?? 'PENDING',
          zpTransToken: (data.zpTransToken as string | null) ?? null,
          paymentUrl: (data.paymentUrl as string | null) ?? null,
          source: (data.source as string | null) ?? null,
          gatewayResponse: data.gatewayResponse ?? null,
          queryRetryCount: 0,
          completedAt: (data.completedAt as Date | null) ?? null,
          createdAt: now,
          updatedAt: now,
        };
        transactions.set(record.id, record);
        return record;
      }),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const existing = transactions.get(where.id)!;
        const next: StoredTx = { ...existing, updatedAt: new Date() };
        for (const [k, v] of Object.entries(data)) {
          if (k === 'queryRetryCount' && typeof v === 'object' && v !== null && 'increment' in v) {
            next.queryRetryCount += (v as { increment: number }).increment;
          } else {
            (next as unknown as Record<string, unknown>)[k] = v;
          }
        }
        transactions.set(where.id, next);
        return next;
      }),
    },
    refund: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const now = new Date();
        const record: StoredRefund = {
          id: data.id as string,
          paymentId: data.paymentId as string,
          returnRequestId: (data.returnRequestId as string | null) ?? null,
          idempotencyKey: data.idempotencyKey as string,
          channel: data.channel as string,
          amount: data.amount as bigint,
          status: data.status as string,
          reason: data.reason as string,
          gatewayRefundId: (data.gatewayRefundId as string | null) ?? null,
          bankTransferRef: (data.bankTransferRef as string | null) ?? null,
          refundProofUrl: (data.refundProofUrl as string | null) ?? null,
          processedBy: (data.processedBy as string | null) ?? null,
          refundedAt: (data.refundedAt as Date | null) ?? null,
          createdAt: now,
          updatedAt: now,
        };
        refunds.set(record.id, record);
        return record;
      }),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const existing = refunds.get(where.id)!;
        const next: StoredRefund = { ...existing, ...data, updatedAt: new Date() };
        refunds.set(where.id, next);
        return next;
      }),
    },
    paymentWebhookLog: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row: StoredWebhookLog = {
          id: webhookSeq++,
          gateway: data.gateway as string,
          appTransId: (data.appTransId as string | null) ?? null,
          gatewayTransactionId: (data.gatewayTransactionId as string | null) ?? null,
          signatureValid: Boolean(data.signatureValid ?? false),
          duplicateIgnored: Boolean(data.duplicateIgnored ?? false),
          httpStatusReturned: (data.httpStatusReturned as number | null) ?? null,
          rawPayload: data.rawPayload,
          headers: data.headers ?? null,
          errorMessage: (data.errorMessage as string | null) ?? null,
          receivedAt: new Date(),
        };
        webhookLogs.push(row);
        return row;
      }),
      update: jest.fn(async ({ where, data }: { where: { id: bigint }; data: Record<string, unknown> }) => {
        const found = webhookLogs.find((w) => w.id === where.id);
        if (found) Object.assign(found, data);
        return found;
      }),
    },
    orderStatusHistory: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        historyLogs.push(data);
        return data;
      }),
      createMany: jest.fn(async ({ data }: { data: Array<Record<string, unknown>> }) => {
        historyLogs.push(...data);
        return { count: data.length };
      }),
    },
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
          const { userId, endpoint, idempotencyKey } = where.userId_endpoint_idempotencyKey;
          return idempotencyKeys.get(`${userId}:${endpoint}:${idempotencyKey}`) ?? null;
        },
      ),
      create: jest.fn(async ({ data }: { data: StoredIdempotency }) => {
        const key = `${data.userId}:${data.endpoint}:${data.idempotencyKey}`;
        idempotencyKeys.set(key, { ...data });
        return data;
      }),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: Partial<StoredIdempotency> }) => {
        for (const [k, v] of idempotencyKeys.entries()) {
          if (v.id === where.id) {
            const next = { ...v, ...data };
            idempotencyKeys.set(k, next);
            return next;
          }
        }
        return null;
      }),
    },
  };

  return {
    db,
    orders,
    payments,
    transactions,
    refunds,
    webhookLogs,
    historyLogs,
    seedOrder,
  };
}

describe('PaymentsModule — Unit & Security Guards (Issue #9)', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('refuses to boot if ENABLE_WEBHOOK_SIMULATION=true in production', () => {
    process.env.APP_ENV = 'production';
    process.env.ENABLE_WEBHOOK_SIMULATION = 'true';
    expect(() => assertPaymentSecurityConfig()).toThrow(/ENABLE_WEBHOOK_SIMULATION/i);
  });

  it('refuses to boot if ENABLE_WEBHOOK_SIMULATION=true without WEBHOOK_SIMULATION_SECRET', () => {
    process.env.APP_ENV = 'staging';
    process.env.ENABLE_WEBHOOK_SIMULATION = 'true';
    delete process.env.WEBHOOK_SIMULATION_SECRET;
    expect(() => assertPaymentSecurityConfig()).toThrow(/WEBHOOK_SIMULATION_SECRET/i);
  });

  it('refuses to boot if PAYMENT_PROVIDER=mock in production', () => {
    process.env.APP_ENV = 'production';
    process.env.ENABLE_WEBHOOK_SIMULATION = 'false';
    process.env.PAYMENT_PROVIDER = 'mock';
    expect(() => assertPaymentSecurityConfig()).toThrow(/PAYMENT_PROVIDER=mock/i);
  });

  it('refuses to boot if PAYMENT_PROVIDER=zalopay without ZALOPAY_KEY1/KEY2', () => {
    process.env.APP_ENV = 'staging';
    process.env.PAYMENT_PROVIDER = 'zalopay';
    delete process.env.ZALOPAY_APP_ID;
    delete process.env.ZALOPAY_KEY1;
    delete process.env.ZALOPAY_KEY2;
    expect(() => assertPaymentSecurityConfig()).toThrow(/ZALOPAY_KEY1/i);
  });

  it('computes & verifies HMAC-SHA256 in constant time and redacts secrets', () => {
    const mac = computeHmacSha256Hex('{"amount":600000}', 'secret-key-2');
    expect(timingSafeHexEqual(mac, mac)).toBe(true);
    expect(timingSafeHexEqual(mac, '0'.repeat(64))).toBe(false);

    const redacted = redactSensitivePayload({
      app_trans_id: '261226_ORD_1',
      key1: 'super-secret-1',
      key2: 'super-secret-2',
      mac: 'abcdef',
      card_cvv: '123',
    }) as Record<string, unknown>;
    expect(redacted.app_trans_id).toBe('261226_ORD_1');
    expect(redacted.key1).toBe('[REDACTED]');
    expect(redacted.key2).toBe('[REDACTED]');
    expect(redacted.mac).toBe('[REDACTED]');
    expect(redacted.card_cvv).toBe('[REDACTED]');

    const transId = generateAppTransId('ORD-20261226-ABC123', 1);
    expect(transId.length).toBeLessThanOrEqual(40);
    expect(transId).toMatch(/^\d{6}_.+_1$/);
  });
});

describe('PaymentsModule — Supertest HTTP Integration (Issue #9)', () => {
  let app: NestExpressApplication;
  let harness: ReturnType<typeof createPaymentsHarness>;
  let mockZaloPay: MockZaloPayAdapter;
  let inventoryConfirmMock: jest.Mock;
  let jobEnqueueMock: jest.Mock;
  let currentUser = makeAuthUser(CUSTOMER_A, ROLE_CODES.CUSTOMER);

  const originalEnv = { ...process.env };

  beforeEach(async () => {
    process.env = { ...originalEnv, APP_ENV: 'staging', PAYMENT_PROVIDER: 'mock' };
    harness = createPaymentsHarness();
    mockZaloPay = new MockZaloPayAdapter('test-zalopay-key2-secret');
    inventoryConfirmMock = jest.fn(async () => 1);
    jobEnqueueMock = jest.fn(async () => ({ id: 'job-1' }));
    currentUser = makeAuthUser(CUSTOMER_A, ROLE_CODES.CUSTOMER);

    const moduleRef = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 200 }])],
      controllers: [
        PaymentsController,
        PaymentWebhooksController,
        AdminPaymentsController,
      ],
      providers: [
        PaymentsService,
        CodPaymentAdapter,
        { provide: COD_GATEWAY_ADAPTER, useExisting: CodPaymentAdapter },
        { provide: ZALOPAY_GATEWAY_ADAPTER, useValue: mockZaloPay },
        { provide: PrismaService, useValue: harness.db },
        {
          provide: InventoryService,
          useValue: { confirmReservation: inventoryConfirmMock },
        },
        {
          provide: OrdersService,
          useValue: {
            syncOrderPaymentInTx: jest.fn(
              async (
                tx: {
                  order: { update: (args: unknown) => Promise<unknown> };
                  orderStatusHistory: { createMany: (args: unknown) => Promise<unknown> };
                },
                input: {
                  orderId: string;
                  paymentStatus: string;
                  nextOrderStatus?: string;
                  confirmedAt?: Date | null;
                  historyEntries?: Array<Record<string, unknown>>;
                },
              ) => {
                await tx.order.update({
                  where: { id: input.orderId },
                  data: {
                    paymentStatus: input.paymentStatus,
                    ...(input.nextOrderStatus ? { orderStatus: input.nextOrderStatus } : {}),
                    ...(input.confirmedAt !== undefined ? { confirmedAt: input.confirmedAt } : {}),
                  },
                });
                if (input.historyEntries && input.historyEntries.length > 0) {
                  await tx.orderStatusHistory.createMany({ data: input.historyEntries });
                }
              },
            ),
          },
        },
        {
          provide: JOB_QUEUE,
          useValue: {
            enqueue: jobEnqueueMock,
            registerHandler: jest.fn(),
          } satisfies Partial<JobQueue>,
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (ctx: { switchToHttp: () => { getRequest: () => { user?: unknown } } }) => {
          ctx.switchToHttp().getRequest().user = currentUser;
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
    await app.close();
    process.env = { ...originalEnv };
  });

  it('initializes ZaloPay payment, enforces anti-IDOR 404, and replays Idempotency-Key', async () => {
    harness.seedOrder({
      id: ORDER_1_ID,
      orderCode: 'ORD-20261226-PAY001',
      userId: CUSTOMER_A,
      grandTotal: 600_000n,
    });

    // Missing Idempotency-Key -> 400
    await request(app.getHttpServer())
      .post('/api/v1/payments/init')
      .send({ order_code: 'ORD-20261226-PAY001', payment_method: 'ZALOPAY' })
      .expect(400);

    // Non-whitelisted field -> 400
    await request(app.getHttpServer())
      .post('/api/v1/payments/init')
      .set('Idempotency-Key', IDEM_1)
      .send({
        order_code: 'ORD-20261226-PAY001',
        payment_method: 'ZALOPAY',
        amount: 1000,
      })
      .expect(400);

    // Anti-IDOR: Customer B cannot initialize Customer A's order -> 404
    currentUser = makeAuthUser(CUSTOMER_B, ROLE_CODES.CUSTOMER);
    await request(app.getHttpServer())
      .post('/api/v1/payments/init')
      .set('Idempotency-Key', IDEM_1)
      .send({ order_code: 'ORD-20261226-PAY001', payment_method: 'ZALOPAY' })
      .expect(404);

    // Customer A initializes ZaloPay payment -> 201
    currentUser = makeAuthUser(CUSTOMER_A, ROLE_CODES.CUSTOMER);
    const first = await request(app.getHttpServer())
      .post('/api/v1/payments/init')
      .set('Idempotency-Key', IDEM_1)
      .send({ order_code: 'ORD-20261226-PAY001', payment_method: 'ZALOPAY' })
      .expect(201);

    expect(first.body.success).toBe(true);
    expect(first.body.data.app_trans_id).toBeTruthy();
    expect(first.body.data.payment_url).toContain('ORD-20261226-PAY001');
    expect(first.body.data.attempt_no).toBe(1);

    // Replay same Idempotency-Key -> Idempotent-Replayed: true
    const replay = await request(app.getHttpServer())
      .post('/api/v1/payments/init')
      .set('Idempotency-Key', IDEM_1)
      .send({ order_code: 'ORD-20261226-PAY001', payment_method: 'ZALOPAY' })
      .expect(201);

    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body.data.app_trans_id).toBe(first.body.data.app_trans_id);
    expect(harness.transactions.size).toBe(1);
  });

  it('rejects invalid HMAC-SHA256 webhook (403) and settles valid webhook idempotently across 4 duplicates', async () => {
    harness.seedOrder({
      id: ORDER_1_ID,
      orderCode: 'ORD-20261226-WHK001',
      userId: CUSTOMER_A,
      grandTotal: 450_000n,
    });

    const initRes = await request(app.getHttpServer())
      .post('/api/v1/payments/init')
      .set('Idempotency-Key', IDEM_1)
      .send({ order_code: 'ORD-20261226-WHK001', payment_method: 'ZALOPAY' })
      .expect(201);

    const appTransId: string = initRes.body.data.app_trans_id;
    const rawData = JSON.stringify({
      app_id: 2554,
      app_trans_id: appTransId,
      app_user: CUSTOMER_A,
      amount: 450_000,
      zp_trans_id: '261226000001234',
      server_time: Date.now(),
    });

    // 1. Wrong MAC -> HTTP 200 + return_code: -1 (docs/api_spec.md §676) + signatureValid: false logged
    const badMacRes = await request(app.getHttpServer())
      .post('/api/v1/webhooks/zalopay')
      .send({ data: rawData, mac: 'deadbeef'.repeat(8), type: 1 })
      .expect(200);

    expect(badMacRes.body).toEqual({
      return_code: -1,
      return_message: 'mac not equal',
    });
    expect(harness.orders.get(ORDER_1_ID)?.paymentStatus).toBe('PENDING');
    expect(inventoryConfirmMock).not.toHaveBeenCalled();
    expect(harness.webhookLogs[0]?.signatureValid).toBe(false);

    // 2. Valid HMAC-SHA256 MAC sent 4 times -> PAID & confirmReservation & enqueue called ONCE
    const validMac = mockZaloPay.signCallbackForTest(rawData);
    for (let i = 0; i < 4; i += 1) {
      const res = await request(app.getHttpServer())
        .post('/api/v1/webhooks/zalopay')
        .send({ data: rawData, mac: validMac, type: 1 })
        .expect(200);

      expect(res.body.return_code).toBe(1);
      if (i === 0) {
        expect(res.body.return_message).toBe('success');
      } else {
        expect(res.body.return_message).toBe('already processed');
      }
    }

    const order = harness.orders.get(ORDER_1_ID)!;
    expect(order.paymentStatus).toBe('PAID');
    expect(order.orderStatus).toBe('CONFIRMED');
    expect(inventoryConfirmMock).toHaveBeenCalledTimes(1);
    expect(inventoryConfirmMock).toHaveBeenCalledWith(ORDER_1_ID, expect.anything());
    expect(jobEnqueueMock).toHaveBeenCalledTimes(1);
    expect(harness.webhookLogs.filter((l) => l.duplicateIgnored)).toHaveLength(3);
  });

  it('handles missed webhook via Admin manual reconcile-zalopay (ADR-0003)', async () => {
    harness.seedOrder({
      id: ORDER_2_ID,
      orderCode: 'ORD-20261226-REC001',
      userId: CUSTOMER_A,
      grandTotal: 720_000n,
    });

    const initRes = await request(app.getHttpServer())
      .post('/api/v1/payments/init')
      .set('Idempotency-Key', IDEM_2)
      .send({ order_code: 'ORD-20261226-REC001', payment_method: 'ZALOPAY' })
      .expect(201);

    const paymentId: string = initRes.body.data.payment_id;
    const appTransId: string = initRes.body.data.app_trans_id;

    // Customer cannot call admin reconcile -> 403
    await request(app.getHttpServer())
      .post(`/api/v1/admin/payments/${paymentId}/reconcile-zalopay`)
      .send({ note: 'Customer trying reconcile' })
      .expect(403);

    // Program gateway to report PAID (simulating missed webhook due to Render Free sleep)
    mockZaloPay.setMockQueryResult(appTransId, {
      status: 'PAID',
      gatewayTransactionId: '261226000009999',
      amount: 720_000n,
      returnCode: 1,
      returnMessage: 'success',
      rawResponse: { return_code: 1 },
    });

    currentUser = makeAuthUser(ADMIN_USER, ROLE_CODES.ADMIN);
    const reconcileRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/payments/${paymentId}/reconcile-zalopay`)
      .send({ note: 'Đối soát thủ công do miss webhook' })
      .expect(200);

    expect(reconcileRes.body.data.gateway_status).toBe('PAID');
    expect(reconcileRes.body.data.outcome).toBe('PAID');
    expect(harness.orders.get(ORDER_2_ID)?.paymentStatus).toBe('PAID');
    expect(harness.orders.get(ORDER_2_ID)?.orderStatus).toBe('CONFIRMED');
    expect(inventoryConfirmMock).toHaveBeenCalledTimes(1);
  });

  it('flags Late Payment as REFUND_PENDING without reopening expired/cancelled order (BR-07-08)', async () => {
    harness.seedOrder({
      id: ORDER_3_ID,
      orderCode: 'ORD-20261226-LATE01',
      userId: CUSTOMER_A,
      grandTotal: 500_000n,
    });

    const initRes = await request(app.getHttpServer())
      .post('/api/v1/payments/init')
      .set('Idempotency-Key', IDEM_3)
      .send({ order_code: 'ORD-20261226-LATE01', payment_method: 'ZALOPAY' })
      .expect(201);

    const paymentId: string = initRes.body.data.payment_id;
    const appTransId: string = initRes.body.data.app_trans_id;

    // Simulate order expired & cancelled after 15 minutes
    const order = harness.orders.get(ORDER_3_ID)!;
    order.orderStatus = 'CANCELLED';
    order.paymentStatus = 'EXPIRED';
    const payment = harness.payments.get(paymentId)!;
    payment.status = 'EXPIRED';

    // Customer cannot init or retry expired/cancelled order -> 409
    await request(app.getHttpServer())
      .post('/api/v1/orders/ORD-20261226-LATE01/payments/retry')
      .set('Idempotency-Key', IDEM_4)
      .send({})
      .expect(409);

    // Late webhook arrives after expiry
    const rawData = JSON.stringify({
      app_id: 2554,
      app_trans_id: appTransId,
      app_user: CUSTOMER_A,
      amount: 500_000,
      zp_trans_id: '261226000007777',
      server_time: Date.now(),
    });
    const mac = mockZaloPay.signCallbackForTest(rawData);

    const lateRes = await request(app.getHttpServer())
      .post('/api/v1/webhooks/zalopay')
      .send({ data: rawData, mac, type: 1 })
      .expect(200);

    expect(lateRes.body.return_code).toBe(1);
    expect(harness.orders.get(ORDER_3_ID)?.orderStatus).toBe('CANCELLED'); // NEVER reopened
    expect(harness.orders.get(ORDER_3_ID)?.paymentStatus).toBe('REFUND_PENDING');
    expect(harness.payments.get(paymentId)?.latePaymentFlag).toBe(true);
    expect(harness.payments.get(paymentId)?.status).toBe('REFUND_PENDING');
    expect(inventoryConfirmMock).not.toHaveBeenCalled(); // Inventory untouched
  });

  it('supports retry within 15-min window, partial refund ceiling, and guarded webhook simulation', async () => {
    harness.seedOrder({
      id: ORDER_4_ID,
      orderCode: 'ORD-20261226-RTY001',
      userId: CUSTOMER_A,
      grandTotal: 600_000n,
    });

    const initRes = await request(app.getHttpServer())
      .post('/api/v1/payments/init')
      .set('Idempotency-Key', IDEM_4)
      .send({ order_code: 'ORD-20261226-RTY001', payment_method: 'ZALOPAY' })
      .expect(201);

    const paymentId: string = initRes.body.data.payment_id;
    // Mark first attempt as FAILED so retry is immediately allowed
    const firstTx = Array.from(harness.transactions.values())[0];
    firstTx.status = 'FAILED';

    const retryRes = await request(app.getHttpServer())
      .post('/api/v1/orders/ORD-20261226-RTY001/payments/retry')
      .set('Idempotency-Key', IDEM_5)
      .send({})
      .expect(201);

    expect(retryRes.body.data.attempt_no).toBe(2);
    const secondAppTransId: string = retryRes.body.data.app_trans_id;

    // Webhook simulation blocked when ENABLE_WEBHOOK_SIMULATION is false -> 403
    currentUser = makeAuthUser(ADMIN_USER, ROLE_CODES.ADMIN);
    process.env.ENABLE_WEBHOOK_SIMULATION = 'false';
    await request(app.getHttpServer())
      .post('/api/v1/admin/webhooks/zalopay/simulate')
      .send({ app_trans_id: secondAppTransId, amount: 600_000 })
      .expect(403);

    // Enable simulation in staging with secret header
    process.env.ENABLE_WEBHOOK_SIMULATION = 'true';
    process.env.WEBHOOK_SIMULATION_SECRET = 'sim-secret-123';

    await request(app.getHttpServer())
      .post('/api/v1/admin/webhooks/zalopay/simulate')
      .set('x-webhook-sim-secret', 'wrong-secret')
      .send({ app_trans_id: secondAppTransId, amount: 600_000 })
      .expect(403);

    const simRes = await request(app.getHttpServer())
      .post('/api/v1/admin/webhooks/zalopay/simulate')
      .set('x-webhook-sim-secret', 'sim-secret-123')
      .send({ app_trans_id: secondAppTransId, amount: 600_000 })
      .expect(200);

    expect(simRes.body.data.outcome).toBe('PAID');
    expect(harness.payments.get(paymentId)?.status).toBe('PAID');

    // Partial refund 200,000 -> PARTIALLY_REFUNDED
    const refund1 = await request(app.getHttpServer())
      .post('/api/v1/admin/refunds')
      .set('Idempotency-Key', IDEM_6)
      .send({
        payment_id: paymentId,
        refund_amount: 200_000,
        channel: 'ZALOPAY_API',
        reason: 'Hoàn tiền một phần sản phẩm khách trả hàng đạt chuẩn.',
      })
      .expect(201);

    expect(refund1.body.data.status).toBe('SUCCEEDED');
    expect(harness.payments.get(paymentId)?.status).toBe('PARTIALLY_REFUNDED');

    // Second refund 450,000 exceeds remaining 400,000 -> 400 REFUND_AMOUNT_EXCEEDED (AC-07-05)
    const refundOver = await request(app.getHttpServer())
      .post('/api/v1/admin/refunds')
      .set('Idempotency-Key', IDEM_7)
      .send({
        payment_id: paymentId,
        refund_amount: 450_000,
        channel: 'ZALOPAY_API',
        reason: 'Kiểm thử hoàn tiền vượt quá hạn mức còn lại.',
      })
      .expect(400);

    expect(refundOver.body.error.code).toBe('REFUND_AMOUNT_EXCEEDED');
  });

  it('flags amount mismatch (DISCREPANCY) and double charge (overpaymentFlag) without corrupting order', async () => {
    harness.seedOrder({
      id: ORDER_1_ID,
      orderCode: 'ORD-20261226-AMT001',
      userId: CUSTOMER_A,
      grandTotal: 500_000n,
    });

    const initRes = await request(app.getHttpServer())
      .post('/api/v1/payments/init')
      .set('Idempotency-Key', IDEM_1)
      .send({ order_code: 'ORD-20261226-AMT001', payment_method: 'ZALOPAY' })
      .expect(201);

    const paymentId: string = initRes.body.data.payment_id;
    const appTransId1: string = initRes.body.data.app_trans_id;

    // 1. Wrong amount (499_000 vs 500_000) -> DISCREPANCY, stays PENDING
    const badAmtData = JSON.stringify({
      app_id: 2554,
      app_trans_id: appTransId1,
      app_user: CUSTOMER_A,
      amount: 499_000,
      zp_trans_id: '261226000008001',
      server_time: Date.now(),
    });
    const badAmtRes = await request(app.getHttpServer())
      .post('/api/v1/webhooks/zalopay')
      .send({ data: badAmtData, mac: mockZaloPay.signCallbackForTest(badAmtData), type: 1 })
      .expect(200);

    expect(badAmtRes.body.return_message).toBe('amount discrepancy flagged');
    expect(harness.payments.get(paymentId)?.reconciliationStatus).toBe('DISCREPANCY');
    expect(harness.orders.get(ORDER_1_ID)?.paymentStatus).toBe('PENDING');
    expect(inventoryConfirmMock).not.toHaveBeenCalled();

    // 2. Retry to create attempt #2, settle attempt #1, then receive second PAID callback on attempt #2
    const firstTx = Array.from(harness.transactions.values())[0];
    firstTx.status = 'FAILED';
    const retryRes = await request(app.getHttpServer())
      .post('/api/v1/orders/ORD-20261226-AMT001/payments/retry')
      .set('Idempotency-Key', IDEM_2)
      .send({})
      .expect(201);
    const appTransId2: string = retryRes.body.data.app_trans_id;

    const okData1 = JSON.stringify({
      app_id: 2554,
      app_trans_id: appTransId1,
      app_user: CUSTOMER_A,
      amount: 500_000,
      zp_trans_id: '261226000008002',
      server_time: Date.now(),
    });
    await request(app.getHttpServer())
      .post('/api/v1/webhooks/zalopay')
      .send({ data: okData1, mac: mockZaloPay.signCallbackForTest(okData1), type: 1 })
      .expect(200);

    expect(harness.payments.get(paymentId)?.status).toBe('PAID');

    const okData2 = JSON.stringify({
      app_id: 2554,
      app_trans_id: appTransId2,
      app_user: CUSTOMER_A,
      amount: 500_000,
      zp_trans_id: '261226000008003',
      server_time: Date.now(),
    });
    const doubleRes = await request(app.getHttpServer())
      .post('/api/v1/webhooks/zalopay')
      .send({ data: okData2, mac: mockZaloPay.signCallbackForTest(okData2), type: 1 })
      .expect(200);

    expect(doubleRes.body.return_message).toBe('overpayment flagged');
    expect(harness.payments.get(paymentId)?.overpaymentFlag).toBe(true);
    expect(harness.payments.get(paymentId)?.reconciliationStatus).toBe('DISCREPANCY');
    expect(inventoryConfirmMock).toHaveBeenCalledTimes(1);
  });

  it('rescues PAID order on final expiry check and scans earlier attempts during reconcile', async () => {
    harness.seedOrder({
      id: ORDER_2_ID,
      orderCode: 'ORD-20261226-EXP001',
      userId: CUSTOMER_A,
      grandTotal: 350_000n,
    });

    const initRes = await request(app.getHttpServer())
      .post('/api/v1/payments/init')
      .set('Idempotency-Key', IDEM_1)
      .send({ order_code: 'ORD-20261226-EXP001', payment_method: 'ZALOPAY' })
      .expect(201);

    const paymentId: string = initRes.body.data.payment_id;
    const attempt1TransId: string = initRes.body.data.app_trans_id;

    // Mark attempt #1 FAILED and create attempt #2 (PENDING)
    const tx1 = Array.from(harness.transactions.values())[0];
    tx1.status = 'FAILED';
    await request(app.getHttpServer())
      .post('/api/v1/orders/ORD-20261226-EXP001/payments/retry')
      .set('Idempotency-Key', IDEM_2)
      .send({})
      .expect(201);

    // Program attempt #1 (earlier attempt!) as PAID on ZaloPay while attempt #2 is still PENDING
    mockZaloPay.setMockQueryResult(attempt1TransId, {
      status: 'PAID',
      gatewayTransactionId: '261226000008100',
      amount: 350_000n,
      returnCode: 1,
      returnMessage: 'success',
      rawResponse: { return_code: 1 },
    });

    const paymentsService = app.get(PaymentsService);
    const rescued = await paymentsService.trySettleOrderBeforeExpiry(ORDER_2_ID);
    expect(rescued).toBe(true);
    expect(harness.payments.get(paymentId)?.status).toBe('PAID');
    expect(harness.orders.get(ORDER_2_ID)?.orderStatus).toBe('CONFIRMED');
    expect(inventoryConfirmMock).toHaveBeenCalledTimes(1);
  });

  it('enforces retry limits (<60s remaining, 30s cooldown, max 3 attempts)', async () => {
    harness.seedOrder({
      id: ORDER_3_ID,
      orderCode: 'ORD-20261226-LIM001',
      userId: CUSTOMER_A,
      grandTotal: 400_000n,
    });

    const initRes = await request(app.getHttpServer())
      .post('/api/v1/payments/init')
      .set('Idempotency-Key', IDEM_1)
      .send({ order_code: 'ORD-20261226-LIM001', payment_method: 'ZALOPAY' })
      .expect(201);

    const paymentId: string = initRes.body.data.payment_id;

    // 1. Cooldown < 30s on PENDING attempt -> 429 RATE_LIMITED
    await request(app.getHttpServer())
      .post('/api/v1/orders/ORD-20261226-LIM001/payments/retry')
      .set('Idempotency-Key', IDEM_2)
      .send({})
      .expect(429);

    // 2. Remaining < 60s -> 409 PAYMENT_RETRY_NOT_ALLOWED
    const payment = harness.payments.get(paymentId)!;
    payment.expiresAt = new Date(Date.now() + 30_000);
    Array.from(harness.transactions.values())[0].status = 'FAILED';

    await request(app.getHttpServer())
      .post('/api/v1/orders/ORD-20261226-LIM001/payments/retry')
      .set('Idempotency-Key', IDEM_3)
      .send({})
      .expect(409);

    // 3. Restore expiry and exhaust max 3 attempts -> 4th attempt rejected with 409
    payment.expiresAt = new Date(Date.now() + 10 * 60_000);
    await request(app.getHttpServer())
      .post('/api/v1/orders/ORD-20261226-LIM001/payments/retry')
      .set('Idempotency-Key', IDEM_4)
      .send({})
      .expect(201);
    for (const t of harness.transactions.values()) t.status = 'FAILED';

    await request(app.getHttpServer())
      .post('/api/v1/orders/ORD-20261226-LIM001/payments/retry')
      .set('Idempotency-Key', IDEM_5)
      .send({})
      .expect(201);
    for (const t of harness.transactions.values()) t.status = 'FAILED';

    await request(app.getHttpServer())
      .post('/api/v1/orders/ORD-20261226-LIM001/payments/retry')
      .set('Idempotency-Key', IDEM_6)
      .send({})
      .expect(409);
  });

  it('enforces refund idempotency replay, manual bank transfer validation, concurrent over-refund lock, and empty simulation secret rejection', async () => {
    harness.seedOrder({
      id: ORDER_4_ID,
      orderCode: 'ORD-20261226-REF001',
      userId: CUSTOMER_A,
      grandTotal: 600_000n,
    });

    const initRes = await request(app.getHttpServer())
      .post('/api/v1/payments/init')
      .set('Idempotency-Key', IDEM_1)
      .send({ order_code: 'ORD-20261226-REF001', payment_method: 'ZALOPAY' })
      .expect(201);

    const paymentId: string = initRes.body.data.payment_id;
    const appTransId: string = initRes.body.data.app_trans_id;

    // Simulate webhook with empty WEBHOOK_SIMULATION_SECRET -> 403 even when enabled
    currentUser = makeAuthUser(ADMIN_USER, ROLE_CODES.ADMIN);
    process.env.ENABLE_WEBHOOK_SIMULATION = 'true';
    delete process.env.WEBHOOK_SIMULATION_SECRET;
    await request(app.getHttpServer())
      .post('/api/v1/admin/webhooks/zalopay/simulate')
      .send({ app_trans_id: appTransId, amount: 600_000 })
      .expect(403);

    // Settle payment via valid webhook
    const rawData = JSON.stringify({
      app_id: 2554,
      app_trans_id: appTransId,
      app_user: CUSTOMER_A,
      amount: 600_000,
      zp_trans_id: '261226000008900',
      server_time: Date.now(),
    });
    await request(app.getHttpServer())
      .post('/api/v1/webhooks/zalopay')
      .send({ data: rawData, mac: mockZaloPay.signCallbackForTest(rawData), type: 1 })
      .expect(200);

    // 1. Concurrent over-refund: two parallel 400k refunds with distinct Idempotency-Keys on a 600k payment
    const [r1, r2] = await Promise.all([
      request(app.getHttpServer())
        .post('/api/v1/admin/refunds')
        .set('Idempotency-Key', IDEM_2)
        .send({
          payment_id: paymentId,
          refund_amount: 400_000,
          channel: 'ZALOPAY_API',
          reason: 'Kiểm thử hoàn tiền song song request 1.',
        }),
      request(app.getHttpServer())
        .post('/api/v1/admin/refunds')
        .set('Idempotency-Key', IDEM_3)
        .send({
          payment_id: paymentId,
          refund_amount: 400_000,
          channel: 'ZALOPAY_API',
          reason: 'Kiểm thử hoàn tiền song song request 2.',
        }),
    ]);

    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 400]);
    expect(harness.payments.get(paymentId)?.totalRefundedAmount).toBe(400_000n);

    // 2. Idempotency-Key replay on completed refund
    const replay = await request(app.getHttpServer())
      .post('/api/v1/admin/refunds')
      .set('Idempotency-Key', r1.status === 201 ? IDEM_2 : IDEM_3)
      .send({
        payment_id: paymentId,
        refund_amount: 400_000,
        channel: 'ZALOPAY_API',
        reason:
          r1.status === 201
            ? 'Kiểm thử hoàn tiền song song request 1.'
            : 'Kiểm thử hoàn tiền song song request 2.',
      })
      .expect(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');

    // 3. MANUAL_BANK_TRANSFER missing proof -> 400; valid -> 201 and full REFUNDED
    await request(app.getHttpServer())
      .post('/api/v1/admin/refunds')
      .set('Idempotency-Key', IDEM_4)
      .send({
        payment_id: paymentId,
        refund_amount: 200_000,
        channel: 'MANUAL_BANK_TRANSFER',
        reason: 'Hoàn phần còn lại chuyển khoản thiếu chứng từ.',
      })
      .expect(400);

    const manualOk = await request(app.getHttpServer())
      .post('/api/v1/admin/refunds')
      .set('Idempotency-Key', IDEM_5)
      .send({
        payment_id: paymentId,
        refund_amount: 200_000,
        channel: 'MANUAL_BANK_TRANSFER',
        reason: 'Hoàn nốt 200.000đ qua chuyển khoản ngân hàng.',
        bank_transfer_ref: 'VCB261226999888',
        refund_proof_url: 'https://res.cloudinary.com/fawn/image/upload/refund-proof.webp',
      })
      .expect(201);

    expect(manualOk.body.data.status).toBe('SUCCEEDED');
    expect(harness.payments.get(paymentId)?.status).toBe('REFUNDED');
    expect(harness.payments.get(paymentId)?.totalRefundedAmount).toBe(600_000n);
  });
});
