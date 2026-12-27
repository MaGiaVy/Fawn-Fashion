import {
  forwardRef,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import type {
  Order,
  Payment,
  PaymentStatus,
  PaymentTransaction,
  Prisma,
  Refund,
  RefundStatus,
} from '@prisma/client';
import { timingSafeEqual } from 'node:crypto';
import {
  buildPaginationMeta,
  BusinessException,
  type PaginationMeta,
} from '../common/api-response';
import { uuidv7 } from '../common/uuidv7';
import { InventoryService } from '../inventory/inventory.service';
import { JOB_QUEUE, type JobQueue } from '../job-queue/job-queue.interface';
import {
  PAYMENT_FAILED_JOB_TYPE,
  PAYMENT_REFUNDED_JOB_TYPE,
} from '../notifications/notifications.types';
import { OrdersService } from '../orders/orders.service';
import {
  hashIdempotencyPayload,
  IDEMPOTENCY_TTL_MS,
  isValidUuid,
  sanitizePlainText,
} from '../orders/orders.types';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  COD_GATEWAY_ADAPTER,
  ZALOPAY_GATEWAY_ADAPTER,
  type ParsedZaloPayCallback,
  type PaymentGatewayAdapter,
} from './payment-gateway-adapter.interface';
import {
  ACTIVE_QUERY_MIN_AGE_MS,
  assertPaymentSecurityConfig,
  generateAppTransId,
  generateMerchantRefundId,
  isProductionEnvironment,
  isWebhookSimulationEnabled,
  MAX_PAYMENT_ATTEMPTS,
  MIN_PAYMENT_AMOUNT_VND,
  MIN_RETRY_REMAINING_MS,
  PAYMENT_RECONCILE_JOB_TYPE,
  PAYMENT_SUCCEEDED_JOB_TYPE,
  redactSensitivePayload,
  RETRY_COOLDOWN_MS,
  sanitizeWebhookHeaders,
  type AdminPaymentResponse,
  type PaymentAttemptResponse,
  type PaymentIntentResponse,
  type PaymentSource,
  type PaymentStatusResponse,
  type ReconciliationStatus,
  type RefundResponse,
} from './payments.types';

const INIT_PAYMENT_ENDPOINT = 'POST:/api/v1/payments/init';
const RETRY_PAYMENT_ENDPOINT = 'POST:/api/v1/orders/:orderCode/payments/retry';
const CREATE_REFUND_ENDPOINT = 'POST:/api/v1/admin/refunds';

type PaymentWithRelations = Payment & {
  order: Order;
  transactions: PaymentTransaction[];
};

export interface ZaloPayWebhookResult {
  httpStatus: number;
  body: {
    return_code: number;
    return_message: string;
  };
}

export interface ReconcilePaymentResult {
  payment: AdminPaymentResponse;
  gateway_status: 'PAID' | 'PENDING' | 'FAILED';
  outcome: string;
}

export interface CreateRefundInput {
  payment_id: string;
  return_request_id?: string | null;
  refund_amount: number;
  channel: 'ZALOPAY_API' | 'MANUAL_BANK_TRANSFER';
  reason: string;
  bank_transfer_ref?: string | null;
  refund_proof_url?: string | null;
}

export interface SimulateZaloPayWebhookInput {
  app_trans_id: string;
  zp_trans_id?: string;
  amount: number;
}

function isPrismaUniqueError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: string }).code === 'P2002'
  );
}

