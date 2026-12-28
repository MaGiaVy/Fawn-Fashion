import {
  forwardRef,
  HttpStatus,
  Inject,
  Injectable,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import type {
  Order,
  OrderItem,
  OrderStatus,
  OrderStatusHistory,
  PaymentStatus,
  Prisma,
  ReturnRequest,
  ReturnStatus,
  ShipmentStatus,
} from '@prisma/client';
import { CartService } from '../cart/cart.service';
import { ProductsService } from '../catalog/products.service';
import {
  buildPaginationMeta,
  BusinessException,
  type PaginationMeta,
} from '../common/api-response';
import { uuidv7 } from '../common/uuidv7';
import { CouponService } from '../coupon/coupon.service';
import { InventoryService } from '../inventory/inventory.service';
import { JOB_QUEUE, type JobQueue } from '../job-queue/job-queue.interface';
import {
  ORDER_CANCELLED_JOB_TYPE,
  PAYMENT_FAILED_JOB_TYPE,
} from '../notifications/notifications.types';
import { PaymentsService } from '../payments/payments.service';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { ShippingService } from '../shipping/shipping.service';
import { AddressesService } from '../users/addresses.service';
import {
  allocateProRataDiscounts,
  calculateFallbackShippingFee,
  generateOrderCode,
  hashIdempotencyPayload,
  IDEMPOTENCY_TTL_MS,
  isValidUuid,
  ORDER_COD_MAX_AMOUNT_VND,
  ORDER_CREATED_JOB_TYPE,
  sanitizePlainText,
  type CouponSnapshot,
  type OrderPaymentMethod,
  type OrderResponse,
  type ShippingAddressSnapshot,
} from './orders.types';

const CREATE_ORDER_ENDPOINT = 'POST:/api/v1/orders';
const FALLBACK_IMAGE_URL = '/images/look_blazer_sand.jpg';

export interface CreateOrderItemInput {
  sku_id: string;
  quantity: number;
}

export interface CreateOrderInput {
  address_id: string;
  payment_method: 'COD' | 'ZALOPAY';
  items?: CreateOrderItemInput[];
  coupon_codes?: string[];
  expected_total?: number;
  customer_note?: string | null;
}

export interface CreateOrderResult {
  order: OrderResponse;
  replayed: boolean;
  statusCode: number;
}

type OrderWithRelations = Order & {
  items: OrderItem[];
  statusHistory?: OrderStatusHistory[];
  returnRequest?: Pick<
    ReturnRequest,
    'id' | 'returnCode' | 'status' | 'reasonCode' | 'calculatedRefundAmount' | 'createdAt'
  > | null;
};

function isPrismaUniqueError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: string }).code === 'P2002'
  );
}