function safeStringEqual(expected: string, actual: string): boolean {
  const bufA = Buffer.from(expected, 'utf8');
  const bufB = Buffer.from(actual, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

@Injectable()
export class PaymentsService implements OnModuleInit {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    @Inject(forwardRef(() => OrdersService))
    private readonly orders: OrdersService,
    @Inject(COD_GATEWAY_ADAPTER)
    private readonly codAdapter: PaymentGatewayAdapter,
    @Inject(ZALOPAY_GATEWAY_ADAPTER)
    private readonly zaloPayAdapter: PaymentGatewayAdapter,
    @Optional() @Inject(JOB_QUEUE) private readonly jobQueue?: JobQueue,
    @Optional() private readonly audit?: AuditService,
  ) {}

  private recordAdminAudit(
    action: string,
    actorId: string | null,
    targetId: string,
    details: Record<string, unknown>,
    actorRole?: string,
  ): void {
    const redacted = redactSensitivePayload(details) as Record<string, unknown>;
    this.logger.log(
      JSON.stringify({
        event: 'ADMIN_AUDIT',
        action,
        actorId,
        targetId,
        details: redacted,
        timestamp: new Date().toISOString(),
      }),
    );
    void this.audit?.recordBestEffort({
      actorId,
      actorRole: actorRole || (actorId ? 'STAFF' : 'SYSTEM'),
      action,
      entityType: 'PAYMENT',
      entityId: targetId,
      newValues: redacted,
    });
  }

  /** Table-ownership public API for OrdersService to create 1-1 Payment row inside checkout tx. */
  async createInitialPaymentInTx(
    tx: Prisma.TransactionClient,
    input: {
      orderId: string;
      method: string;
      status: PaymentStatus;
      amount: bigint;
      expiresAt: Date | null;
      paidAt: Date | null;
    },
  ): Promise<void> {
    await tx.payment.create({
      data: {
        id: uuidv7(),
        orderId: input.orderId,
        method: input.method,
        status: input.status,
        amount: input.amount,
        currency: 'VND',
        expiresAt: input.expiresAt,
        paidAt: input.paidAt,
      },
    });
  }

  /** Table-ownership public API for OrdersService to expire Payment & pending attempts on timeout. */
  async expirePaymentsForOrderInTx(
    tx: Prisma.TransactionClient,
    orderId: string,
  ): Promise<void> {
    await tx.payment.updateMany({
      where: { orderId, status: { in: ['PENDING', 'FAILED'] } },
      data: { status: 'EXPIRED' },
    });
    await tx.paymentTransaction.updateMany({
      where: {
        payment: { orderId },
        status: 'PENDING',
      },
      data: {
        status: 'EXPIRED',
        source: 'SCHEDULER_EXPIRE',
        completedAt: new Date(),
      },
    });
  }

  /** Table-ownership public API for OrdersService when customer/staff cancels an order. */
  async syncPaymentStatusForOrderCancelInTx(
    tx: Prisma.TransactionClient,
    orderId: string,
    nextPaymentStatus: PaymentStatus,
  ): Promise<boolean> {
    const where: Prisma.PaymentWhereInput =
      nextPaymentStatus === 'REFUND_PENDING'
        ? { orderId, status: 'PAID' }
        : { orderId };
    const result = await tx.payment.updateMany({
      where,
      data: { status: nextPaymentStatus },
    });
    return result.count > 0;
  }

  /**
   * Table-ownership public API for ShippingModule (FR-07-11 / UC-08-04):
   * Atomically marks a COD order's payment as PAID & cod_collected = true on DELIVERED.
   */
  async markCodPaidInTx(
    tx: Prisma.TransactionClient,
    orderId: string,
  ): Promise<boolean> {
    const result = await tx.payment.updateMany({
      where: {
        orderId,
        method: 'COD',
        status: 'UNPAID',
      },
      data: {
        status: 'PAID',
        codCollected: true,
        paidAt: new Date(),
      },
    });
    return result.count > 0;
  }

  /**
   * Table-ownership public API for ShippingModule (UC-08-04):
   * Flags a prepaid (PAID) order's payment as REFUND_PENDING when a shipment is RETURNED.
   */
  async markRefundPendingForReturnedOrderInTx(
    tx: Prisma.TransactionClient,
    orderId: string,
  ): Promise<boolean> {
    const result = await tx.payment.updateMany({
      where: {
        orderId,
        status: 'PAID',
      },
      data: {
        status: 'REFUND_PENDING',
      },
    });
    return result.count > 0;
  }

  /**
   * Final ZaloPay query before 15-min order expiry (FR-07-10 / UC-07-05).
   * Returns true if any attempt was settled as PAID (caller must NOT cancel the order).
   */
  async trySettleOrderBeforeExpiry(orderId: string): Promise<boolean> {
    const payment = await this.prisma.payment.findUnique({
      where: { orderId },
      include: {
        order: true,
        transactions: { orderBy: { attemptNo: 'desc' } },
      },
    });
    if (!payment || payment.method !== 'ZALOPAY') return false;
    if (payment.status === 'PAID') return true;

    const candidates = payment.transactions.filter(
      (t) => t.status === 'PENDING' || t.status === 'FAILED',
    );
    for (const attempt of candidates) {
      try {
        const queryResult = await this.zaloPayAdapter.queryPaymentStatus(
          attempt.appTransId,
        );
        if (queryResult.status === 'PAID' && queryResult.gatewayTransactionId) {
          const settled = await this.processVerifiedZaloPayCallback(
            {
              appId: Number(process.env.ZALOPAY_APP_ID ?? 2554),
              appTransId: attempt.appTransId,
              appUser: payment.order.userId,
              amount: queryResult.amount ?? payment.amount,
              zpTransId: queryResult.gatewayTransactionId,
              serverTime: new Date(),
            },
            'ACTIVE_QUERY',
          );
          if (settled.outcome === 'PAID' || settled.outcome === 'DUPLICATE') {
            return true;
          }
        }
      } catch (err) {
        this.logger.warn(
          `Final ZaloPay query before expiry failed for ${attempt.appTransId}: ${err instanceof Error ? err.message : 'unknown'}`,
        );
      }
    }
    return false;
  }

  onModuleInit(): void {
    assertPaymentSecurityConfig();
    this.jobQueue?.registerHandler(PAYMENT_RECONCILE_JOB_TYPE, async () => {
      await this.reconcilePendingPaymentsBatch();
    });
  }

  private serializeAttempt(tx: PaymentTransaction): PaymentAttemptResponse {
    return {
      id: tx.id,
      attempt_no: tx.attemptNo,
      gateway: tx.gateway,
      app_trans_id: tx.appTransId,
      gateway_transaction_id: tx.gatewayTransactionId,
      amount: Number(tx.amount),
      status: tx.status,
      payment_url: tx.paymentUrl,
      source: tx.source,
      completed_at: tx.completedAt?.toISOString() ?? null,
      created_at: tx.createdAt.toISOString(),
    };
  }

  private serializeAdminPayment(row: PaymentWithRelations): AdminPaymentResponse {
    return {
      id: row.id,
      order_id: row.orderId,
      order_code: row.order.orderCode,
      order_status: row.order.orderStatus,
      method: row.method,
      status: row.status,
      amount: Number(row.amount),
      total_refunded_amount: Number(row.totalRefundedAmount),
      currency: row.currency.trim(),
      cod_collected: row.codCollected,
      late_payment_flag: row.latePaymentFlag,
      overpayment_flag: row.overpaymentFlag,
      reconciliation_status: row.reconciliationStatus,
      reconciliation_note: row.reconciliationNote,
      reconciled_by: row.reconciledBy,
      reconciled_at: row.reconciledAt?.toISOString() ?? null,
      expires_at: row.expiresAt?.toISOString() ?? null,
      paid_at: row.paidAt?.toISOString() ?? null,
      created_at: row.createdAt.toISOString(),
      updated_at: row.updatedAt.toISOString(),
      transactions: row.transactions.map((t) => this.serializeAttempt(t)),
    };
  }

  private serializeRefund(row: Refund): RefundResponse {
    return {
      id: row.id,
      payment_id: row.paymentId,
      return_request_id: row.returnRequestId,
      channel: row.channel,
      amount: Number(row.amount),
      status: row.status,
      reason: row.reason,
      gateway_refund_id: row.gatewayRefundId,
      bank_transfer_ref: row.bankTransferRef,
      refund_proof_url: row.refundProofUrl,
      processed_by: row.processedBy,
      refunded_at: row.refundedAt?.toISOString() ?? null,
      created_at: row.createdAt.toISOString(),
    };
  }

  /**
   * Ensures a 1-1 `payments` row exists for an Order (safe for orders created before PaymentsModule).
   */
  async ensurePaymentForOrder(
    order: Order,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<Payment> {
    const existing = await db.payment.findUnique({
      where: { orderId: order.id },
    });
    if (existing) return existing;

    return db.payment.create({
      data: {
        id: uuidv7(),
        orderId: order.id,
        method: order.paymentMethod,
        status: order.paymentStatus,
        amount: order.grandTotal,
        currency: 'VND',
        expiresAt: order.paymentExpiresAt,
        paidAt: order.paymentStatus === 'PAID' ? order.confirmedAt ?? new Date() : null,
      },
    });
  }

  /**
   * Customer: Initialize a ZaloPay payment intent for an owned PENDING_PAYMENT order (UC-07-01).
   * Enforces Idempotency-Key and anti-IDOR (404 for orders belonging to other users).
   */
  async initPayment(
    userId: string,
    rawIdempotencyKey: string | undefined,
    input: { order_code: string; payment_method: 'ZALOPAY' | 'COD'; return_url?: string },
  ): Promise<{ data: PaymentIntentResponse; replayed: boolean; statusCode: number }> {
    if (!isValidUuid(rawIdempotencyKey)) {
      throw new BusinessException(
        'IDEMPOTENCY_KEY_REQUIRED',
        'Thiếu header Idempotency-Key hợp lệ (định dạng UUID).',
        HttpStatus.BAD_REQUEST,
      );
    }
    const idempotencyKey = rawIdempotencyKey.trim().toLowerCase();
    const requestHash = hashIdempotencyPayload({
      order_code: input.order_code,
      payment_method: input.payment_method,
      return_url: input.return_url ?? null,
    });

    const claim = await this.claimIdempotencyKey<PaymentIntentResponse>(
      userId,
      INIT_PAYMENT_ENDPOINT,
      idempotencyKey,
      requestHash,
    );
    if (claim.replayed) {
      return {
        data: claim.data,
        replayed: true,
        statusCode: claim.statusCode,
      };
    }

    try {
      // Anti-IDOR: strictly filter by userId
      const order = await this.prisma.order.findFirst({
        where: { orderCode: input.order_code, userId },
      });
      if (!order) {
        throw new BusinessException(
          'RESOURCE_NOT_FOUND',
          'Không tìm thấy đơn hàng.',
          HttpStatus.NOT_FOUND,
        );
      }

      if (input.payment_method === 'COD') {
        if (order.paymentMethod !== 'COD') {
          throw new BusinessException(
            'ORDER_INVALID_TRANSITION',
            'Đơn hàng không sử dụng phương thức COD.',
            HttpStatus.CONFLICT,
          );
        }
        const payment = await this.ensurePaymentForOrder(order);
        const appTransId = generateAppTransId(order.orderCode, 1);
        await this.codAdapter.createPaymentIntent({
          orderId: order.id,
          orderCode: order.orderCode,
          userId,
          appTransId,
          amount: order.grandTotal,
          description: `Thanh toán COD đơn ${order.orderCode}`,
          expireDurationSeconds: 900,
        });
        const response: PaymentIntentResponse = {
          payment_id: payment.id,
          order_id: order.id,
          order_code: order.orderCode,
          method: 'COD',
          payment_status: payment.status,
          order_status: order.orderStatus,
          amount: Number(payment.amount),
          currency: 'VND',
          attempt_no: 1,
          app_trans_id: appTransId,
          payment_url: null,
          qr_code: null,
          expires_at: null,
          remaining_seconds: 0,
        };
        await this.completeIdempotencyKey(
          claim.recordId,
          HttpStatus.OK,
          response,
          'PAYMENT',
          payment.id,
        );
        return { data: response, replayed: false, statusCode: HttpStatus.OK };
      }

      // Online ZaloPay validations
      if (order.paymentMethod !== 'ZALOPAY') {
        throw new BusinessException(
          'ORDER_INVALID_TRANSITION',
          'Đơn hàng này không hỗ trợ thanh toán trực tuyến ZaloPay.',
          HttpStatus.CONFLICT,
        );
      }

      if (order.orderStatus !== 'PENDING_PAYMENT') {
        throw new BusinessException(
          'ORDER_INVALID_TRANSITION',
          'Đơn hàng không còn ở trạng thái chờ thanh toán (đã thanh toán, hết hạn hoặc đã hủy).',
          HttpStatus.CONFLICT,
        );
      }

      if (order.grandTotal < MIN_PAYMENT_AMOUNT_VND) {
        throw new BusinessException(
          'VALIDATION_ERROR',
          'Số tiền thanh toán trực tuyến tối thiểu là 1.000₫.',
          HttpStatus.BAD_REQUEST,
        );
      }

      const now = Date.now();
      const expiresAtMs = order.paymentExpiresAt?.getTime() ?? 0;
      const remainingMs = expiresAtMs - now;
      if (!order.paymentExpiresAt || remainingMs <= 0) {
        throw new BusinessException(
          'PAYMENT_RETRY_NOT_ALLOWED',
          'Phiên giữ kho 15 phút của đơn hàng đã hết hạn. Vui lòng đặt đơn mới.',
          HttpStatus.CONFLICT,
        );
      }

      const payment = await this.ensurePaymentForOrder(order);
      if (payment.status === 'PAID' || payment.status === 'EXPIRED') {
        throw new BusinessException(
          'ORDER_INVALID_TRANSITION',
          'Trạng thái thanh toán hiện tại không thể khởi tạo giao dịch mới.',
          HttpStatus.CONFLICT,
        );
      }

      const existingAttempts = await this.prisma.paymentTransaction.findMany({
        where: { paymentId: payment.id },
        orderBy: { attemptNo: 'desc' },
      });

      // If an active PENDING attempt with a paymentUrl already exists, return it
      const activeAttempt = existingAttempts.find(
        (a) => a.status === 'PENDING' && a.paymentUrl,
      );
      if (activeAttempt) {
        const response: PaymentIntentResponse = {
          payment_id: payment.id,
          order_id: order.id,
          order_code: order.orderCode,
          method: payment.method,
          payment_status: payment.status,
          order_status: order.orderStatus,
          amount: Number(payment.amount),
          currency: payment.currency.trim(),
          attempt_no: activeAttempt.attemptNo,
          app_trans_id: activeAttempt.appTransId,
          payment_url: activeAttempt.paymentUrl,
          qr_code: null,
          expires_at: payment.expiresAt?.toISOString() ?? null,
          remaining_seconds: Math.max(0, Math.floor(remainingMs / 1000)),
        };
        await this.completeIdempotencyKey(
          claim.recordId,
          HttpStatus.OK,
          response,
          'PAYMENT',
          payment.id,
        );
        return { data: response, replayed: false, statusCode: HttpStatus.OK };
      }

      const nextAttemptNo = (existingAttempts[0]?.attemptNo ?? 0) + 1;
      if (nextAttemptNo > MAX_PAYMENT_ATTEMPTS) {
        throw new BusinessException(
          'PAYMENT_RETRY_NOT_ALLOWED',
          'Đơn hàng đã vượt quá số lần khởi tạo thanh toán tối đa (3 lần).',
          HttpStatus.CONFLICT,
        );
      }

      const appTransId = generateAppTransId(order.orderCode, nextAttemptNo);
      const intent = await this.zaloPayAdapter.createPaymentIntent({
        orderId: order.id,
        orderCode: order.orderCode,
        userId,
        appTransId,
        amount: payment.amount,
        description: `Fawn Fashion - Thanh toan don hang ${order.orderCode}`,
        expireDurationSeconds: Math.max(60, Math.floor(remainingMs / 1000)),
        returnUrl: input.return_url,
      });

      await this.prisma.paymentTransaction.create({
        data: {
          id: uuidv7(),
          paymentId: payment.id,
          attemptNo: nextAttemptNo,
          gateway: 'ZALOPAY',
          appTransId,
          idempotencyKey,
          amount: payment.amount,
          status: 'PENDING',
          zpTransToken: intent.zpTransToken,
          paymentUrl: intent.paymentUrl,
          gatewayResponse: intent.rawResponse as Prisma.InputJsonValue,
        },
      });

      const response: PaymentIntentResponse = {
        payment_id: payment.id,
        order_id: order.id,
        order_code: order.orderCode,
        method: payment.method,
        payment_status: payment.status,
        order_status: order.orderStatus,
        amount: Number(payment.amount),
        currency: payment.currency.trim(),
        attempt_no: nextAttemptNo,
        app_trans_id: appTransId,
        payment_url: intent.paymentUrl,
        qr_code: intent.qrCode,
        expires_at: payment.expiresAt?.toISOString() ?? null,
        remaining_seconds: Math.max(0, Math.floor(remainingMs / 1000)),
      };

      await this.completeIdempotencyKey(
        claim.recordId,
        HttpStatus.CREATED,
        response,
        'PAYMENT',
        payment.id,
      );
      return { data: response, replayed: false, statusCode: HttpStatus.CREATED };
    } catch (err) {
      await this.failIdempotencyKey(claim.recordId);
      throw err;
    }
  }

  /**
   * Customer: Query authoritative payment status from DB (UC-07-01 step 9 & Return URL polling).
   * Never trusts Return URL query parameters to mark PAID.
   */
  async getPaymentStatusForCustomer(
    userId: string,
    orderCode: string,
    sync = false,
  ): Promise<PaymentStatusResponse> {
    const order = await this.prisma.order.findFirst({
      where: { orderCode, userId },
    });
    if (!order) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy đơn hàng.',
        HttpStatus.NOT_FOUND,
      );
    }

    let payment = await this.ensurePaymentForOrder(order);
    let transactions = await this.prisma.paymentTransaction.findMany({
      where: { paymentId: payment.id },
      orderBy: { attemptNo: 'desc' },
    });

    // Optional synchronous active query fallback when frontend finishes polling and status is still PENDING
    if (
      sync &&
      payment.method === 'ZALOPAY' &&
      payment.status === 'PENDING' &&
      transactions.length > 0
    ) {
      try {
        await this.reconcilePaymentWithZaloPay(payment.id, null, 'Customer return-url sync');
        const refreshedOrder = await this.prisma.order.findUniqueOrThrow({
          where: { id: order.id },
        });
        Object.assign(order, refreshedOrder);
        payment = await this.prisma.payment.findUniqueOrThrow({
          where: { id: payment.id },
        });
        transactions = await this.prisma.paymentTransaction.findMany({
          where: { paymentId: payment.id },
          orderBy: { attemptNo: 'desc' },
        });
      } catch {
        // Keep DB state if external query fails temporarily
      }
    }

    const remainingMs = payment.expiresAt
      ? Math.max(0, payment.expiresAt.getTime() - Date.now())
      : 0;
    const attemptCount = transactions.length;

    let canRetry = false;
    let retryDisabledReason: string | null = null;

    if (payment.method !== 'ZALOPAY') {
      retryDisabledReason = 'Phương thức thanh toán không hỗ trợ thanh toán lại trực tuyến.';
    } else if (order.orderStatus !== 'PENDING_PAYMENT') {
      retryDisabledReason = 'Đơn hàng không còn ở trạng thái chờ thanh toán.';
    } else if (payment.status === 'PAID') {
      retryDisabledReason = 'Đơn hàng đã được thanh toán.';
    } else if (remainingMs < MIN_RETRY_REMAINING_MS) {
      retryDisabledReason = 'Thời gian giữ kho 15 phút đã hết hoặc còn dưới 60 giây.';
    } else if (attemptCount >= MAX_PAYMENT_ATTEMPTS) {
      retryDisabledReason = 'Đã vượt quá tối đa 3 lần thử thanh toán cho đơn hàng này.';
    } else {
      canRetry = true;
    }

    return {
      payment_id: payment.id,
      order_id: order.id,
      order_code: order.orderCode,
      method: payment.method,
      order_status: order.orderStatus,
      payment_status: payment.status,
      shipment_status: order.shipmentStatus,
      return_status: order.returnStatus,
      amount: Number(payment.amount),
      total_refunded_amount: Number(payment.totalRefundedAmount),
      currency: payment.currency.trim(),
      late_payment_flag: payment.latePaymentFlag,
      overpayment_flag: payment.overpaymentFlag,
      expires_at: payment.expiresAt?.toISOString() ?? null,
      remaining_seconds: Math.floor(remainingMs / 1000),
      paid_at: payment.paidAt?.toISOString() ?? null,
      attempt_count: attemptCount,
      max_attempts: MAX_PAYMENT_ATTEMPTS,
      can_retry: canRetry,
      retry_disabled_reason: retryDisabledReason,
      latest_attempt: transactions[0] ? this.serializeAttempt(transactions[0]) : null,
    };
  }

  /**
   * Customer: Retry payment within the 15-minute reservation window (UC-07-04, BR-07-07, EC-07-04).
   * - Enforces remaining >= 60s, attempt_count < 3, 30s cooldown per order.
   * - Queries previous attempt before creating a new one to prevent double charge.
   */
  async retryPayment(
    userId: string,
    orderCode: string,
    rawIdempotencyKey: string | undefined,
    returnUrl?: string,
  ): Promise<{ data: PaymentIntentResponse; replayed: boolean; statusCode: number }> {
    if (!isValidUuid(rawIdempotencyKey)) {
      throw new BusinessException(
        'IDEMPOTENCY_KEY_REQUIRED',
        'Thiếu header Idempotency-Key hợp lệ (định dạng UUID).',
        HttpStatus.BAD_REQUEST,
      );
    }
    const idempotencyKey = rawIdempotencyKey.trim().toLowerCase();
    const requestHash = hashIdempotencyPayload({
      order_code: orderCode,
      return_url: returnUrl ?? null,
    });

    const claim = await this.claimIdempotencyKey<PaymentIntentResponse>(
      userId,
      RETRY_PAYMENT_ENDPOINT,
      idempotencyKey,
      requestHash,
    );
    if (claim.replayed) {
      return {
        data: claim.data,
        replayed: true,
        statusCode: claim.statusCode,
      };
    }

    try {
      const order = await this.prisma.order.findFirst({
        where: { orderCode, userId },
      });
      if (!order) {
        throw new BusinessException(
          'RESOURCE_NOT_FOUND',
          'Không tìm thấy đơn hàng.',
          HttpStatus.NOT_FOUND,
        );
      }

      if (order.paymentMethod !== 'ZALOPAY' || order.orderStatus !== 'PENDING_PAYMENT') {
        throw new BusinessException(
          'PAYMENT_RETRY_NOT_ALLOWED',
          'Đơn hàng không đủ điều kiện thanh toán lại (đã hủy, hết hạn hoặc đã xác nhận).',
          HttpStatus.CONFLICT,
        );
      }

      const payment = await this.ensurePaymentForOrder(order);
      if (payment.status === 'PAID' || payment.status === 'EXPIRED') {
        throw new BusinessException(
          'PAYMENT_RETRY_NOT_ALLOWED',
          'Đơn hàng đã thanh toán hoặc đã hết hạn.',
          HttpStatus.CONFLICT,
        );
      }

      const preAttempts = await this.prisma.paymentTransaction.findMany({
        where: { paymentId: payment.id },
        orderBy: { attemptNo: 'desc' },
      });
      const preLatest = preAttempts[0];
      if (preLatest) {
        // Verify previous attempt was NOT already paid on ZaloPay (UC-07-04 EF-1)
        const queryResult = await this.zaloPayAdapter.queryPaymentStatus(
          preLatest.appTransId,
        );
        if (queryResult.status === 'PAID' && queryResult.gatewayTransactionId) {
          await this.processVerifiedZaloPayCallback(
            {
              appId: Number(process.env.ZALOPAY_APP_ID ?? 2554),
              appTransId: preLatest.appTransId,
              appUser: userId,
              amount: queryResult.amount ?? payment.amount,
              zpTransId: queryResult.gatewayTransactionId,
              serverTime: new Date(),
            },
            'ACTIVE_QUERY',
          );
          throw new BusinessException(
            'PAYMENT_RETRY_NOT_ALLOWED',
            'Đơn hàng đã được thanh toán thành công ở lần thử trước.',
            HttpStatus.CONFLICT,
          );
        }
      }

      // Atomically lock payment row, validate limits/cooldown, and reserve the next attempt slot
      const reserved = await this.prisma.$transaction(async (tx) => {
        if (typeof tx.$queryRaw === 'function') {
          await tx.$queryRaw`
            SELECT id FROM payments WHERE id = ${payment.id}::uuid FOR UPDATE
          `;
        }

        const freshPayment = await tx.payment.findUniqueOrThrow({
          where: { id: payment.id },
        });
        const freshOrder = await tx.order.findUniqueOrThrow({
          where: { id: order.id },
        });
        if (
          freshOrder.orderStatus !== 'PENDING_PAYMENT' ||
          freshPayment.status === 'PAID' ||
          freshPayment.status === 'EXPIRED'
        ) {
          throw new BusinessException(
            'PAYMENT_RETRY_NOT_ALLOWED',
            'Đơn hàng đã thanh toán, hết hạn hoặc đã hủy.',
            HttpStatus.CONFLICT,
          );
        }

        const remainingMs = freshPayment.expiresAt
          ? freshPayment.expiresAt.getTime() - Date.now()
          : 0;
        if (remainingMs < MIN_RETRY_REMAINING_MS) {
          throw new BusinessException(
            'PAYMENT_RETRY_NOT_ALLOWED',
            'Phiên giữ kho 15 phút đã hết hạn hoặc còn dưới 60 giây. Vui lòng đặt đơn hàng mới.',
            HttpStatus.CONFLICT,
          );
        }

        const attempts = await tx.paymentTransaction.findMany({
          where: { paymentId: freshPayment.id },
          orderBy: { attemptNo: 'desc' },
        });
        if (attempts.length >= MAX_PAYMENT_ATTEMPTS) {
          throw new BusinessException(
            'PAYMENT_RETRY_NOT_ALLOWED',
            'Đơn hàng đã đạt giới hạn tối đa 3 lần thử thanh toán.',
            HttpStatus.CONFLICT,
          );
        }

        const latest = attempts[0];
        if (latest) {
          const elapsedMs = Date.now() - latest.createdAt.getTime();
          if (elapsedMs < RETRY_COOLDOWN_MS && latest.status === 'PENDING') {
            throw new BusinessException(
              'RATE_LIMITED',
              'Vui lòng đợi tối thiểu 30 giây trước khi tạo phiên thanh toán lại.',
              HttpStatus.TOO_MANY_REQUESTS,
            );
          }
          if (latest.status === 'PENDING') {
            await tx.paymentTransaction.update({
              where: { id: latest.id },
              data: { status: 'FAILED', completedAt: new Date() },
            });
          }
        }

        const nextAttemptNo = (latest?.attemptNo ?? 0) + 1;
        const appTransId = generateAppTransId(freshOrder.orderCode, nextAttemptNo);
        const reservedTx = await tx.paymentTransaction.create({
          data: {
            id: uuidv7(),
            paymentId: freshPayment.id,
            attemptNo: nextAttemptNo,
            gateway: 'ZALOPAY',
            appTransId,
            idempotencyKey,
            amount: freshPayment.amount,
            status: 'PENDING',
            zpTransToken: null,
            paymentUrl: null,
          },
        });

        return {
          reservedTxId: reservedTx.id,
          nextAttemptNo,
          appTransId,
          remainingMs,
          freshPayment,
          freshOrder,
        };
      });

      let intent: Awaited<ReturnType<PaymentGatewayAdapter['createPaymentIntent']>>;
      try {
        intent = await this.zaloPayAdapter.createPaymentIntent({
          orderId: reserved.freshOrder.id,
          orderCode: reserved.freshOrder.orderCode,
          userId,
          appTransId: reserved.appTransId,
          amount: reserved.freshPayment.amount,
          description: `Fawn Fashion - Thanh toan lai ${reserved.freshOrder.orderCode} (#${reserved.nextAttemptNo})`,
          expireDurationSeconds: Math.max(60, Math.floor(reserved.remainingMs / 1000)),
          returnUrl,
        });
      } catch (gwErr) {
        await this.prisma.paymentTransaction
          .update({
            where: { id: reserved.reservedTxId },
            data: { status: 'FAILED', completedAt: new Date() },
          })
          .catch(() => undefined);
        throw gwErr;
      }

      await this.prisma.$transaction(async (tx) => {
        await tx.paymentTransaction.update({
          where: { id: reserved.reservedTxId },
          data: {
            zpTransToken: intent.zpTransToken,
            paymentUrl: intent.paymentUrl,
            gatewayResponse: intent.rawResponse as Prisma.InputJsonValue,
          },
        });
        if (reserved.freshPayment.status === 'FAILED') {
          await tx.payment.update({
            where: { id: reserved.freshPayment.id },
            data: { status: 'PENDING' },
          });
          await this.orders.syncOrderPaymentInTx(tx, {
            orderId: reserved.freshOrder.id,
            paymentStatus: 'PENDING',
          });
        }
      });

      const response: PaymentIntentResponse = {
        payment_id: reserved.freshPayment.id,
        order_id: reserved.freshOrder.id,
        order_code: reserved.freshOrder.orderCode,
        method: reserved.freshPayment.method,
        payment_status: 'PENDING',
        order_status: reserved.freshOrder.orderStatus,
        amount: Number(reserved.freshPayment.amount),
        currency: reserved.freshPayment.currency.trim(),
        attempt_no: reserved.nextAttemptNo,
        app_trans_id: reserved.appTransId,
        payment_url: intent.paymentUrl,
        qr_code: intent.qrCode,
        expires_at: reserved.freshPayment.expiresAt?.toISOString() ?? null,
        remaining_seconds: Math.max(0, Math.floor(reserved.remainingMs / 1000)),
      };

      await this.completeIdempotencyKey(
        claim.recordId,
        HttpStatus.CREATED,
        response,
        'PAYMENT',
        payment.id,
      );
      return { data: response, replayed: false, statusCode: HttpStatus.CREATED };
    } catch (err) {
      await this.failIdempotencyKey(claim.recordId);
      throw err;
    }
  }

  /**
   * Public Webhook handler for POST /api/v1/webhooks/zalopay (NO JWT guard).
   * 1. Logs raw webhook (redacted) to payment_webhook_logs.
   * 2. Verifies HMAC-SHA256(data, key2) using constant-time comparison.
   * 3. Rejects invalid MAC with HTTP 403 & `{ return_code: -1, return_message: "mac not equal" }`.
   * 4. Processes callback atomically & idempotently.
   */
  async handleZaloPayWebhook(
    body: { data: string; mac: string; type?: number },
    headers: Record<string, string | string[] | undefined>,
  ): Promise<ZaloPayWebhookResult> {
    const safeHeaders = sanitizeWebhookHeaders(headers);
    const sanitizedPayload = redactSensitivePayload({
      type: body.type ?? 1,
      data_length: typeof body.data === 'string' ? body.data.length : 0,
      has_mac: Boolean(body.mac),
    }) as Prisma.InputJsonValue;

    const isSignatureValid = this.zaloPayAdapter.verifyCallbackSignature(
      body.data,
      body.mac,
    );

    if (!isSignatureValid) {
      this.logger.warn('Rejected ZaloPay webhook with invalid HMAC-SHA256 MAC.');
      await this.prisma.paymentWebhookLog
        .create({
          data: {
            gateway: 'ZALOPAY',
            signatureValid: false,
            duplicateIgnored: false,
            httpStatusReturned: HttpStatus.OK,
            rawPayload: sanitizedPayload,
            headers: safeHeaders as Prisma.InputJsonValue,
            errorMessage: 'mac not equal',
          },
        })
        .catch(() => undefined);

      // Per docs/api_spec.md §676: ZaloPay expects HTTP 200 with return_code: -1 on invalid MAC
      return {
        httpStatus: HttpStatus.OK,
        body: {
          return_code: -1,
          return_message: 'mac not equal',
        },
      };
    }

    let parsed: ParsedZaloPayCallback;
    try {
      parsed = this.zaloPayAdapter.parseCallbackPayload(body.data);
    } catch {
      await this.prisma.paymentWebhookLog
        .create({
          data: {
            gateway: 'ZALOPAY',
            signatureValid: true,
            duplicateIgnored: false,
            httpStatusReturned: HttpStatus.BAD_REQUEST,
            rawPayload: sanitizedPayload,
            headers: safeHeaders as Prisma.InputJsonValue,
            errorMessage: 'invalid callback payload',
          },
        })
        .catch(() => undefined);

      return {
        httpStatus: HttpStatus.BAD_REQUEST,
        body: {
          return_code: -1,
          return_message: 'invalid data',
        },
      };
    }

    const logEntry = await this.prisma.paymentWebhookLog
      .create({
        data: {
          gateway: 'ZALOPAY',
          appTransId: parsed.appTransId,
          gatewayTransactionId: parsed.zpTransId,
          signatureValid: true,
          duplicateIgnored: false,
          rawPayload: redactSensitivePayload({
            app_id: parsed.appId,
            app_trans_id: parsed.appTransId,
            amount: Number(parsed.amount),
            zp_trans_id: parsed.zpTransId,
            server_time: parsed.serverTime.toISOString(),
            channel: parsed.channel ?? null,
          }) as Prisma.InputJsonValue,
          headers: safeHeaders as Prisma.InputJsonValue,
        },
      })
      .catch(() => null);

    try {
      const outcome = await this.processVerifiedZaloPayCallback(
        parsed,
        'WEBHOOK',
        logEntry?.id,
      );

      if (logEntry) {
        await this.prisma.paymentWebhookLog
          .update({
            where: { id: logEntry.id },
            data: {
              duplicateIgnored: outcome.outcome === 'DUPLICATE',
              httpStatusReturned: HttpStatus.OK,
            },
          })
          .catch(() => undefined);
      }

      return {
        httpStatus: HttpStatus.OK,
        body: {
          return_code: outcome.returnCode,
          return_message: outcome.returnMessage,
        },
      };
    } catch (err) {
      const message =
        err instanceof Error ? err.message.slice(0, 450) : 'temporary error';
      if (logEntry) {
        await this.prisma.paymentWebhookLog
          .update({
            where: { id: logEntry.id },
            data: {
              httpStatusReturned: HttpStatus.OK,
              errorMessage: message,
            },
          })
          .catch(() => undefined);
      }
      return {
        httpStatus: HttpStatus.OK,
        body: {
          return_code: 0,
          return_message: 'temporary error',
        },
      };
    }
  }

  /**
   * Core atomic & idempotent settlement processor shared by:
   * - Real ZaloPay Webhook (`UC-07-02`)
   * - Active Query Job (`UC-07-03`)
   * - Admin Manual Reconcile (`POST /admin/payments/:id/reconcile-zalopay`)
   * - Non-prod Webhook Simulation (`POST /admin/webhooks/zalopay/simulate`)
   */
  async processVerifiedZaloPayCallback(
    parsed: ParsedZaloPayCallback,
    source: PaymentSource,
    webhookLogId?: bigint,
  ): Promise<{
    outcome:
      | 'PAID'
      | 'DUPLICATE'
      | 'AMOUNT_MISMATCH'
      | 'LATE_PAYMENT'
      | 'OVERPAYMENT'
      | 'NOT_FOUND';
    returnCode: number;
    returnMessage: string;
    paymentId?: string;
    orderId?: string;
    orderCode?: string;
  }> {
    const postCommitEvent: {
      value: {
        paymentId: string;
        orderId: string;
        orderCode: string;
        userId: string;
        amount: number;
      } | null;
    } = { value: null };

    const result = await this.prisma.$transaction(async (tx) => {
      const txRow = await tx.paymentTransaction.findUnique({
        where: { appTransId: parsed.appTransId },
      });
      if (!txRow) {
        return {
          outcome: 'NOT_FOUND' as const,
          returnCode: 1,
          returnMessage: 'transaction not found',
        };
      }

      // Row-level lock on payments to serialize concurrent webhooks & active queries (EC-07-01)
      if (typeof tx.$queryRaw === 'function') {
        await tx.$queryRaw`
          SELECT id FROM payments WHERE id = ${txRow.paymentId}::uuid FOR UPDATE
        `;
      }

      const payment = await tx.payment.findUniqueOrThrow({
        where: { id: txRow.paymentId },
      });
      const order = await tx.order.findUniqueOrThrow({
        where: { id: payment.orderId },
      });
      const allTxs = await tx.paymentTransaction.findMany({
        where: { paymentId: payment.id },
      });
      const currentTx = allTxs.find((t) => t.id === txRow.id) ?? txRow;

      // 1. Idempotency check: same zp_trans_id already settled (AC-07-01)
      const duplicateByGatewayId = allTxs.some(
        (t) =>
          t.gatewayTransactionId === parsed.zpTransId &&
          t.status === 'SUCCEEDED',
      );
      if (duplicateByGatewayId) {
        if (webhookLogId !== undefined) {
          await tx.paymentWebhookLog
            .update({
              where: { id: webhookLogId },
              data: { duplicateIgnored: true },
            })
            .catch(() => undefined);
        }
        return {
          outcome: 'DUPLICATE' as const,
          returnCode: 1,
          returnMessage: 'already processed',
          paymentId: payment.id,
          orderId: order.id,
          orderCode: order.orderCode,
        };
      }

      // 2. Double Charge / Overpayment on a second app_trans_id (EC-07-05)
      if (payment.status === 'PAID') {
        await tx.paymentTransaction.update({
          where: { id: currentTx.id },
          data: {
            status: 'SUCCEEDED',
            gatewayTransactionId: parsed.zpTransId,
            source,
            completedAt: parsed.serverTime,
          },
        });
        await tx.payment.update({
          where: { id: payment.id },
          data: {
            overpaymentFlag: true,
            reconciliationStatus: 'DISCREPANCY',
            reconciliationNote: `Double charge detected on ${parsed.appTransId} (zp_trans_id=${parsed.zpTransId})`,
          },
        });
        return {
          outcome: 'OVERPAYMENT' as const,
          returnCode: 1,
          returnMessage: 'overpayment flagged',
          paymentId: payment.id,
          orderId: order.id,
          orderCode: order.orderCode,
        };
      }

      // 3. Amount Integrity Check (BR-07-06)
      if (parsed.amount !== payment.amount) {
        await tx.payment.update({
          where: { id: payment.id },
          data: {
            reconciliationStatus: 'DISCREPANCY',
            reconciliationNote: `Amount mismatch: expected=${payment.amount.toString()} actual=${parsed.amount.toString()}`,
          },
        });
        return {
          outcome: 'AMOUNT_MISMATCH' as const,
          returnCode: 1,
          returnMessage: 'amount discrepancy flagged',
          paymentId: payment.id,
          orderId: order.id,
          orderCode: order.orderCode,
        };
      }

      // 4. Late Payment after EXPIRED / CANCELLED (BR-07-08, TC-EDGE-04):
      // NEVER reopen cancelled order or alter released inventory! Flag REFUND_PENDING.
      if (
        order.orderStatus === 'CANCELLED' ||
        payment.status === 'EXPIRED'
      ) {
        await tx.paymentTransaction.update({
          where: { id: currentTx.id },
          data: {
            status: 'SUCCEEDED',
            gatewayTransactionId: parsed.zpTransId,
            source,
            completedAt: parsed.serverTime,
          },
        });
        await tx.payment.update({
          where: { id: payment.id },
          data: {
            status: 'REFUND_PENDING',
            latePaymentFlag: true,
            reconciliationStatus: 'DISCREPANCY',
            reconciliationNote: `Late payment received after order ${order.orderStatus} (zp_trans_id=${parsed.zpTransId})`,
            paidAt: parsed.serverTime,
          },
        });
        await this.orders.syncOrderPaymentInTx(tx, {
          orderId: order.id,
          paymentStatus: 'REFUND_PENDING',
          historyEntries: [
            {
              orderId: order.id,
              axis: 'PAYMENT',
              fromStatus: payment.status,
              toStatus: 'REFUND_PENDING',
              actorType: source === 'WEBHOOK' ? 'WEBHOOK' : 'SYSTEM',
              actorId: null,
              reason: 'Thanh toán trễ sau khi đơn đã hết hạn/hủy — chuyển chờ hoàn tiền',
            },
          ],
        });

        return {
          outcome: 'LATE_PAYMENT' as const,
          returnCode: 1,
          returnMessage: 'late payment recorded for refund',
          paymentId: payment.id,
          orderId: order.id,
          orderCode: order.orderCode,
        };
      }

      // 5. Happy Path: Settle PAID + Confirm Order + Confirm Inventory Reservation
      await tx.paymentTransaction.update({
        where: { id: currentTx.id },
        data: {
          status: 'SUCCEEDED',
          gatewayTransactionId: parsed.zpTransId,
          source,
          completedAt: parsed.serverTime,
        },
      });

      await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: 'PAID',
          paidAt: parsed.serverTime,
          reconciliationStatus: 'UNRECONCILED',
        },
      });

      const nextOrderStatus =
        order.orderStatus === 'PENDING_PAYMENT'
          ? 'CONFIRMED'
          : order.orderStatus;

      // Confirm stock reservation (ACTIVE -> CONFIRMED, clears 15-min expiry)
      await this.inventory.confirmReservation(order.id, tx);

      const historyEntries: Prisma.OrderStatusHistoryCreateManyInput[] = [
        {
          orderId: order.id,
          axis: 'PAYMENT',
          fromStatus: payment.status,
          toStatus: 'PAID',
          actorType: source === 'WEBHOOK' ? 'WEBHOOK' : 'SYSTEM',
          actorId: null,
          reason: `Xác nhận thanh toán ZaloPay (${source})`,
        },
      ];
      if (nextOrderStatus !== order.orderStatus) {
        historyEntries.push({
          orderId: order.id,
          axis: 'ORDER',
          fromStatus: order.orderStatus,
          toStatus: nextOrderStatus,
          actorType: source === 'WEBHOOK' ? 'WEBHOOK' : 'SYSTEM',
          actorId: null,
          reason: `Tự động xác nhận đơn sau khi thanh toán thành công (${source})`,
        });
      }
      await this.orders.syncOrderPaymentInTx(tx, {
        orderId: order.id,
        paymentStatus: 'PAID',
        nextOrderStatus,
        confirmedAt: order.confirmedAt ?? new Date(),
        historyEntries,
      });

      postCommitEvent.value = {
        paymentId: payment.id,
        orderId: order.id,
        orderCode: order.orderCode,
        userId: order.userId,
        amount: Number(payment.amount),
      };

      return {
        outcome: 'PAID' as const,
        returnCode: 1,
        returnMessage: 'success',
        paymentId: payment.id,
        orderId: order.id,
        orderCode: order.orderCode,
      };
    });

    // Post-commit notification event (only fired ONCE on first PAID transition)
    if (postCommitEvent.value) {
      const ev = postCommitEvent.value;
      await this.jobQueue
        ?.enqueue({
          jobType: PAYMENT_SUCCEEDED_JOB_TYPE,
          dedupeKey: `payment_succeeded:${ev.paymentId}`,
          payload: {
            payment_id: ev.paymentId,
            order_id: ev.orderId,
            order_code: ev.orderCode,
            user_id: ev.userId,
            amount: ev.amount,
          },
        })
        .catch(() => undefined);
    }

    return result;
  }

  /**
   * Admin / Active Query: Reconcile a single ZaloPay payment by querying the gateway (ADR-0003).
   */
  async reconcilePaymentWithZaloPay(
    paymentId: string,
    actorId: string | null,
    note?: string,
    actorRole?: string,
  ): Promise<ReconcilePaymentResult> {
    const payment = await this.prisma.payment.findUnique({
      where: { id: paymentId },
      include: {
        order: true,
        transactions: { orderBy: { attemptNo: 'desc' } },
      },
    });
    if (!payment) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy giao dịch thanh toán.',
        HttpStatus.NOT_FOUND,
      );
    }
    if (payment.method !== 'ZALOPAY') {
      throw new BusinessException(
        'ORDER_INVALID_TRANSITION',
        'Chỉ hỗ trợ đối soát ZaloPay cho giao dịch phương thức ZALOPAY.',
        HttpStatus.CONFLICT,
      );
    }
    if (payment.transactions.length === 0) {
      throw new BusinessException(
        'ORDER_INVALID_TRANSITION',
        'Chưa có phiên giao dịch ZaloPay nào được khởi tạo cho đơn hàng này.',
        HttpStatus.CONFLICT,
      );
    }

    // Scan all unsettled attempts (PENDING/FAILED) so an earlier paid attempt after retry is never missed
    const unsettledAttempts = payment.transactions.filter(
      (t) => t.status === 'PENDING' || t.status === 'FAILED',
    );
    const attemptsToQuery =
      unsettledAttempts.length > 0 ? unsettledAttempts : [payment.transactions[0]];

    let gatewayStatus: 'PAID' | 'PENDING' | 'FAILED' = 'PENDING';
    let outcome = 'PENDING';
    let sawPending = false;
    let sawFailed = false;

    for (const attempt of attemptsToQuery) {
      const queryResult = await this.zaloPayAdapter.queryPaymentStatus(
        attempt.appTransId,
      );

      await this.prisma.paymentTransaction.update({
        where: { id: attempt.id },
        data: {
          queryRetryCount: { increment: 1 },
          gatewayResponse: queryResult.rawResponse as Prisma.InputJsonValue,
        },
      });

      if (queryResult.status === 'PAID' && queryResult.gatewayTransactionId) {
        gatewayStatus = 'PAID';
        const settled = await this.processVerifiedZaloPayCallback(
          {
            appId: Number(process.env.ZALOPAY_APP_ID ?? 2554),
            appTransId: attempt.appTransId,
            appUser: payment.order.userId,
            amount: queryResult.amount ?? payment.amount,
            zpTransId: queryResult.gatewayTransactionId,
            serverTime: new Date(),
          },
          actorId ? 'MANUAL_RECONCILE' : 'ACTIVE_QUERY',
        );
        outcome = settled.outcome;
        break;
      } else if (queryResult.status === 'FAILED') {
        sawFailed = true;
        if (attempt.status === 'PENDING') {
          await this.prisma.paymentTransaction.update({
            where: { id: attempt.id },
            data: {
              status: 'FAILED',
              source: actorId ? 'MANUAL_RECONCILE' : 'ACTIVE_QUERY',
              completedAt: new Date(),
            },
          });
        }
      } else {
        sawPending = true;
      }
    }

    if (gatewayStatus !== 'PAID' && sawFailed && !sawPending) {
      gatewayStatus = 'FAILED';
      outcome = 'FAILED';
      if (payment.status === 'PENDING') {
        await this.prisma.$transaction(async (tx) => {
          await tx.payment.update({
            where: { id: payment.id },
            data: { status: 'FAILED' },
          });
          await this.orders.syncOrderPaymentInTx(tx, {
            orderId: payment.orderId,
            paymentStatus: 'FAILED',
          });
        });

        await this.jobQueue
          ?.enqueue({
            jobType: PAYMENT_FAILED_JOB_TYPE,
            dedupeKey: `payment.failed:${payment.id}`,
            payload: {
              payment_id: payment.id,
              order_id: payment.orderId,
              order_code: payment.order.orderCode,
              user_id: payment.order.userId,
              reason: 'Giao dịch thanh toán ZaloPay thất bại',
            },
          })
          .catch(() => undefined);
      }
    }

    if (actorId && note?.trim()) {
      await this.prisma.payment.update({
        where: { id: payment.id },
        data: {
          reconciliationNote: sanitizePlainText(note),
          reconciledBy: actorId,
          reconciledAt: new Date(),
        },
      });
    }

    if (actorId) {
      this.recordAdminAudit(
        'PAYMENT_RECONCILE_ZALOPAY',
        actorId,
        payment.id,
        {
          order_code: payment.order.orderCode,
          gateway_status: gatewayStatus,
          outcome,
          note: sanitizePlainText(note),
        },
        actorRole,
      );
    }

    const reloaded = await this.prisma.payment.findUniqueOrThrow({
      where: { id: payment.id },
      include: {
        order: true,
        transactions: { orderBy: { attemptNo: 'desc' } },
      },
    });

    return {
      payment: this.serializeAdminPayment(reloaded),
      gateway_status: gatewayStatus,
      outcome,
    };
  }

  /** Best-effort Active Query batch job for PENDING ZaloPay transactions older than 3 minutes (UC-07-03). */
  async reconcilePendingPaymentsBatch(limit = 50): Promise<{
    scanned: number;
    settled: number;
    failed: number;
  }> {
    const cutoff = new Date(Date.now() - ACTIVE_QUERY_MIN_AGE_MS);
    const pendingPayments = await this.prisma.payment.findMany({
      where: {
        method: 'ZALOPAY',
        status: 'PENDING',
        createdAt: { lte: cutoff },
      },
      take: Math.min(100, Math.max(1, limit)),
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });

    let settled = 0;
    let failed = 0;
    for (const p of pendingPayments) {
      try {
        const res = await this.reconcilePaymentWithZaloPay(p.id, null);
        if (res.outcome === 'PAID' || res.outcome === 'LATE_PAYMENT') settled += 1;
        else if (res.outcome === 'FAILED') failed += 1;
      } catch {
        // Individual gateway error should not abort batch
      }
    }

    return { scanned: pendingPayments.length, settled, failed };
  }

  /** Admin: Confirm COD collection (UNPAID -> PAID) when order is DELIVERED (FR-07-11). */
  async confirmCodPayment(
    paymentId: string,
    actorId: string,
    note?: string,
    actorRole?: string,
  ): Promise<AdminPaymentResponse> {
    return this.prisma.$transaction(async (tx) => {
      const payment = await tx.payment.findUnique({
        where: { id: paymentId },
        include: {
          order: true,
          transactions: { orderBy: { attemptNo: 'desc' } },
        },
      });
      if (!payment) {
        throw new BusinessException(
          'RESOURCE_NOT_FOUND',
          'Không tìm thấy giao dịch thanh toán.',
          HttpStatus.NOT_FOUND,
        );
      }
      if (payment.method !== 'COD') {
        throw new BusinessException(
          'ORDER_INVALID_TRANSITION',
          'Chỉ áp dụng xác nhận thu tiền cho phương thức COD.',
          HttpStatus.CONFLICT,
        );
      }
      if (payment.status === 'PAID') {
        return this.serializeAdminPayment(payment);
      }
      if (
        payment.order.orderStatus !== 'DELIVERED' &&
        payment.order.orderStatus !== 'COMPLETED'
      ) {
        throw new BusinessException(
          'ORDER_INVALID_TRANSITION',
          'Chỉ có thể xác nhận thu tiền COD khi đơn hàng đã giao thành công.',
          HttpStatus.CONFLICT,
        );
      }

      const now = new Date();
      await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: 'PAID',
          codCollected: true,
          paidAt: now,
          reconciledBy: actorId,
          reconciledAt: now,
          reconciliationNote: sanitizePlainText(note) ?? 'Admin xác nhận đã thu COD',
        },
      });
      await this.orders.syncOrderPaymentInTx(tx, {
        orderId: payment.orderId,
        paymentStatus: 'PAID',
        historyEntries: [
          {
            orderId: payment.orderId,
            axis: 'PAYMENT',
            fromStatus: payment.status,
            toStatus: 'PAID',
            actorType: 'STAFF',
            actorId,
            reason: sanitizePlainText(note) ?? 'Admin xác nhận đã thu COD',
          },
        ],
      });

      this.recordAdminAudit(
        'PAYMENT_CONFIRM_COD',
        actorId,
        payment.id,
        {
          order_code: payment.order.orderCode,
          amount: Number(payment.amount),
          note: sanitizePlainText(note),
        },
        actorRole,
      );

      const reloaded = await tx.payment.findUniqueOrThrow({
        where: { id: payment.id },
        include: {
          order: true,
          transactions: { orderBy: { attemptNo: 'desc' } },
        },
      });
      return this.serializeAdminPayment(reloaded);
    });
  }

  /** Admin: Batch update reconciliation status (UC-07-07). */
  async batchUpdateReconciliation(
    input: {
      payment_ids: string[];
      reconciliation_status: ReconciliationStatus;
      batch_note?: string;
    },
    actorId: string,
    actorRole?: string,
  ): Promise<{ updated_count: number }> {
    const uniqueIds = Array.from(new Set(input.payment_ids));
    const result = await this.prisma.payment.updateMany({
      where: { id: { in: uniqueIds } },
      data: {
        reconciliationStatus: input.reconciliation_status,
        reconciliationNote: sanitizePlainText(input.batch_note),
        reconciledBy: actorId,
        reconciledAt: new Date(),
      },
    });
    this.recordAdminAudit(
      'PAYMENT_BATCH_RECONCILE',
      actorId,
      uniqueIds.join(','),
      {
        updated_count: result.count,
        reconciliation_status: input.reconciliation_status,
        batch_note: sanitizePlainText(input.batch_note),
      },
      actorRole,
    );
    return { updated_count: result.count };
  }

  /** Admin: Paginated payment list + summary totals (UC-07-07). */
  async listAdminPayments(query: {
    page?: number;
    limit?: number;
    method?: string;
    status?: PaymentStatus;
    reconciliation_status?: ReconciliationStatus;
  }): Promise<{
    items: AdminPaymentResponse[];
    meta: PaginationMeta;
  }> {
    const page = Math.max(1, Number.isFinite(query.page) ? Math.floor(query.page!) : 1);
    const limit = Math.min(
      100,
      Math.max(1, Number.isFinite(query.limit) ? Math.floor(query.limit!) : 20),
    );
    const where: Prisma.PaymentWhereInput = {
      ...(query.method ? { method: query.method.toUpperCase() } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.reconciliation_status
        ? { reconciliationStatus: query.reconciliation_status }
        : {}),
    };

    const [total, rows] = await Promise.all([
      this.prisma.payment.count({ where }),
      this.prisma.payment.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
        include: {
          order: true,
          transactions: { orderBy: { attemptNo: 'desc' } },
        },
      }),
    ]);

    return {
      items: rows.map((r) => this.serializeAdminPayment(r)),
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  /**
   * Admin: Create full or partial refund via ZaloPay API or Manual Bank Transfer (UC-07-06, AC-07-05).
   */
  async createRefund(
    actorId: string,
    rawIdempotencyKey: string | undefined,
    input: CreateRefundInput,
    actorRole?: string,
  ): Promise<{ data: RefundResponse; replayed: boolean; statusCode: number }> {
    if (!isValidUuid(rawIdempotencyKey)) {
      throw new BusinessException(
        'IDEMPOTENCY_KEY_REQUIRED',
        'Thiếu header Idempotency-Key hợp lệ (định dạng UUID).',
        HttpStatus.BAD_REQUEST,
      );
    }
    const idempotencyKey = rawIdempotencyKey.trim().toLowerCase();
    const requestHash = hashIdempotencyPayload({
      payment_id: input.payment_id,
      return_request_id: input.return_request_id ?? null,
      refund_amount: input.refund_amount,
      channel: input.channel,
      reason: input.reason.trim(),
      bank_transfer_ref: input.bank_transfer_ref ?? null,
    });

    const claim = await this.claimIdempotencyKey<RefundResponse>(
      actorId,
      CREATE_REFUND_ENDPOINT,
      idempotencyKey,
      requestHash,
    );
    if (claim.replayed) {
      return {
        data: claim.data,
        replayed: true,
        statusCode: claim.statusCode,
      };
    }

    try {
      const refundAmount = BigInt(input.refund_amount);
      if (refundAmount < MIN_PAYMENT_AMOUNT_VND) {
        throw new BusinessException(
          'VALIDATION_ERROR',
          'Số tiền hoàn phải tối thiểu 1.000₫.',
          HttpStatus.BAD_REQUEST,
        );
      }

      if (input.channel === 'MANUAL_BANK_TRANSFER') {
        if (!input.bank_transfer_ref?.trim() || !input.refund_proof_url?.trim()) {
          throw new BusinessException(
            'VALIDATION_ERROR',
            'Hoàn tiền thủ công bắt buộc có mã giao dịch ngân hàng và URL ảnh chứng từ.',
            HttpStatus.BAD_REQUEST,
          );
        }
      }

      // Phase 1: Lock payment row (FOR UPDATE) & reserve refundable amount as REFUND_PENDING
      // Prevents concurrent requests with different Idempotency-Keys from over-refunding.
      const reserved = await this.prisma.$transaction(async (tx) => {
        if (typeof tx.$queryRaw === 'function') {
          await tx.$queryRaw`
            SELECT id FROM payments WHERE id = ${input.payment_id}::uuid FOR UPDATE
          `;
        }

        const payment = await tx.payment.findUnique({
          where: { id: input.payment_id },
          include: {
            order: true,
            transactions: { orderBy: { attemptNo: 'desc' } },
            refunds: true,
          },
        });
        if (!payment) {
          throw new BusinessException(
            'RESOURCE_NOT_FOUND',
            'Không tìm thấy giao dịch thanh toán.',
            HttpStatus.NOT_FOUND,
          );
        }

        const refundableStatuses: PaymentStatus[] = [
          'PAID',
          'PARTIALLY_REFUNDED',
          'REFUND_PENDING',
        ];
        if (!refundableStatuses.includes(payment.status)) {
          throw new BusinessException(
            'ORDER_INVALID_TRANSITION',
            'Chỉ có thể hoàn tiền cho giao dịch đã thanh toán hoặc đang chờ hoàn tiền.',
            HttpStatus.CONFLICT,
          );
        }

        const inFlightAmount = payment.refunds
          .filter((r) => r.status === 'REFUND_PENDING')
          .reduce((sum, r) => sum + r.amount, 0n);
        const remainingRefundable =
          payment.amount - payment.totalRefundedAmount - inFlightAmount;
        if (refundAmount > remainingRefundable) {
          throw new BusinessException(
            'REFUND_AMOUNT_EXCEEDED',
            `Số tiền hoàn vượt quá số tiền có thể hoàn (${Number(remainingRefundable)}₫).`,
            HttpStatus.BAD_REQUEST,
          );
        }

        let succeededGatewayTxId: string | null = null;
        if (input.channel === 'ZALOPAY_API') {
          const succeededTx = payment.transactions.find(
            (t) => t.status === 'SUCCEEDED' && t.gatewayTransactionId,
          );
          if (!succeededTx?.gatewayTransactionId) {
            throw new BusinessException(
              'ORDER_INVALID_TRANSITION',
              'Không tìm thấy mã giao dịch ZaloPay gốc để hoàn tự động; vui lòng dùng chuyển khoản thủ công.',
              HttpStatus.CONFLICT,
            );
          }
          succeededGatewayTxId = succeededTx.gatewayTransactionId;
        }

        const pendingRefund = await tx.refund.create({
          data: {
            id: uuidv7(),
            paymentId: payment.id,
            returnRequestId: input.return_request_id ?? null,
            idempotencyKey,
            channel: input.channel,
            amount: refundAmount,
            status: 'REFUND_PENDING',
            reason: sanitizePlainText(input.reason) ?? input.reason.trim(),
            gatewayRefundId: null,
            bankTransferRef: input.bank_transfer_ref?.trim() ?? null,
            refundProofUrl: input.refund_proof_url?.trim() ?? null,
            processedBy: actorId,
            refundedAt: null,
          },
        });

        return {
          refundId: pendingRefund.id,
          paymentId: payment.id,
          orderId: payment.orderId,
          succeededGatewayTxId,
        };
      });

      // Phase 2: External gateway call outside DB lock
      let refundStatus: RefundStatus = 'SUCCEEDED';
      let gatewayRefundId: string | null = null;

      if (input.channel === 'ZALOPAY_API') {
        try {
          const mRefundId = generateMerchantRefundId();
          const gwRes = await this.zaloPayAdapter.createRefund({
            mRefundId,
            zpTransId: reserved.succeededGatewayTxId!,
            amount: refundAmount,
            description: sanitizePlainText(input.reason) ?? 'Hoan tien don hang',
          });
          refundStatus = gwRes.status;
          gatewayRefundId = gwRes.gatewayRefundId;
        } catch (gwErr) {
          await this.prisma.refund
            .update({
              where: { id: reserved.refundId },
              data: { status: 'FAILED' },
            })
            .catch(() => undefined);
          throw gwErr;
        }
      }

      // Phase 3: Finalize refund & payment totals under FOR UPDATE lock
      const finalizedRefund = await this.prisma.$transaction(async (tx) => {
        if (typeof tx.$queryRaw === 'function') {
          await tx.$queryRaw`
            SELECT id FROM payments WHERE id = ${reserved.paymentId}::uuid FOR UPDATE
          `;
        }

        const freshPayment = await tx.payment.findUniqueOrThrow({
          where: { id: reserved.paymentId },
        });
        const now = new Date();
        const refund = await tx.refund.update({
          where: { id: reserved.refundId },
          data: {
            status: refundStatus,
            gatewayRefundId,
            refundedAt: refundStatus === 'SUCCEEDED' ? now : null,
          },
        });

        let nextPaymentStatus: PaymentStatus = freshPayment.status;
        let nextTotalRefunded = freshPayment.totalRefundedAmount;

        if (refundStatus === 'SUCCEEDED') {
          nextTotalRefunded = freshPayment.totalRefundedAmount + refundAmount;
          nextPaymentStatus =
            nextTotalRefunded >= freshPayment.amount
              ? 'REFUNDED'
              : 'PARTIALLY_REFUNDED';
        } else if (refundStatus === 'REFUND_PENDING') {
          nextPaymentStatus = 'REFUND_PENDING';
        }

        await tx.payment.update({
          where: { id: freshPayment.id },
          data: {
            totalRefundedAmount: nextTotalRefunded,
            status: nextPaymentStatus,
          },
        });
        await this.orders.syncOrderPaymentInTx(tx, {
          orderId: reserved.orderId,
          paymentStatus: nextPaymentStatus,
          historyEntries:
            nextPaymentStatus !== freshPayment.status
              ? [
                  {
                    orderId: reserved.orderId,
                    axis: 'PAYMENT',
                    fromStatus: freshPayment.status,
                    toStatus: nextPaymentStatus,
                    actorType: 'STAFF',
                    actorId,
                    reason: `Hoàn tiền ${Number(refundAmount)}₫ (${input.channel})`,
                  },
                ]
              : [],
        });

        if (refundStatus === 'SUCCEEDED' && input.return_request_id) {
          await this.orders.syncOrderReturnInTx(tx, {
            orderId: reserved.orderId,
            returnStatus: 'REFUNDED',
            returnRequestId: input.return_request_id,
            actorType: 'STAFF',
            actorId,
            reason: `Hoàn tiền yêu cầu trả hàng thành công (${Number(refundAmount)}₫)`,
          });
        }

        return refund;
      });

      this.recordAdminAudit(
        'PAYMENT_CREATE_REFUND',
        actorId,
        finalizedRefund.id,
        {
          payment_id: reserved.paymentId,
          channel: input.channel,
          refund_amount: Number(refundAmount),
          status: finalizedRefund.status,
        },
        actorRole,
      );

      if (
        finalizedRefund.status === 'SUCCEEDED' &&
        this.jobQueue &&
        typeof this.prisma.order?.findUnique === 'function'
      ) {
        const orderMeta = await this.prisma.order
          .findUnique({
            where: { id: reserved.orderId },
            select: { orderCode: true, userId: true },
          })
          .catch(() => null);
        if (orderMeta) {
          await this.jobQueue
            .enqueue({
              jobType: PAYMENT_REFUNDED_JOB_TYPE,
              dedupeKey: `payment.refunded:${finalizedRefund.id}`,
              priority: 2,
              payload: {
                refund_id: finalizedRefund.id,
                payment_id: reserved.paymentId,
                order_id: reserved.orderId,
                order_code: orderMeta.orderCode,
                user_id: orderMeta.userId,
                amount: Number(refundAmount),
                channel: input.channel,
              },
            })
            .catch(() => undefined);
        }
      }

      const response = this.serializeRefund(finalizedRefund);
      await this.completeIdempotencyKey(
        claim.recordId,
        HttpStatus.CREATED,
        response,
        'REFUND',
        finalizedRefund.id,
      );
      return { data: response, replayed: false, statusCode: HttpStatus.CREATED };
    } catch (err) {
      await this.failIdempotencyKey(claim.recordId);
      throw err;
    }
  }

  /**
   * Non-prod Webhook Simulation (security_spec.md §5.3).
   * Runs through the exact same `processVerifiedZaloPayCallback` code path.
   */
  async simulateZaloPayWebhook(
    actorId: string,
    simSecretHeader: string | undefined,
    input: SimulateZaloPayWebhookInput,
    actorRole?: string,
  ) {
    if (isProductionEnvironment() || !isWebhookSimulationEnabled()) {
      throw new BusinessException(
        'AUTH_FORBIDDEN',
        'Endpoint mô phỏng webhook bị vô hiệu hóa ở môi trường hiện tại.',
        HttpStatus.FORBIDDEN,
      );
    }

    const configuredSecret = process.env.WEBHOOK_SIMULATION_SECRET?.trim();
    if (
      !configuredSecret ||
      !simSecretHeader ||
      !safeStringEqual(configuredSecret, simSecretHeader.trim())
    ) {
      throw new BusinessException(
        'AUTH_FORBIDDEN',
        'Thiếu hoặc sai header bí mật mô phỏng webhook.',
        HttpStatus.FORBIDDEN,
      );
    }

    const zpTransId =
      input.zp_trans_id?.trim() || `sim_zp_${Date.now()}_${Math.floor(Math.random() * 1000)}`;

    const result = await this.processVerifiedZaloPayCallback(
      {
        appId: Number(process.env.ZALOPAY_APP_ID ?? 2554),
        appTransId: input.app_trans_id,
        appUser: actorId,
        amount: BigInt(input.amount),
        zpTransId,
        serverTime: new Date(),
      },
      'WEBHOOK_SIMULATION',
    );

    this.recordAdminAudit(
      'WEBHOOK_ZALOPAY_SIMULATE',
      actorId,
      input.app_trans_id,
      {
        zp_trans_id: zpTransId,
        amount: input.amount,
        outcome: result.outcome,
      },
      actorRole,
    );

    return {
      simulated_by: actorId,
      zp_trans_id: zpTransId,
      ...result,
    };
  }

  private async claimIdempotencyKey<T>(
    userId: string,
    endpoint: string,
    idempotencyKey: string,
    requestHash: string,
  ): Promise<
    | { replayed: true; data: T; statusCode: number }
    | { replayed: false; recordId: string }
  > {
    const existing = await this.prisma.idempotencyKey.findUnique({
      where: {
        userId_endpoint_idempotencyKey: {
          userId,
          endpoint,
          idempotencyKey,
        },
      },
    });

    if (existing) {
      if (existing.requestHash !== requestHash) {
        throw new BusinessException(
          'IDEMPOTENCY_KEY_MISMATCH',
          'Idempotency-Key đã được sử dụng cho nội dung yêu cầu khác.',
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }
      if (existing.status === 'COMPLETED' && existing.responseBody) {
        return {
          replayed: true,
          data: existing.responseBody as unknown as T,
          statusCode: existing.responseStatusCode ?? HttpStatus.OK,
        };
      }
      if (existing.status === 'PROCESSING') {
        throw new BusinessException(
          'IDEMPOTENCY_IN_PROGRESS',
          'Yêu cầu với Idempotency-Key này đang được xử lý.',
          HttpStatus.CONFLICT,
        );
      }
      await this.prisma.idempotencyKey.update({
        where: { id: existing.id },
        data: {
          status: 'PROCESSING',
          expiresAt: new Date(Date.now() + IDEMPOTENCY_TTL_MS),
        },
      });
      return { replayed: false, recordId: existing.id };
    }

    const recordId = uuidv7();
    try {
      await this.prisma.idempotencyKey.create({
        data: {
          id: recordId,
          userId,
          endpoint,
          idempotencyKey,
          requestHash,
          status: 'PROCESSING',
          expiresAt: new Date(Date.now() + IDEMPOTENCY_TTL_MS),
        },
      });
      return { replayed: false, recordId };
    } catch (err) {
      if (isPrismaUniqueError(err)) {
        throw new BusinessException(
          'IDEMPOTENCY_IN_PROGRESS',
          'Yêu cầu với Idempotency-Key này đang được xử lý.',
          HttpStatus.CONFLICT,
        );
      }
      throw err;
    }
  }

  private async completeIdempotencyKey(
    recordId: string,
    statusCode: number,
    body: unknown,
    resourceType: string,
    resourceId: string,
  ): Promise<void> {
    await this.prisma.idempotencyKey.update({
      where: { id: recordId },
      data: {
        status: 'COMPLETED',
        responseStatusCode: statusCode,
        responseBody: body as Prisma.InputJsonValue,
        resourceType,
        resourceId,
      },
    });
  }

  private async failIdempotencyKey(recordId: string): Promise<void> {
    await this.prisma.idempotencyKey
      .update({
        where: { id: recordId },
        data: { status: 'FAILED_RETRYABLE' },
      })
      .catch(() => undefined);
  }
}