@Injectable()
export class OrdersService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(forwardRef(() => ProductsService))
    private readonly products: ProductsService,
    private readonly inventory: InventoryService,
    private readonly coupons: CouponService,
    @Inject(forwardRef(() => CartService))
    private readonly cart: CartService,
    private readonly addresses: AddressesService,
    @Optional() @Inject(JOB_QUEUE) private readonly jobQueue?: JobQueue,
    @Optional()
    @Inject(forwardRef(() => PaymentsService))
    private readonly payments?: PaymentsService,
    @Optional()
    @Inject(forwardRef(() => ShippingService))
    private readonly shipping?: ShippingService,
    @Optional() private readonly audit?: AuditService,
  ) {}

  onModuleInit(): void {
    this.inventory.registerOrderExpiredHandler((orderId, reason, tx) =>
      this.expirePendingPaymentOrder(orderId, reason, tx),
    );
  }

  private serializeOrder(row: OrderWithRelations): OrderResponse {
    return {
      id: row.id,
      order_code: row.orderCode,
      user_id: row.userId,
      warehouse_id: row.warehouseId,
      order_status: row.orderStatus,
      payment_status: row.paymentStatus,
      shipment_status: row.shipmentStatus,
      return_status: row.returnStatus,
      payment_method: row.paymentMethod,
      subtotal_amount: Number(row.subtotalAmount),
      product_discount_amount: Number(row.productDiscountAmount),
      shipping_fee: Number(row.shippingFee),
      shipping_discount_amount: Number(row.shippingDiscountAmount),
      shipping_fee_source: row.shippingFeeSource,
      grand_total: Number(row.grandTotal),
      shipping_address_snapshot:
        row.shippingAddressSnapshot as unknown as ShippingAddressSnapshot,
      coupon_snapshots: (row.couponSnapshots ?? []) as unknown as CouponSnapshot[],
      customer_note: row.customerNote,
      cancel_reason: row.cancelReason,
      payment_expires_at: row.paymentExpiresAt?.toISOString() ?? null,
      confirmed_at: row.confirmedAt?.toISOString() ?? null,
      delivered_at: row.deliveredAt?.toISOString() ?? null,
      completed_at: row.completedAt?.toISOString() ?? null,
      cancelled_at: row.cancelledAt?.toISOString() ?? null,
      created_at: row.createdAt.toISOString(),
      updated_at: row.updatedAt.toISOString(),
      items: row.items.map((item) => ({
        id: item.id,
        product_id: item.productId,
        variant_id: item.variantId,
        product_name_snapshot: item.productNameSnapshot,
        variant_label_snapshot: item.variantLabelSnapshot,
        sku_snapshot: item.skuSnapshot,
        image_url_snapshot: item.imageUrlSnapshot,
        original_price_snapshot:
          item.originalPriceSnapshot != null
            ? Number(item.originalPriceSnapshot)
            : null,
        unit_price_snapshot: Number(item.unitPriceSnapshot),
        weight_grams_snapshot: item.weightGramsSnapshot,
        quantity: item.quantity,
        line_subtotal: Number(item.lineSubtotal),
        allocated_discount: Number(item.allocatedDiscount),
        line_total: Number(item.lineTotal),
      })),
      ...(row.statusHistory
        ? {
            status_history: row.statusHistory.map((h) => ({
              id: h.id.toString(),
              axis: h.axis,
              from_status: h.fromStatus,
              to_status: h.toStatus,
              actor_type: h.actorType,
              actor_id: h.actorId,
              reason: h.reason,
              created_at: h.createdAt.toISOString(),
            })),
          }
        : {}),
      ...(row.returnRequest !== undefined
        ? {
            return_request: row.returnRequest
              ? {
                  id: row.returnRequest.id,
                  return_code: row.returnRequest.returnCode,
                  status: row.returnRequest.status,
                  reason_code: row.returnRequest.reasonCode,
                  calculated_refund_amount: Number(
                    row.returnRequest.calculatedRefundAmount,
                  ),
                  created_at: row.returnRequest.createdAt.toISOString(),
                }
              : null,
          }
        : {}),
    };
  }

  /**
   * Public cross-module check for CatalogModule (Table Ownership, BR-PRD-04):
   * prevents mutating a SKU code or hard-deleting a Product once it appears in order_items.
   */
  async hasVariantOrderHistory(
    variantId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<boolean> {
    const client = tx ?? this.prisma;
    const count = await client.orderItem.count({ where: { variantId } });
    return count > 0;
  }

  /** Batch version of hasVariantOrderHistory for Product hard-delete guard. */
  async hasAnyVariantOrderHistory(
    variantIds: string[],
    tx?: Prisma.TransactionClient,
  ): Promise<boolean> {
    if (variantIds.length === 0) return false;
    const client = tx ?? this.prisma;
    const count = await client.orderItem.count({
      where: { variantId: { in: variantIds } },
    });
    return count > 0;
  }

  /**
   * Atomic Checkout (UC-ORD-01):
   * - Enforces Idempotency-Key (DB-first in idempotency_keys + uq_orders_idempotency_key)
   * - Zero-Trust Client Pricing: recomputes prices, coupons, shipping fee & grand_total in BigInt VND
   * - Atomically reserves stock (15-min TTL for ZALOPAY / CONFIRMED for COD), consumes coupons,
   *   snapshots Order + OrderItems + Address + StatusHistory, and clears ordered lines from Cart
   *   inside a single PostgreSQL transaction.
   */
  async createOrder(
    userId: string,
    rawIdempotencyKey: string | undefined,
    input: CreateOrderInput,
  ): Promise<CreateOrderResult> {
    if (!isValidUuid(rawIdempotencyKey)) {
      throw new BusinessException(
        'IDEMPOTENCY_KEY_REQUIRED',
        'Thiếu header Idempotency-Key hợp lệ (định dạng UUID).',
        HttpStatus.BAD_REQUEST,
      );
    }
    const idempotencyKey = rawIdempotencyKey.trim().toLowerCase();

    const normalizedCouponCodes = Array.from(
      new Set(
        (input.coupon_codes ?? [])
          .map((c) => c.trim().toUpperCase())
          .filter(Boolean),
      ),
    );
    if (normalizedCouponCodes.length > 2) {
      throw new BusinessException(
        'COUPON_STACKING_NOT_ALLOWED',
        'Chỉ được áp dụng tối đa 2 mã: 1 mã giảm giá hàng và 1 mã freeship.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const sanitizedNote = sanitizePlainText(input.customer_note);
    const requestHash = hashIdempotencyPayload({
      address_id: input.address_id,
      payment_method: input.payment_method,
      items: input.items
        ? [...input.items]
            .map((i) => ({ sku_id: i.sku_id, quantity: i.quantity }))
            .sort((a, b) => a.sku_id.localeCompare(b.sku_id))
        : null,
      coupon_codes: [...normalizedCouponCodes].sort(),
      expected_total: input.expected_total ?? null,
      customer_note: sanitizedNote,
    });

    // Step 1: Claim or replay Idempotency-Key
    const claim = await this.claimIdempotencyKey(
      userId,
      idempotencyKey,
      requestHash,
    );
    if (claim.replayed) {
      return {
        order: claim.order,
        replayed: true,
        statusCode: claim.statusCode,
      };
    }

    try {
      // 2. Validate shipping address ownership & snapshot (anti-IDOR 404)
      const addressSnapshot = await this.addresses.findAddressSnapshotForUser(
        userId,
        input.address_id,
      );

      // 3. Resolve checkout items (re-validate selected cart lines or explicit SKU list)
      let requestedItems: CreateOrderItemInput[] = [];
      let effectiveCouponCodes = normalizedCouponCodes;

      if (input.items && input.items.length > 0) {
        requestedItems = this.mergeDuplicateItems(input.items);
      } else {
        const cartSelection = await this.cart.getSelectedItemsForOrder(userId);
        requestedItems = this.mergeDuplicateItems(cartSelection.items);
        if (
          input.coupon_codes === undefined &&
          cartSelection.appliedCouponCodes.length > 0
        ) {
          effectiveCouponCodes = cartSelection.appliedCouponCodes;
        }
      }

      if (requestedItems.length === 0) {
        throw new BusinessException(
          'VALIDATION_ERROR',
          'Vui lòng chọn ít nhất 1 sản phẩm hợp lệ để đặt hàng.',
          HttpStatus.BAD_REQUEST,
        );
      }

      // 4. Server-authoritative catalog lookup (Zero-Trust Client Pricing)
      const skuIds = requestedItems.map((i) => i.sku_id);
      const variantsMap = await this.products.findVariantsForCart(skuIds);

      const resolvedLines = requestedItems.map((item) => {
        const meta = variantsMap.get(item.sku_id);
        if (!meta || !meta.isPurchasable) {
          throw new BusinessException(
            'CART_SKU_UNAVAILABLE',
            'Một số sản phẩm không còn kinh doanh hoặc đã bị ẩn.',
            HttpStatus.BAD_REQUEST,
            [{ sku_id: item.sku_id }],
          );
        }
        const unitPrice = BigInt(meta.currentPrice);
        const lineSubtotal = unitPrice * BigInt(item.quantity);
        return {
          meta,
          quantity: item.quantity,
          unitPrice,
          lineSubtotal,
        };
      });

      const subtotalAmount = resolvedLines.reduce(
        (sum, l) => sum + l.lineSubtotal,
        0n,
      );
      const totalWeightGrams = resolvedLines.reduce(
        (sum, l) => sum + (l.meta.weightGrams ?? 300) * l.quantity,
        0,
      );

      // Compute shipping fee BEFORE opening DB transaction so slow/failing GHN HTTP calls never time out PostgreSQL TX
      let shippingQuote: { shippingFee: bigint; source: 'CARRIER' | 'FALLBACK' };
      if (this.shipping) {
        try {
          shippingQuote = await this.shipping.calculateOrderShippingFee({
            subtotalAmount,
            totalWeightGrams,
            toProvinceId: addressSnapshot.province_id,
            toDistrictId: addressSnapshot.district_id,
            toWardCode: addressSnapshot.ward_code,
          });
        } catch (err) {
          if (err instanceof BusinessException) throw err;
          shippingQuote = calculateFallbackShippingFee(
            subtotalAmount,
            addressSnapshot.province_id,
          );
        }
      } else {
        shippingQuote = calculateFallbackShippingFee(
          subtotalAmount,
          addressSnapshot.province_id,
        );
      }
      const { shippingFee, source: shippingFeeSource } = shippingQuote;

      const orderResponse = await this.prisma.$transaction(async (tx) => {
        const orderId = uuidv7();
        const orderCode = generateOrderCode();

        // 5. Atomic stock reservation (sorted variant_id ASC, 15m ONLINE / CONFIRMED COD)
        const reserveResult = await this.inventory.reserveStock(
          {
            orderId,
            orderCode,
            items: resolvedLines.map((l) => ({
              variantId: l.meta.variantId,
              qty: l.quantity,
            })),
            mode: input.payment_method === 'ZALOPAY' ? 'ONLINE' : 'COD',
            actorId: userId,
          },
          tx,
        );

        // 6. Atomic coupon consumption (max 1 product discount + 1 freeship)
        let productDiscountAmount = 0n;
        let shippingDiscountAmount = 0n;
        let productCouponSeen = false;
        let freeshipCouponSeen = false;
        let productCouponEligibleSkuIds: Set<string> | null = null;
        const couponSnapshots: CouponSnapshot[] = [];

        for (const code of effectiveCouponCodes) {
          const applied = await this.coupons.beginUsage(tx, {
            couponCode: code,
            userId,
            orderId,
            items: resolvedLines.map((l) => ({
              sku_id: l.meta.variantId,
              quantity: l.quantity,
            })),
            shippingFee: Number(shippingFee),
          });

          if (applied.type === 'FREE_SHIPPING') {
            if (freeshipCouponSeen) {
              throw new BusinessException(
                'COUPON_STACKING_NOT_ALLOWED',
                'Chỉ được áp dụng tối đa 1 mã freeship trong cùng đơn hàng.',
                HttpStatus.BAD_REQUEST,
              );
            }
            freeshipCouponSeen = true;
            shippingDiscountAmount += BigInt(applied.discount_amount);
          } else {
            if (productCouponSeen) {
              throw new BusinessException(
                'COUPON_STACKING_NOT_ALLOWED',
                'Chỉ được áp dụng tối đa 1 mã giảm giá sản phẩm trong cùng đơn hàng.',
                HttpStatus.BAD_REQUEST,
              );
            }
            productCouponSeen = true;
            productDiscountAmount += BigInt(applied.discount_amount);
            if (
              applied.scope_type !== 'ALL_SHOP' &&
              Array.isArray(applied.eligible_sku_ids) &&
              applied.eligible_sku_ids.length > 0
            ) {
              productCouponEligibleSkuIds = new Set(applied.eligible_sku_ids);
            }
          }

          couponSnapshots.push({
            coupon_id: applied.coupon_id,
            code: applied.code,
            discount_type: applied.type,
            discount_value: applied.discount_value ?? applied.discount_amount,
            max_discount_amount: applied.max_discount_amount ?? null,
            applied_discount_amount: applied.discount_amount,
          });
        }

        if (productDiscountAmount > subtotalAmount) {
          productDiscountAmount = subtotalAmount;
        }
        if (shippingDiscountAmount > shippingFee) {
          shippingDiscountAmount = shippingFee;
        }

        const grandTotal =
          subtotalAmount -
          productDiscountAmount +
          (shippingFee - shippingDiscountAmount);

        // 7. Compare against client expected_total if provided (FR-ORD-02)
        if (
          input.expected_total !== undefined &&
          BigInt(input.expected_total) !== grandTotal
        ) {
          throw new BusinessException(
            'PRICE_CHANGED',
            'Giá sản phẩm hoặc tổng thanh toán đã thay đổi. Vui lòng kiểm tra lại trước khi đặt hàng.',
            HttpStatus.CONFLICT,
            [
              {
                expected_total: input.expected_total,
                server_subtotal: Number(subtotalAmount),
                server_product_discount: Number(productDiscountAmount),
                server_shipping_fee: Number(shippingFee),
                server_shipping_discount: Number(shippingDiscountAmount),
                server_grand_total: Number(grandTotal),
              },
            ],
          );
        }

        // 8. Enforce COD max limit (BR-07-11)
        const effectivePaymentMethod: OrderPaymentMethod =
          grandTotal === 0n ? 'ZERO_AMOUNT' : input.payment_method;
        if (
          effectivePaymentMethod === 'COD' &&
          grandTotal > ORDER_COD_MAX_AMOUNT_VND
        ) {
          throw new BusinessException(
            'ORDER_COD_LIMIT_EXCEEDED',
            'Đơn hàng vượt quá hạn mức thanh toán COD (5.000.000₫). Vui lòng chọn ZaloPay.',
            HttpStatus.BAD_REQUEST,
          );
        }

        // 9. Pro-rata discount allocation per line (pure BigInt, scoped to eligible SKUs per BR-ORD-12)
        const allocatedDiscounts: bigint[] = new Array<bigint>(
          resolvedLines.length,
        ).fill(0n);
        if (productDiscountAmount > 0n) {
          const eligibleIndices: number[] = [];
          for (let i = 0; i < resolvedLines.length; i += 1) {
            if (
              !productCouponEligibleSkuIds ||
              productCouponEligibleSkuIds.has(resolvedLines[i].meta.variantId)
            ) {
              eligibleIndices.push(i);
            }
          }
          const eligibleAllocations = allocateProRataDiscounts(
            eligibleIndices.map((idx) => resolvedLines[idx].lineSubtotal),
            productDiscountAmount,
          );
          for (let i = 0; i < eligibleIndices.length; i += 1) {
            allocatedDiscounts[eligibleIndices[i]] = eligibleAllocations[i];
          }
        }

        // 10. Determine initial 4-axis statuses (order_status NEVER has SHIPPED)
        let orderStatus: OrderStatus;
        let paymentStatus: PaymentStatus;
        let paymentExpiresAt: Date | null = null;
        let confirmedAt: Date | null = null;

        if (effectivePaymentMethod === 'ZALOPAY') {
          orderStatus = 'PENDING_PAYMENT';
          paymentStatus = 'PENDING';
          paymentExpiresAt = reserveResult.expiresAt;
        } else if (effectivePaymentMethod === 'ZERO_AMOUNT') {
          orderStatus = 'CONFIRMED';
          paymentStatus = 'PAID';
          confirmedAt = new Date();
        } else {
          orderStatus = 'PENDING_CONFIRMATION';
          paymentStatus = 'UNPAID';
        }

        // 11. Persist Order, OrderItems snapshots, and OrderStatusHistory
        const createdOrder = await tx.order.create({
          data: {
            id: orderId,
            orderCode,
            userId,
            warehouseId: reserveResult.warehouseId,
            idempotencyKey,
            orderStatus,
            paymentStatus,
            shipmentStatus: 'NOT_CREATED',
            returnStatus: 'NONE',
            paymentMethod: effectivePaymentMethod,
            subtotalAmount,
            productDiscountAmount,
            shippingFee,
            shippingDiscountAmount,
            shippingFeeSource,
            grandTotal,
            shippingAddressSnapshot:
              addressSnapshot as unknown as Prisma.InputJsonValue,
            couponSnapshots:
              couponSnapshots as unknown as Prisma.InputJsonValue,
            customerNote: sanitizedNote,
            paymentExpiresAt,
            confirmedAt,
            items: {
              create: resolvedLines.map((line, idx) => {
                const alloc = allocatedDiscounts[idx];
                const lineTotal = line.lineSubtotal - alloc;
                return {
                  id: uuidv7(),
                  productId: line.meta.productId,
                  variantId: line.meta.variantId,
                  productNameSnapshot: line.meta.productName.slice(0, 200),
                  variantLabelSnapshot: line.meta.variantLabel.slice(0, 150),
                  skuSnapshot: line.meta.sku.slice(0, 64),
                  imageUrlSnapshot: (
                    line.meta.thumbnailUrl ?? FALLBACK_IMAGE_URL
                  ).slice(0, 500),
                  originalPriceSnapshot:
                    line.meta.compareAtPrice != null
                      ? BigInt(line.meta.compareAtPrice)
                      : null,
                  unitPriceSnapshot: line.unitPrice,
                  weightGramsSnapshot: line.meta.weightGrams ?? 300,
                  quantity: line.quantity,
                  lineSubtotal: line.lineSubtotal,
                  allocatedDiscount: alloc,
                  lineTotal,
                };
              }),
            },
            statusHistory: {
              create: [
                {
                  axis: 'ORDER',
                  fromStatus: null,
                  toStatus: orderStatus,
                  actorType: 'CUSTOMER',
                  actorId: userId,
                  reason: 'Khách hàng tạo đơn hàng',
                },
                {
                  axis: 'PAYMENT',
                  fromStatus: null,
                  toStatus: paymentStatus,
                  actorType: 'CUSTOMER',
                  actorId: userId,
                  reason: `Khởi tạo thanh toán (${effectivePaymentMethod})`,
                },
              ],
            },
          },
          include: {
            items: true,
            statusHistory: { orderBy: { createdAt: 'asc' } },
          },
        });

        // 11b. Create 1-1 Payment record atomically via PaymentsService (Table Ownership)
        if (this.payments) {
          await this.payments.createInitialPaymentInTx(tx, {
            orderId: createdOrder.id,
            method: effectivePaymentMethod,
            status: paymentStatus,
            amount: grandTotal,
            expiresAt: paymentExpiresAt,
            paidAt: paymentStatus === 'PAID' ? confirmedAt ?? new Date() : null,
          });
        }

        // 12. Remove ordered SKUs from Customer's active cart
        await this.cart.removeOrderedVariantsFromCart(
          userId,
          resolvedLines.map((l) => l.meta.variantId),
          tx,
        );

        const serialized = this.serializeOrder(createdOrder);

        // 13. Complete Idempotency-Key atomically with Order commit
        await tx.idempotencyKey.update({
          where: { id: claim.idempotencyRecordId },
          data: {
            status: 'COMPLETED',
            responseStatusCode: HttpStatus.CREATED,
            responseBody: serialized as unknown as Prisma.InputJsonValue,
            resourceType: 'ORDER',
            resourceId: createdOrder.id,
          },
        });

        return serialized;
      });

      // Best-effort post-commit event (UC-ORD-01 step 7)
      await this.jobQueue
        ?.enqueue({
          jobType: ORDER_CREATED_JOB_TYPE,
          dedupeKey: `order_created:${orderResponse.id}`,
          payload: {
            order_id: orderResponse.id,
            order_code: orderResponse.order_code,
            user_id: userId,
            payment_method: orderResponse.payment_method,
            grand_total: orderResponse.grand_total,
          },
        })
        .catch(() => undefined);

      return {
        order: orderResponse,
        replayed: false,
        statusCode: HttpStatus.CREATED,
      };
    } catch (err) {
      // Mark idempotency key FAILED_RETRYABLE so client can fix stock/price and retry safely
      await this.prisma.idempotencyKey
        .update({
          where: { id: claim.idempotencyRecordId },
          data: { status: 'FAILED_RETRYABLE' },
        })
        .catch(() => undefined);
      throw err;
    }
  }

  /**
   * Table-ownership public API for PaymentsModule to sync Order payment/order status
   * and append order_status_history inside an existing Prisma transaction.
   */
  async syncOrderPaymentInTx(
    tx: Prisma.TransactionClient,
    input: {
      orderId: string;
      paymentStatus: PaymentStatus;
      nextOrderStatus?: OrderStatus;
      confirmedAt?: Date | null;
      historyEntries?: Prisma.OrderStatusHistoryCreateManyInput[];
    },
  ): Promise<void> {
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
  }

  /**
   * Table-ownership public API for ShippingModule to read an Order + items + warehouse
   * without querying orders tables directly.
   */
  async getOrderForShipment(
    orderId: string,
    tx?: Prisma.TransactionClient,
  ) {
    const client = tx ?? this.prisma;
    const order = await client.order.findUnique({
      where: { id: orderId },
      include: {
        items: true,
        warehouse: true,
      },
    });
    if (!order) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy đơn hàng.',
        HttpStatus.NOT_FOUND,
      );
    }
    return order;
  }

  /**
   * Table-ownership anti-IDOR lookup for customer tracking endpoints.
   */
  async findOrderSummaryForCustomer(
    userId: string,
    orderCode: string,
  ): Promise<{
    id: string;
    orderCode: string;
    orderStatus: OrderStatus;
    paymentStatus: PaymentStatus;
    shipmentStatus: ShipmentStatus;
  }> {
    const order = await this.prisma.order.findFirst({
      where: { orderCode, userId },
      select: {
        id: true,
        orderCode: true,
        orderStatus: true,
        paymentStatus: true,
        shipmentStatus: true,
      },
    });
    if (!order) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy đơn hàng.',
        HttpStatus.NOT_FOUND,
      );
    }
    return order;
  }

  /**
   * Table-ownership public API for ShippingModule to update Order 4-axis statuses
   * atomically inside an existing Prisma transaction.
   * Enforces GBR-06: order_status NEVER contains SHIPPED.
   */
  async syncOrderShipmentInTx(
    tx: Prisma.TransactionClient,
    input: {
      orderId: string;
      shipmentStatus: ShipmentStatus;
      nextOrderStatus?: OrderStatus;
      nextPaymentStatus?: PaymentStatus;
      pickedUpAt?: Date | null;
      deliveredAt?: Date | null;
      cancelledAt?: Date | null;
      cancelReason?: string | null;
      historyEntries?: Prisma.OrderStatusHistoryCreateManyInput[];
    },
  ): Promise<void> {
    if (
      input.nextOrderStatus &&
      (input.nextOrderStatus as string) === 'SHIPPED'
    ) {
      throw new BusinessException(
        'ORDER_INVALID_TRANSITION',
        'Không được sử dụng trạng thái SHIPPED trên trục order_status.',
        HttpStatus.CONFLICT,
      );
    }

    await tx.order.update({
      where: { id: input.orderId },
      data: {
        shipmentStatus: input.shipmentStatus,
        ...(input.nextOrderStatus ? { orderStatus: input.nextOrderStatus } : {}),
        ...(input.nextPaymentStatus
          ? { paymentStatus: input.nextPaymentStatus }
          : {}),
        ...(input.pickedUpAt !== undefined ? { pickedUpAt: input.pickedUpAt } : {}),
        ...(input.deliveredAt !== undefined
          ? { deliveredAt: input.deliveredAt }
          : {}),
        ...(input.cancelledAt !== undefined
          ? { cancelledAt: input.cancelledAt }
          : {}),
        ...(input.cancelReason !== undefined
          ? { cancelReason: input.cancelReason }
          : {}),
      },
    });

    if (input.historyEntries && input.historyEntries.length > 0) {
      await tx.orderStatusHistory.createMany({ data: input.historyEntries });
    }
  }

  /**
   * Table-ownership public API for ReturnsService and PaymentsService
   * to sync Order return_status (and optionally payment_status / return_requests.status)
   * and append order_status_history inside an existing Prisma transaction.
   */
  async syncOrderReturnInTx(
    tx: Prisma.TransactionClient,
    input: {
      orderId: string;
      returnStatus: ReturnStatus;
      nextPaymentStatus?: PaymentStatus;
      returnRequestId?: string;
      actorType: 'CUSTOMER' | 'STAFF' | 'SYSTEM';
      actorId: string | null;
      reason: string;
      fromReturnStatus?: ReturnStatus | null;
      fromPaymentStatus?: PaymentStatus | null;
    },
  ): Promise<void> {
    const current = await tx.order.findUniqueOrThrow({
      where: { id: input.orderId },
      select: { returnStatus: true, paymentStatus: true },
    });

    await tx.order.update({
      where: { id: input.orderId },
      data: {
        returnStatus: input.returnStatus,
        ...(input.nextPaymentStatus
          ? { paymentStatus: input.nextPaymentStatus }
          : {}),
      },
    });

    if (input.returnRequestId && input.returnStatus === 'REFUNDED') {
      await tx.returnRequest.updateMany({
        where: { id: input.returnRequestId },
        data: { status: 'REFUNDED' },
      });
    }

    const historyEntries: Prisma.OrderStatusHistoryCreateManyInput[] = [];
    const fromRet = input.fromReturnStatus ?? current.returnStatus;
    if (fromRet !== input.returnStatus) {
      historyEntries.push({
        orderId: input.orderId,
        axis: 'RETURN',
        fromStatus: fromRet,
        toStatus: input.returnStatus,
        actorType: input.actorType,
        actorId: input.actorId,
        reason: input.reason,
      });
    }
    if (
      input.nextPaymentStatus &&
      (input.fromPaymentStatus ?? current.paymentStatus) !==
        input.nextPaymentStatus
    ) {
      historyEntries.push({
        orderId: input.orderId,
        axis: 'PAYMENT',
        fromStatus: input.fromPaymentStatus ?? current.paymentStatus,
        toStatus: input.nextPaymentStatus,
        actorType: input.actorType,
        actorId: input.actorId,
        reason: input.reason,
      });
    }

    if (historyEntries.length > 0) {
      await tx.orderStatusHistory.createMany({ data: historyEntries });
    }
  }

  /**
   * Releases stock reservation + coupon usage and cancels an unpaid ONLINE order on PAYMENT_TIMEOUT.
   * Per FR-07-10 / UC-07-05: performs a final ZaloPay query before cancelling so orders
   * that were just paid (missed webhook) are settled instead of wrongly cancelled.
   */
  async expirePendingPaymentOrder(
    orderId: string,
    reason = 'PAYMENT_TIMEOUT',
    outerTx?: Prisma.TransactionClient,
  ): Promise<{ expired: boolean; order_id: string }> {
    // Final gateway check outside any open DB transaction (FR-07-10)
    if (!outerTx && this.payments) {
      const settledAsPaid = await this.payments.trySettleOrderBeforeExpiry(orderId);
      if (settledAsPaid) {
        return { expired: false, order_id: orderId };
      }
    }

    let expiredOrderMeta: { orderCode: string; userId: string } | null = null;
    const run = async (tx: Prisma.TransactionClient) => {
      const updated = await tx.order.updateMany({
        where: { id: orderId, orderStatus: 'PENDING_PAYMENT' },
        data: {
          orderStatus: 'CANCELLED',
          paymentStatus: 'EXPIRED',
          cancelReason: reason,
          cancelledAt: new Date(),
        },
      });
      if (updated.count === 0) {
        return { expired: false, order_id: orderId };
      }

      expiredOrderMeta = await tx.order.findUnique({
        where: { id: orderId },
        select: { orderCode: true, userId: true },
      });

      await this.inventory.releaseReservation(orderId, null, reason, tx);
      await this.coupons.releaseUsage(tx, orderId);

      // Sync 1-1 payment and pending transactions to EXPIRED via PaymentsService (Table Ownership)
      if (this.payments) {
        await this.payments.expirePaymentsForOrderInTx(tx, orderId);
      }

      await tx.orderStatusHistory.createMany({
        data: [
          {
            orderId,
            axis: 'ORDER',
            fromStatus: 'PENDING_PAYMENT',
            toStatus: 'CANCELLED',
            actorType: 'SYSTEM',
            actorId: null,
            reason,
          },
          {
            orderId,
            axis: 'PAYMENT',
            fromStatus: 'PENDING',
            toStatus: 'EXPIRED',
            actorType: 'SYSTEM',
            actorId: null,
            reason,
          },
        ],
      });

      return { expired: true, order_id: orderId };
    };
    const result = outerTx
      ? await run(outerTx)
      : await this.prisma.$transaction(run);

    if (result.expired && expiredOrderMeta) {
      const meta = expiredOrderMeta as { orderCode: string; userId: string };
      await this.jobQueue
        ?.enqueue({
          jobType: PAYMENT_FAILED_JOB_TYPE,
          dedupeKey: `payment.failed:timeout:${orderId}`,
          payload: {
            order_id: orderId,
            order_code: meta.orderCode,
            user_id: meta.userId,
            reason,
          },
        })
        .catch(() => undefined);
    }

    return result;
  }

  /**
   * Customer self-cancel before shipment handover (UC-ORD-04, FR-ORD-13).
   * Strictly scoped by userId (anti-IDOR 404).
   */
  async cancelOrderByCustomer(
    userId: string,
    orderCode: string,
    rawReason: string,
  ): Promise<OrderResponse> {
    const reason = sanitizePlainText(rawReason) ?? 'Khách hàng tự hủy đơn';

    const cancelled = await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findFirst({
        where: { orderCode, userId },
        include: { items: true },
      });
      if (!order) {
        throw new BusinessException(
          'RESOURCE_NOT_FOUND',
          'Không tìm thấy đơn hàng.',
          HttpStatus.NOT_FOUND,
        );
      }

      const cancellableStatuses: OrderStatus[] = [
        'PENDING_PAYMENT',
        'PENDING_CONFIRMATION',
        'CONFIRMED',
      ];
      if (
        !cancellableStatuses.includes(order.orderStatus) ||
        order.shipmentStatus !== 'NOT_CREATED'
      ) {
        throw new BusinessException(
          'ORDER_CANCEL_NOT_ALLOWED',
          'Đơn hàng đã chuyển sang bước đóng gói hoặc bàn giao vận chuyển nên không thể tự hủy.',
          HttpStatus.CONFLICT,
        );
      }

      const desiredPaymentStatus: PaymentStatus =
        order.paymentStatus === 'PAID'
          ? 'REFUND_PENDING'
          : order.paymentStatus === 'PENDING'
            ? 'FAILED'
            : order.paymentStatus;

      // Atomic conditional claim prevents race with concurrent GHN PICKED_UP webhook or double cancel
      const claimed = await tx.order.updateMany({
        where: {
          id: order.id,
          userId,
          orderStatus: { in: cancellableStatuses },
          shipmentStatus: 'NOT_CREATED',
        },
        data: {
          orderStatus: 'CANCELLED',
          cancelReason: reason,
          cancelledBy: userId,
          cancelledAt: new Date(),
        },
      });
      if (claimed.count === 0) {
        throw new BusinessException(
          'ORDER_CANCEL_NOT_ALLOWED',
          'Đơn hàng đã chuyển sang bước đóng gói hoặc bàn giao vận chuyển nên không thể tự hủy.',
          HttpStatus.CONFLICT,
        );
      }

      await this.inventory.releaseReservation(order.id, userId, reason, tx);
      await this.coupons.releaseUsage(tx, order.id);

      let effectivePaymentStatus: PaymentStatus = order.paymentStatus;
      if (desiredPaymentStatus !== order.paymentStatus) {
        const paymentSynced = this.payments
          ? await this.payments.syncPaymentStatusForOrderCancelInTx(
              tx,
              order.id,
              desiredPaymentStatus,
            )
          : true;
        if (paymentSynced !== false) {
          effectivePaymentStatus = desiredPaymentStatus;
          await tx.order.update({
            where: { id: order.id },
            data: { paymentStatus: effectivePaymentStatus },
          });
        }
      }

      const historyEntries: Prisma.OrderStatusHistoryCreateManyInput[] = [
        {
          orderId: order.id,
          axis: 'ORDER',
          fromStatus: order.orderStatus,
          toStatus: 'CANCELLED',
          actorType: 'CUSTOMER',
          actorId: userId,
          reason,
        },
      ];
      if (effectivePaymentStatus !== order.paymentStatus) {
        historyEntries.push({
          orderId: order.id,
          axis: 'PAYMENT',
          fromStatus: order.paymentStatus,
          toStatus: effectivePaymentStatus,
          actorType: 'CUSTOMER',
          actorId: userId,
          reason,
        });
      }
      await tx.orderStatusHistory.createMany({ data: historyEntries });

      const reloaded = await tx.order.findUniqueOrThrow({
        where: { id: order.id },
        include: {
          items: true,
          statusHistory: { orderBy: { createdAt: 'asc' } },
        },
      });
      return this.serializeOrder(reloaded);
    });

    await this.jobQueue
      ?.enqueue({
        jobType: ORDER_CANCELLED_JOB_TYPE,
        dedupeKey: `order.cancelled:${cancelled.id}`,
        payload: {
          order_id: cancelled.id,
          order_code: cancelled.order_code,
          user_id: userId,
          reason,
        },
      })
      .catch(() => undefined);

    return cancelled;
  }

  /**
   * Customer confirms receipt of a DELIVERED order -> COMPLETED (closes 7-day return window).
   * Strictly scoped by userId (anti-IDOR 404).
   */
  async confirmReceivedByCustomer(
    userId: string,
    orderCode: string,
  ): Promise<OrderResponse> {
    return this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findFirst({
        where: { orderCode, userId },
      });
      if (!order) {
        throw new BusinessException(
          'RESOURCE_NOT_FOUND',
          'Không tìm thấy đơn hàng.',
          HttpStatus.NOT_FOUND,
        );
      }

      const allowedReturnStatuses: ReturnStatus[] = [
        'NONE',
        'REJECTED',
        'CANCELLED_BY_CUSTOMER',
      ];
      if (
        order.orderStatus !== 'DELIVERED' ||
        !allowedReturnStatuses.includes(order.returnStatus)
      ) {
        throw new BusinessException(
          'ORDER_INVALID_TRANSITION',
          'Chỉ có thể xác nhận hoàn tất khi đơn hàng đã giao và không có yêu cầu trả hàng đang mở.',
          HttpStatus.CONFLICT,
        );
      }

      await tx.order.update({
        where: { id: order.id },
        data: {
          orderStatus: 'COMPLETED',
          completedAt: new Date(),
        },
      });

      await tx.orderStatusHistory.create({
        data: {
          orderId: order.id,
          axis: 'ORDER',
          fromStatus: 'DELIVERED',
          toStatus: 'COMPLETED',
          actorType: 'CUSTOMER',
          actorId: userId,
          reason: 'Khách hàng xác nhận đã nhận đủ hàng',
        },
      });

      const reloaded = await tx.order.findUniqueOrThrow({
        where: { id: order.id },
        include: {
          items: true,
          statusHistory: { orderBy: { createdAt: 'asc' } },
        },
      });
      return this.serializeOrder(reloaded);
    });
  }

  /** Admin/Staff: list all orders with 4-axis filters. */
  async listForAdmin(query: {
    page?: number;
    limit?: number;
    orderStatus?: OrderStatus;
    paymentStatus?: PaymentStatus;
    shipmentStatus?: ShipmentStatus;
    returnStatus?: ReturnStatus;
    q?: string;
  }): Promise<{ items: OrderResponse[]; meta: PaginationMeta }> {
    const page = Math.max(1, Number.isFinite(query.page) ? Math.floor(query.page!) : 1);
    const limit = Math.min(
      100,
      Math.max(1, Number.isFinite(query.limit) ? Math.floor(query.limit!) : 20),
    );
    const where: Prisma.OrderWhereInput = {
      ...(query.orderStatus ? { orderStatus: query.orderStatus } : {}),
      ...(query.paymentStatus ? { paymentStatus: query.paymentStatus } : {}),
      ...(query.shipmentStatus ? { shipmentStatus: query.shipmentStatus } : {}),
      ...(query.returnStatus ? { returnStatus: query.returnStatus } : {}),
      ...(query.q?.trim()
        ? {
            orderCode: {
              contains: query.q.trim().toUpperCase(),
              mode: 'insensitive',
            },
          }
        : {}),
    };

    const [total, rows] = await Promise.all([
      this.prisma.order.count({ where }),
      this.prisma.order.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
        include: { items: true },
      }),
    ]);

    return {
      items: rows.map((r) => this.serializeOrder(r)),
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  /** Admin/Staff: get full order detail by UUID. */
  async getForAdmin(orderId: string): Promise<OrderResponse> {
    const row = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        items: true,
        statusHistory: { orderBy: { createdAt: 'asc' } },
      },
    });
    if (!row) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy đơn hàng.',
        HttpStatus.NOT_FOUND,
      );
    }
    return this.serializeOrder(row);
  }

  /** Admin/Staff: confirm a COD order (PENDING_CONFIRMATION -> CONFIRMED). */
  async confirmOrderByAdmin(
    actorId: string,
    orderId: string,
    actorRole = 'STAFF',
  ): Promise<OrderResponse> {
    const serialized = await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({ where: { id: orderId } });
      if (!order) {
        throw new BusinessException(
          'RESOURCE_NOT_FOUND',
          'Không tìm thấy đơn hàng.',
          HttpStatus.NOT_FOUND,
        );
      }
      if (order.orderStatus !== 'PENDING_CONFIRMATION') {
        throw new BusinessException(
          'ORDER_INVALID_TRANSITION',
          'Chỉ có thể xác nhận đơn hàng đang ở trạng thái PENDING_CONFIRMATION.',
          HttpStatus.CONFLICT,
        );
      }
      await tx.order.update({
        where: { id: order.id },
        data: { orderStatus: 'CONFIRMED', confirmedAt: new Date() },
      });
      await tx.orderStatusHistory.create({
        data: {
          orderId: order.id,
          axis: 'ORDER',
          fromStatus: 'PENDING_CONFIRMATION',
          toStatus: 'CONFIRMED',
          actorType: 'STAFF',
          actorId,
          reason: 'Nhân viên xác nhận đơn hàng COD',
        },
      });
      const reloaded = await tx.order.findUniqueOrThrow({
        where: { id: order.id },
        include: {
          items: true,
          statusHistory: { orderBy: { createdAt: 'asc' } },
        },
      });
      return this.serializeOrder(reloaded);
    });

    await this.audit?.recordBestEffort({
      actorId,
      actorRole,
      action: 'ORDER_CONFIRMED',
      entityType: 'ORDER',
      entityId: serialized.id,
      oldValues: { order_status: 'PENDING_CONFIRMATION' },
      newValues: { order_status: 'CONFIRMED', order_code: serialized.order_code },
    });
    return serialized;
  }

  /** Admin/Staff: move CONFIRMED order into PACKING. */
  async packOrderByAdmin(
    actorId: string,
    orderId: string,
    actorRole = 'STAFF',
  ): Promise<OrderResponse> {
    const serialized = await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({ where: { id: orderId } });
      if (!order) {
        throw new BusinessException(
          'RESOURCE_NOT_FOUND',
          'Không tìm thấy đơn hàng.',
          HttpStatus.NOT_FOUND,
        );
      }
      if (order.orderStatus !== 'CONFIRMED') {
        throw new BusinessException(
          'ORDER_INVALID_TRANSITION',
          'Chỉ có thể chuyển sang đóng gói khi đơn hàng đã CONFIRMED.',
          HttpStatus.CONFLICT,
        );
      }
      if (order.paymentMethod === 'ZALOPAY' && order.paymentStatus !== 'PAID') {
        throw new BusinessException(
          'ORDER_INVALID_TRANSITION',
          'Đơn thanh toán ZaloPay phải ở trạng thái PAID trước khi đóng gói.',
          HttpStatus.CONFLICT,
        );
      }
      await tx.order.update({
        where: { id: order.id },
        data: { orderStatus: 'PACKING' },
      });
      await tx.orderStatusHistory.create({
        data: {
          orderId: order.id,
          axis: 'ORDER',
          fromStatus: 'CONFIRMED',
          toStatus: 'PACKING',
          actorType: 'STAFF',
          actorId,
          reason: 'Kho bắt đầu đóng gói đơn hàng',
        },
      });
      const reloaded = await tx.order.findUniqueOrThrow({
        where: { id: order.id },
        include: {
          items: true,
          statusHistory: { orderBy: { createdAt: 'asc' } },
        },
      });
      return this.serializeOrder(reloaded);
    });

    await this.audit?.recordBestEffort({
      actorId,
      actorRole,
      action: 'ORDER_PACKING_STARTED',
      entityType: 'ORDER',
      entityId: serialized.id,
      oldValues: { order_status: 'CONFIRMED' },
      newValues: { order_status: 'PACKING', order_code: serialized.order_code },
    });
    return serialized;
  }

  /**
   * Backoffice cancel before carrier pickup (UC-ORD-04, FR-ORD-14).
   * Allowed up to PACKING as long as shipment_status is NOT_CREATED, READY_TO_PICK, or PICKING.
   * Cancels active GHN shipment first (outside TX) if one exists.
   */
  async cancelOrderByAdmin(
    actorId: string,
    orderId: string,
    rawReason: string,
    actorRole = 'STAFF',
  ): Promise<OrderResponse> {
    const reason = sanitizePlainText(rawReason) ?? 'Nhân viên hủy đơn hàng';

    const preCheck = await this.prisma.order.findUnique({
      where: { id: orderId },
    });
    if (!preCheck) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy đơn hàng.',
        HttpStatus.NOT_FOUND,
      );
    }

    const staffCancellableStatuses: OrderStatus[] = [
      'PENDING_PAYMENT',
      'PENDING_CONFIRMATION',
      'CONFIRMED',
      'PACKING',
    ];
    const prePickupShipStatuses: ShipmentStatus[] = [
      'NOT_CREATED',
      'READY_TO_PICK',
      'PICKING',
      'CANCELLED',
    ];
    if (
      !staffCancellableStatuses.includes(preCheck.orderStatus) ||
      !prePickupShipStatuses.includes(preCheck.shipmentStatus)
    ) {
      throw new BusinessException(
        'ORDER_CANCEL_NOT_ALLOWED',
        'Đơn hàng đã bàn giao vận chuyển (PICKED_UP) hoặc đã kết thúc nên không thể hủy.',
        HttpStatus.CONFLICT,
      );
    }

    // Cancel active GHN shipment before DB transaction if already created
    if (
      (preCheck.shipmentStatus === 'READY_TO_PICK' ||
        preCheck.shipmentStatus === 'PICKING') &&
      this.shipping
    ) {
      await this.shipping.cancelActiveShipmentForOrder(actorId, orderId, reason);
    }

    const cancelled = await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({
        where: { id: orderId },
        include: { items: true },
      });
      if (!order) {
        throw new BusinessException(
          'RESOURCE_NOT_FOUND',
          'Không tìm thấy đơn hàng.',
          HttpStatus.NOT_FOUND,
        );
      }

      if (
        !staffCancellableStatuses.includes(order.orderStatus) ||
        !prePickupShipStatuses.includes(order.shipmentStatus)
      ) {
        throw new BusinessException(
          'ORDER_CANCEL_NOT_ALLOWED',
          'Đơn hàng đã bàn giao vận chuyển (PICKED_UP) hoặc đã kết thúc nên không thể hủy.',
          HttpStatus.CONFLICT,
        );
      }

      const desiredPaymentStatus: PaymentStatus =
        order.paymentStatus === 'PAID'
          ? 'REFUND_PENDING'
          : order.paymentStatus === 'PENDING'
            ? 'FAILED'
            : order.paymentStatus;

      // Atomic conditional claim prevents race with concurrent GHN PICKED_UP webhook or double cancel
      const claimed = await tx.order.updateMany({
        where: {
          id: order.id,
          orderStatus: { in: staffCancellableStatuses },
          shipmentStatus: { in: prePickupShipStatuses },
        },
        data: {
          orderStatus: 'CANCELLED',
          cancelReason: reason,
          cancelledBy: actorId,
          cancelledAt: new Date(),
        },
      });
      if (claimed.count === 0) {
        throw new BusinessException(
          'ORDER_CANCEL_NOT_ALLOWED',
          'Đơn hàng đã bàn giao vận chuyển (PICKED_UP) hoặc đã kết thúc nên không thể hủy.',
          HttpStatus.CONFLICT,
        );
      }

      await this.inventory.releaseReservation(order.id, actorId, reason, tx);
      await this.coupons.releaseUsage(tx, order.id);

      let effectivePaymentStatus: PaymentStatus = order.paymentStatus;
      if (desiredPaymentStatus !== order.paymentStatus) {
        const paymentSynced = this.payments
          ? await this.payments.syncPaymentStatusForOrderCancelInTx(
              tx,
              order.id,
              desiredPaymentStatus,
            )
          : true;
        if (paymentSynced !== false) {
          effectivePaymentStatus = desiredPaymentStatus;
          await tx.order.update({
            where: { id: order.id },
            data: { paymentStatus: effectivePaymentStatus },
          });
        }
      }

      const historyEntries: Prisma.OrderStatusHistoryCreateManyInput[] = [
        {
          orderId: order.id,
          axis: 'ORDER',
          fromStatus: order.orderStatus,
          toStatus: 'CANCELLED',
          actorType: 'STAFF',
          actorId,
          reason,
        },
      ];
      if (effectivePaymentStatus !== order.paymentStatus) {
        historyEntries.push({
          orderId: order.id,
          axis: 'PAYMENT',
          fromStatus: order.paymentStatus,
          toStatus: effectivePaymentStatus,
          actorType: 'STAFF',
          actorId,
          reason,
        });
      }
      await tx.orderStatusHistory.createMany({ data: historyEntries });

      const reloaded = await tx.order.findUniqueOrThrow({
        where: { id: order.id },
        include: {
          items: true,
          statusHistory: { orderBy: { createdAt: 'asc' } },
        },
      });
      return this.serializeOrder(reloaded);
    });

    await this.jobQueue
      ?.enqueue({
        jobType: ORDER_CANCELLED_JOB_TYPE,
        dedupeKey: `order.cancelled:${cancelled.id}`,
        payload: {
          order_id: cancelled.id,
          order_code: cancelled.order_code,
          user_id: cancelled.user_id,
          reason,
        },
      })
      .catch(() => undefined);

    await this.audit?.recordBestEffort({
      actorId,
      actorRole,
      action: 'ORDER_CANCELLED_BY_ADMIN',
      entityType: 'ORDER',
      entityId: cancelled.id,
      oldValues: {
        order_status: preCheck.orderStatus,
        payment_status: preCheck.paymentStatus,
      },
      newValues: {
        order_status: cancelled.order_status,
        payment_status: cancelled.payment_status,
        order_code: cancelled.order_code,
        reason,
      },
    });

    return cancelled;
  }

  /** Customer order list (anti-IDOR: strictly filtered by userId). */
  async listForCustomer(
    userId: string,
    query: { page?: number; limit?: number; status?: OrderStatus; q?: string },
  ): Promise<{ items: OrderResponse[]; meta: PaginationMeta }> {
    const page = Math.max(1, Number.isFinite(query.page) ? Math.floor(query.page!) : 1);
    const limit = Math.min(
      50,
      Math.max(1, Number.isFinite(query.limit) ? Math.floor(query.limit!) : 10),
    );
    const where: Prisma.OrderWhereInput = {
      userId,
      ...(query.status ? { orderStatus: query.status } : {}),
      ...(query.q?.trim()
        ? {
            orderCode: {
              contains: query.q.trim().toUpperCase(),
              mode: 'insensitive',
            },
          }
        : {}),
    };

    const [total, rows] = await Promise.all([
      this.prisma.order.count({ where }),
      this.prisma.order.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
        include: {
          items: true,
          returnRequest: {
            select: {
              id: true,
              returnCode: true,
              status: true,
              reasonCode: true,
              calculatedRefundAmount: true,
              createdAt: true,
            },
          },
        },
      }),
    ]);

    return {
      items: rows.map((r) => this.serializeOrder(r)),
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  /** Customer order detail (anti-IDOR: returns 404 when not found or owned by another user). */
  async getForCustomer(
    userId: string,
    orderCode: string,
  ): Promise<OrderResponse> {
    const row = await this.prisma.order.findFirst({
      where: { orderCode, userId },
      include: {
        items: true,
        statusHistory: { orderBy: { createdAt: 'asc' } },
        returnRequest: {
          select: {
            id: true,
            returnCode: true,
            status: true,
            reasonCode: true,
            calculatedRefundAmount: true,
            createdAt: true,
          },
        },
      },
    });
    if (!row) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy đơn hàng.',
        HttpStatus.NOT_FOUND,
      );
    }
    return this.serializeOrder(row);
  }

  private mergeDuplicateItems(
    items: CreateOrderItemInput[],
  ): CreateOrderItemInput[] {
    const bySku = new Map<string, number>();
    for (const item of items) {
      const next = (bySku.get(item.sku_id) ?? 0) + item.quantity;
      if (next > 20) {
        throw new BusinessException(
          'CART_LIMIT_EXCEEDED',
          'Mỗi SKU chỉ được đặt tối đa 20 sản phẩm trong một đơn hàng.',
          HttpStatus.BAD_REQUEST,
        );
      }
      bySku.set(item.sku_id, next);
    }
    return Array.from(bySku.entries()).map(([sku_id, quantity]) => ({
      sku_id,
      quantity,
    }));
  }

  private async claimIdempotencyKey(
    userId: string,
    idempotencyKey: string,
    requestHash: string,
  ): Promise<
    | { replayed: true; order: OrderResponse; statusCode: number }
    | { replayed: false; idempotencyRecordId: string }
  > {
    const existing = await this.prisma.idempotencyKey.findUnique({
      where: {
        userId_endpoint_idempotencyKey: {
          userId,
          endpoint: CREATE_ORDER_ENDPOINT,
          idempotencyKey,
        },
      },
    });

    if (existing) {
      if (existing.requestHash !== requestHash) {
        throw new BusinessException(
          'IDEMPOTENCY_KEY_MISMATCH',
          'Idempotency-Key đã được sử dụng cho nội dung đơn hàng khác.',
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }
      if (existing.status === 'COMPLETED' && existing.responseBody) {
        return {
          replayed: true,
          order: existing.responseBody as unknown as OrderResponse,
          statusCode: existing.responseStatusCode ?? HttpStatus.CREATED,
        };
      }
      if (existing.status === 'PROCESSING') {
        throw new BusinessException(
          'IDEMPOTENCY_IN_PROGRESS',
          'Yêu cầu đặt hàng với Idempotency-Key này đang được xử lý.',
          HttpStatus.CONFLICT,
        );
      }
      // FAILED_RETRYABLE -> reclaim for retry
      await this.prisma.idempotencyKey.update({
        where: { id: existing.id },
        data: {
          status: 'PROCESSING',
          expiresAt: new Date(Date.now() + IDEMPOTENCY_TTL_MS),
        },
      });
      return { replayed: false, idempotencyRecordId: existing.id };
    }

    const recordId = uuidv7();
    try {
      await this.prisma.idempotencyKey.create({
        data: {
          id: recordId,
          userId,
          endpoint: CREATE_ORDER_ENDPOINT,
          idempotencyKey,
          requestHash,
          status: 'PROCESSING',
          expiresAt: new Date(Date.now() + IDEMPOTENCY_TTL_MS),
        },
      });
      return { replayed: false, idempotencyRecordId: recordId };
    } catch (err) {
      if (isPrismaUniqueError(err)) {
        const raced = await this.prisma.idempotencyKey.findUnique({
          where: {
            userId_endpoint_idempotencyKey: {
              userId,
              endpoint: CREATE_ORDER_ENDPOINT,
              idempotencyKey,
            },
          },
        });
        if (raced?.status === 'COMPLETED' && raced.responseBody) {
          if (raced.requestHash !== requestHash) {
            throw new BusinessException(
              'IDEMPOTENCY_KEY_MISMATCH',
              'Idempotency-Key đã được sử dụng cho nội dung đơn hàng khác.',
              HttpStatus.UNPROCESSABLE_ENTITY,
            );
          }
          return {
            replayed: true,
            order: raced.responseBody as unknown as OrderResponse,
            statusCode: raced.responseStatusCode ?? HttpStatus.CREATED,
          };
        }
        throw new BusinessException(
          'IDEMPOTENCY_IN_PROGRESS',
          'Yêu cầu đặt hàng với Idempotency-Key này đang được xử lý.',
          HttpStatus.CONFLICT,
        );
      }
      throw err;
    }
  }
}
