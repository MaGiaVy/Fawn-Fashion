import { timingSafeEqual } from 'node:crypto';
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
  OrderStatus,
  PaymentStatus,
  Prisma,
  Shipment,
  ShipmentStatus,
  ShipmentTrackingEvent,
} from '@prisma/client';
import { ProductsService } from '../catalog/products.service';
import {
  buildPaginationMeta,
  BusinessException,
  type PaginationMeta,
} from '../common/api-response';
import { uuidv7 } from '../common/uuidv7';
import { InventoryService } from '../inventory/inventory.service';
import { JOB_QUEUE, type JobQueue } from '../job-queue/job-queue.interface';
import { OrdersService } from '../orders/orders.service';
import type {
  ShippingAddressSnapshot,
  ShippingFeeSource,
} from '../orders/orders.types';
import { PaymentsService } from '../payments/payments.service';
import {
  isWebhookSimulationEnabled,
  redactSensitivePayload,
} from '../payments/payments.types';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { AddressesService } from '../users/addresses.service';
import { ShippingLocationsService } from './ghn-locations.service';
import {
  SHIPPING_CARRIER_ADAPTER,
  type ShippingCarrierAdapter,
} from './shipping-carrier-adapter.interface';
import {
  assertShippingSecurityConfig,
  computeShipmentEventDedupKey,
  DEFAULT_ITEM_WEIGHT_GRAMS,
  DEFAULT_REQUIRED_NOTE,
  getFallbackShippingFees,
  mapGhnStatusToShipmentStatus,
  MAX_SHIPPING_WEIGHT_GRAMS,
  MIN_SHIPPING_WEIGHT_GRAMS,
  SHIPPING_CARRIER_GHN,
  SHIPPING_FREESHIP_THRESHOLD_VND,
  SHIPPING_SYNC_JOB_TYPE,
  shouldAdvanceShipmentStatus,
  type OrderTrackingResponse,
  type ShipmentLabelFormat,
  type ShipmentResponse,
  type ShipmentTrackingEventResponse,
  type ShippingFeeQuoteResponse,
} from './shipping.types';

export interface CalculateShippingFeeInput {
  address_id?: string;
  province_id?: number;
  district_id?: number | null;
  ward_code?: string;
  items: Array<{ sku_id: string; quantity: number }>;
}

export interface CreateShipmentInput {
  order_id: string;
  weight_gram?: number;
  length_cm?: number;
  width_cm?: number;
  height_cm?: number;
  required_note?: string;
  note?: string;
}

export interface RestockReturnedInput {
  items: Array<{
    sku_id: string;
    restock_qty: number;
    damaged_qty: number;
  }>;
  note?: string;
}

export interface SimulateGhnWebhookInput {
  tracking_code: string;
  status: string;
  description?: string;
  location?: string;
  occurred_at?: string;
}

type ShipmentWithEvents = Shipment & {
  order?: { orderCode: string; shippingFee: bigint };
  trackingEvents?: ShipmentTrackingEvent[];
};

function isPrismaUniqueError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: string }).code === 'P2002'
  );
}

function safeEqual(expected: string, actual: string): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(actual, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

@Injectable()
export class ShippingService implements OnModuleInit {
  private readonly logger = new Logger(ShippingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly locations: ShippingLocationsService,
    private readonly inventory: InventoryService,
    @Inject(forwardRef(() => OrdersService))
    private readonly orders: OrdersService,
    @Inject(forwardRef(() => PaymentsService))
    private readonly payments: PaymentsService,
    @Inject(forwardRef(() => ProductsService))
    private readonly products: ProductsService,
    @Inject(forwardRef(() => AddressesService))
    private readonly addresses: AddressesService,
    @Inject(SHIPPING_CARRIER_ADAPTER)
    private readonly carrier: ShippingCarrierAdapter,
    @Optional() @Inject(JOB_QUEUE) private readonly jobQueue?: JobQueue,
    @Optional() private readonly audit?: AuditService,
  ) {}

  onModuleInit(): void {
    assertShippingSecurityConfig();
    this.jobQueue?.registerHandler(SHIPPING_SYNC_JOB_TYPE, async () => {
      await this.syncStaleShipmentsBatch();
    });
  }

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
      entityType: 'SHIPMENT',
      entityId: targetId,
      newValues: redacted,
    });
  }

  private serializeEvent(ev: ShipmentTrackingEvent): ShipmentTrackingEventResponse {
    return {
      id: ev.id.toString(),
      carrier_status: ev.carrierStatus,
      mapped_status: ev.mappedStatus,
      description: ev.description,
      location: ev.location,
      occurred_at: ev.occurredAt.toISOString(),
      created_at: ev.createdAt.toISOString(),
    };
  }

  private serializeShipment(row: ShipmentWithEvents): ShipmentResponse {
    const orderShippingFee = row.order?.shippingFee;
    const feeVarianceWarning =
      orderShippingFee !== undefined &&
      orderShippingFee > 0n &&
      row.actualCarrierFee * 100n > orderShippingFee * 130n;

    return {
      id: row.id,
      order_id: row.orderId,
      ...(row.order ? { order_code: row.order.orderCode } : {}),
      carrier: row.carrier,
      tracking_code: row.trackingCode,
      status: row.status,
      weight_grams: row.weightGrams,
      cod_amount: Number(row.codAmount),
      actual_carrier_fee: Number(row.actualCarrierFee),
      required_note: row.requiredNote,
      delivery_attempt_count: row.deliveryAttemptCount,
      carrier_incident_flag: row.carrierIncidentFlag,
      pending_warehouse_restock: row.pendingWarehouseRestock,
      restocked_at: row.restockedAt?.toISOString() ?? null,
      restocked_by: row.restockedBy,
      expected_delivery_at: row.expectedDeliveryAt?.toISOString() ?? null,
      picked_up_at: row.pickedUpAt?.toISOString() ?? null,
      delivered_at: row.deliveredAt?.toISOString() ?? null,
      last_synced_at: row.lastSyncedAt.toISOString(),
      created_by: row.createdBy,
      created_at: row.createdAt.toISOString(),
      updated_at: row.updatedAt.toISOString(),
      ...(orderShippingFee !== undefined
        ? { fee_variance_warning: feeVarianceWarning }
        : {}),
      ...(row.trackingEvents
        ? { tracking_events: row.trackingEvents.map((e) => this.serializeEvent(e)) }
        : {}),
    };
  }

  /**
   * Public helper used by OrdersService.createOrder() to compute server-authoritative
   * shipping fee via GHN Sandbox/Mock with automatic fallback (FR-08-03, FR-08-04).
   */
  async calculateOrderShippingFee(input: {
    subtotalAmount: bigint;
    totalWeightGrams: number;
    toProvinceId: number;
    toDistrictId?: number | null;
    toWardCode: string;
  }): Promise<{ shippingFee: bigint; source: ShippingFeeSource }> {
    if (input.totalWeightGrams > MAX_SHIPPING_WEIGHT_GRAMS) {
      throw new BusinessException(
        'SHIPPING_WEIGHT_EXCEEDED',
        'Đơn hàng vượt khối lượng tiêu chuẩn giao nhanh (30kg), vui lòng tách thành nhiều đơn hàng nhỏ hơn.',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (input.subtotalAmount >= SHIPPING_FREESHIP_THRESHOLD_VND) {
      return { shippingFee: 0n, source: 'CARRIER' };
    }

    const warehouse = await this.inventory.resolveWarehouse();
    const safeWeight = Math.max(MIN_SHIPPING_WEIGHT_GRAMS, input.totalWeightGrams);

    try {
      const quote = await this.carrier.calculateFee({
        fromProvinceId: warehouse.provinceId,
        fromDistrictId: warehouse.districtId,
        fromWardCode: warehouse.wardCode,
        toProvinceId: input.toProvinceId,
        toDistrictId: input.toDistrictId ?? null,
        toWardCode: input.toWardCode,
        weightGrams: safeWeight,
        insuranceValue: Number(input.subtotalAmount),
      });
      return { shippingFee: quote.shippingFee, source: 'CARRIER' };
    } catch (err) {
      this.logger.warn(
        `GHN calculateFee failed during order creation, using fallback table: ${err instanceof Error ? err.message : String(err)}`,
      );
      const { intraProvinceVnd, interProvinceVnd } = getFallbackShippingFees();
      const fee =
        warehouse.provinceId === input.toProvinceId
          ? intraProvinceVnd
          : interProvinceVnd;
      return { shippingFee: fee, source: 'FALLBACK' };
    }
  }

  /**
   * Customer Checkout dynamic shipping fee quote (POST /api/v1/shipping/fee).
   * Supports 2-level default & 3-level legacy mode; falls back safely when GHN errors/times out.
   */
  async calculateFeeForCustomer(
    userId: string,
    input: CalculateShippingFeeInput,
  ): Promise<ShippingFeeQuoteResponse> {
    if (!input.items || input.items.length === 0) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Vui lòng chọn ít nhất 1 sản phẩm để tính phí vận chuyển.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const mode = this.locations.getCurrentMode();
    let toProvinceId: number;
    let toDistrictId: number | null = null;
    let toWardCode: string;

    if (input.address_id) {
      const snapshot = await this.addresses.findAddressSnapshotForUser(
        userId,
        input.address_id,
      );
      toProvinceId = snapshot.province_id;
      toDistrictId = snapshot.district_id;
      toWardCode = snapshot.ward_code;
    } else {
      if (!input.province_id || !input.ward_code?.trim()) {
        throw new BusinessException(
          'ADDRESS_INVALID_LOCATION',
          'Vui lòng cung cấp address_id hoặc bộ địa chỉ Tỉnh/Phường hợp lệ.',
          HttpStatus.BAD_REQUEST,
        );
      }
      const validated = await this.locations.validateAddressLocation(
        {
          provinceId: input.province_id,
          districtId: input.district_id ?? null,
          wardCode: input.ward_code.trim(),
        },
        mode,
      );
      toProvinceId = validated.province.id;
      toDistrictId = validated.district?.id ?? validated.ward.districtId ?? null;
      toWardCode = validated.ward.code;
    }

    // Lookup authoritative SKU weight & price from Catalog
    const skuIds = Array.from(new Set(input.items.map((i) => i.sku_id)));
    const variantsMap = await this.products.findVariantsForCart(skuIds);

    let totalWeightGrams = 0;
    let subtotalAmount = 0n;
    for (const item of input.items) {
      const meta = variantsMap.get(item.sku_id);
      if (!meta || !meta.isPurchasable) {
        throw new BusinessException(
          'CART_SKU_UNAVAILABLE',
          'Một số sản phẩm không còn kinh doanh hoặc không tồn tại.',
          HttpStatus.BAD_REQUEST,
          [{ sku_id: item.sku_id }],
        );
      }
      const unitWeight = meta.weightGrams ?? DEFAULT_ITEM_WEIGHT_GRAMS;
      totalWeightGrams += unitWeight * item.quantity;
      subtotalAmount += BigInt(meta.currentPrice) * BigInt(item.quantity);
    }

    if (totalWeightGrams > MAX_SHIPPING_WEIGHT_GRAMS) {
      throw new BusinessException(
        'SHIPPING_WEIGHT_EXCEEDED',
        'Đơn hàng vượt khối lượng tiêu chuẩn giao nhanh (30kg), vui lòng tách thành nhiều đơn hàng nhỏ hơn.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const warehouse = await this.inventory.resolveWarehouse();
    const safeWeight = Math.max(MIN_SHIPPING_WEIGHT_GRAMS, totalWeightGrams);

    if (subtotalAmount >= SHIPPING_FREESHIP_THRESHOLD_VND) {
      const isIntra = warehouse.provinceId === toProvinceId;
      return {
        carrier: this.carrier.carrierCode,
        service_name: 'Miễn phí vận chuyển (Đơn từ 3.000.000₫)',
        total_weight_gram: safeWeight,
        shipping_fee: 0,
        fee_source: this.carrier.isMock ? 'GHN_MOCK' : 'GHN_LIVE',
        expected_delivery_date: new Date(
          Date.now() + (isIntra ? 2 : 4) * 24 * 60 * 60 * 1000,
        ).toISOString(),
        address_mode: mode,
      };
    }

    try {
      const quote = await this.carrier.calculateFee({
        fromProvinceId: warehouse.provinceId,
        fromDistrictId: warehouse.districtId,
        fromWardCode: warehouse.wardCode,
        toProvinceId,
        toDistrictId,
        toWardCode,
        weightGrams: safeWeight,
        insuranceValue: Number(subtotalAmount),
      });

      return {
        carrier: this.carrier.carrierCode,
        service_name: quote.serviceName,
        total_weight_gram: safeWeight,
        shipping_fee: Number(quote.shippingFee),
        fee_source: quote.feeSource,
        expected_delivery_date: quote.expectedDeliveryDate.toISOString(),
        address_mode: mode,
      };
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'GHN unavailable';
      this.logger.warn(`GHN calculateFee fallback triggered: ${reason}`);
      const { intraProvinceVnd, interProvinceVnd } = getFallbackShippingFees();
      const isIntra = warehouse.provinceId === toProvinceId;
      const fallbackFee = isIntra ? intraProvinceVnd : interProvinceVnd;

      return {
        carrier: this.carrier.carrierCode,
        service_name: isIntra
          ? 'Phí tạm tính nội tỉnh (Dự phòng)'
          : 'Phí tạm tính liên tỉnh (Dự phòng)',
        total_weight_gram: safeWeight,
        shipping_fee: Number(fallbackFee),
        fee_source: 'FALLBACK',
        expected_delivery_date: new Date(
          Date.now() + 4 * 24 * 60 * 60 * 1000,
        ).toISOString(),
        address_mode: mode,
        fallback_reason: 'GHN Sandbox tạm gián đoạn, áp dụng bảng phí dự phòng.',
      };
    }
  }

  /**
   * Admin/Staff: Create GHN Shipment for a CONFIRMED/PACKING order (UC-08-03, BR-08-01, BR-08-03).
   * Enforces max 1 active shipment per order via DB partial unique index `uq_shipments_one_active_per_order`.
   */
  async createShipment(
    actorId: string,
    input: CreateShipmentInput,
    actorRole?: string,
  ): Promise<ShipmentResponse> {
    const order = await this.orders.getOrderForShipment(input.order_id);

    if (order.orderStatus !== 'CONFIRMED' && order.orderStatus !== 'PACKING') {
      throw new BusinessException(
        'ORDER_INVALID_TRANSITION',
        'Chỉ được tạo vận đơn cho đơn hàng ở trạng thái CONFIRMED hoặc PACKING.',
        HttpStatus.CONFLICT,
      );
    }

    if (order.paymentMethod === 'ZALOPAY' && order.paymentStatus !== 'PAID') {
      throw new BusinessException(
        'ORDER_INVALID_TRANSITION',
        'Đơn thanh toán ZaloPay phải đạt trạng thái PAID trước khi tạo vận đơn GHN.',
        HttpStatus.CONFLICT,
      );
    }

    const existingActive = await this.prisma.shipment.findFirst({
      where: { orderId: order.id, status: { not: 'CANCELLED' } },
      select: { id: true, trackingCode: true },
    });
    if (existingActive) {
      throw new BusinessException(
        'SHIPMENT_ALREADY_EXISTS',
        `Đơn hàng đã có vận đơn đang hoạt động (${existingActive.trackingCode}).`,
        HttpStatus.CONFLICT,
      );
    }

    const computedWeight = order.items.reduce(
      (sum, item) => sum + item.weightGramsSnapshot * item.quantity,
      0,
    );
    const weightGrams = input.weight_gram ?? Math.max(MIN_SHIPPING_WEIGHT_GRAMS, computedWeight);
    if (weightGrams < MIN_SHIPPING_WEIGHT_GRAMS || weightGrams > MAX_SHIPPING_WEIGHT_GRAMS) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Khối lượng gói hàng phải từ 50g đến 30.000g.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const addressSnapshot =
      order.shippingAddressSnapshot as unknown as ShippingAddressSnapshot;
    const codAmount =
      order.paymentMethod === 'COD' && order.paymentStatus === 'UNPAID'
        ? order.grandTotal
        : 0n;
    const requiredNote = input.required_note?.trim() || DEFAULT_REQUIRED_NOTE;

    const carrierRes = await this.carrier.createShipment({
      clientOrderCode: order.orderCode,
      fromName: order.warehouse.contactName,
      fromPhone: order.warehouse.contactPhone,
      fromAddress: order.warehouse.streetAddress,
      fromProvinceId: order.warehouse.provinceId,
      fromDistrictId: order.warehouse.districtId,
      fromWardCode: order.warehouse.wardCode,
      toName: addressSnapshot.recipient_name,
      toPhone: addressSnapshot.recipient_phone,
      toAddress: `${addressSnapshot.street_address}, ${addressSnapshot.ward_name}, ${addressSnapshot.province_name}`,
      toProvinceId: addressSnapshot.province_id,
      toDistrictId: addressSnapshot.district_id,
      toWardCode: addressSnapshot.ward_code,
      weightGrams,
      lengthCm: input.length_cm ?? 25,
      widthCm: input.width_cm ?? 20,
      heightCm: input.height_cm ?? 10,
      codAmount,
      insuranceValue: order.subtotalAmount,
      requiredNote,
      note: input.note ?? order.customerNote,
      items: order.items.map((item) => ({
        name: item.productNameSnapshot,
        code: item.skuSnapshot,
        quantity: item.quantity,
        price: Number(item.unitPriceSnapshot),
        weightGrams: item.weightGramsSnapshot,
      })),
    });

    const now = new Date();
    const shipmentId = uuidv7();
    const dedupKey = computeShipmentEventDedupKey(
      carrierRes.trackingCode,
      'ready_to_pick',
      now,
    );

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const shipment = await tx.shipment.create({
          data: {
            id: shipmentId,
            orderId: order.id,
            carrier: SHIPPING_CARRIER_GHN,
            trackingCode: carrierRes.trackingCode,
            status: 'READY_TO_PICK',
            weightGrams,
            codAmount,
            actualCarrierFee: carrierRes.actualCarrierFee,
            requiredNote,
            expectedDeliveryAt: carrierRes.expectedDeliveryAt,
            lastSyncedAt: now,
            createdBy: actorId,
            trackingEvents: {
              create: {
                eventDedupKey: dedupKey,
                carrierStatus: 'ready_to_pick',
                mappedStatus: 'READY_TO_PICK',
                description: 'Đã tạo vận đơn GHN, chờ bưu tá đến kho lấy hàng.',
                location: order.warehouse.name,
                occurredAt: now,
              },
            },
          },
          include: {
            trackingEvents: { orderBy: { occurredAt: 'asc' } },
          },
        });

        const historyEntries: Prisma.OrderStatusHistoryCreateManyInput[] = [
          {
            orderId: order.id,
            axis: 'SHIPPING',
            fromStatus: order.shipmentStatus,
            toStatus: 'READY_TO_PICK',
            actorType: 'STAFF',
            actorId,
            reason: `Tạo vận đơn GHN (${carrierRes.trackingCode})`,
          },
        ];
        const nextOrderStatus: OrderStatus | undefined =
          order.orderStatus === 'CONFIRMED' ? 'PACKING' : undefined;
        if (nextOrderStatus) {
          historyEntries.push({
            orderId: order.id,
            axis: 'ORDER',
            fromStatus: order.orderStatus,
            toStatus: nextOrderStatus,
            actorType: 'STAFF',
            actorId,
            reason: 'Chuyển sang đóng gói khi tạo vận đơn GHN',
          });
        }

        await this.orders.syncOrderShipmentInTx(tx, {
          orderId: order.id,
          shipmentStatus: 'READY_TO_PICK',
          nextOrderStatus,
          historyEntries,
        });

        return shipment;
      });

      this.recordAdminAudit(
        'SHIPMENT_CREATED',
        actorId,
        created.id,
        {
          order_id: order.id,
          order_code: order.orderCode,
          tracking_code: created.trackingCode,
          weight_grams: weightGrams,
          actual_carrier_fee: Number(carrierRes.actualCarrierFee),
        },
        actorRole,
      );

      return this.serializeShipment({
        ...created,
        order: { orderCode: order.orderCode, shippingFee: order.shippingFee },
      });
    } catch (err) {
      if (isPrismaUniqueError(err)) {
        throw new BusinessException(
          'SHIPMENT_ALREADY_EXISTS',
          'Đơn hàng đã có vận đơn đang hoạt động (tránh tạo trùng).',
          HttpStatus.CONFLICT,
        );
      }
      throw err;
    }
  }

  /**
   * Admin/Staff: Cancel a GHN shipment before carrier pickup (UC-08-07, BR-08-06).
   */
  async cancelShipment(
    actorId: string,
    shipmentId: string,
    reason?: string,
    actorRole?: string,
  ): Promise<ShipmentResponse> {
    const shipment = await this.prisma.shipment.findUnique({
      where: { id: shipmentId },
    });
    if (!shipment) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy vận đơn.',
        HttpStatus.NOT_FOUND,
      );
    }

    if (shipment.status !== 'READY_TO_PICK' && shipment.status !== 'PICKING') {
      throw new BusinessException(
        'SHIPMENT_ALREADY_PICKED_UP',
        'Vận đơn đã bàn giao cho bưu tá hoặc đã kết thúc, không thể hủy trực tiếp.',
        HttpStatus.CONFLICT,
      );
    }

    const cancelRes = await this.carrier.cancelShipment(shipment.trackingCode);
    if (!cancelRes.cancelled) {
      throw new BusinessException(
        'SHIPMENT_ALREADY_PICKED_UP',
        'GHN xác nhận bưu tá đã lấy hàng nên không thể hủy vận đơn.',
        HttpStatus.CONFLICT,
      );
    }

    const now = new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      const next = await tx.shipment.update({
        where: { id: shipment.id },
        data: {
          status: 'CANCELLED',
          lastSyncedAt: now,
          trackingEvents: {
            create: {
              eventDedupKey: computeShipmentEventDedupKey(
                shipment.trackingCode,
                'cancel',
                now,
              ),
              carrierStatus: 'cancel',
              mappedStatus: 'CANCELLED',
              description: reason?.trim() || 'Nhân viên hủy vận đơn trước khi lấy hàng.',
              occurredAt: now,
            },
          },
        },
        include: { trackingEvents: { orderBy: { occurredAt: 'asc' } } },
      });

      await this.orders.syncOrderShipmentInTx(tx, {
        orderId: shipment.orderId,
        shipmentStatus: 'CANCELLED',
        historyEntries: [
          {
            orderId: shipment.orderId,
            axis: 'SHIPPING',
            fromStatus: shipment.status,
            toStatus: 'CANCELLED',
            actorType: 'STAFF',
            actorId,
            reason: reason?.trim() || 'Hủy vận đơn GHN trước khi bàn giao',
          },
        ],
      });

      return next;
    });

    this.recordAdminAudit(
      'SHIPMENT_CANCELLED',
      actorId,
      shipment.id,
      {
        tracking_code: shipment.trackingCode,
        reason: reason ?? null,
      },
      actorRole,
    );

    return this.serializeShipment(updated);
  }

  /**
   * Table-ownership public API for OrdersService (UC-ORD-04, FR-ORD-14):
   * Cancels an active GHN shipment for an order before carrier pickup.
   * Returns true if a shipment was cancelled, false if none was active,
   * or throws 409 SHIPMENT_ALREADY_PICKED_UP if carrier already picked up.
   */
  async cancelActiveShipmentForOrder(
    actorId: string,
    orderId: string,
    reason?: string,
  ): Promise<boolean> {
    const activeShipment = await this.prisma.shipment.findFirst({
      where: {
        orderId,
        status: { not: 'CANCELLED' },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (!activeShipment) {
      return false;
    }
    await this.cancelShipment(actorId, activeShipment.id, reason);
    return true;
  }

  /** Admin/Staff: Get GHN print label URL (A5 or 80x80). */
  async getPrintLabel(
    shipmentId: string,
    format: ShipmentLabelFormat = 'A5',
  ): Promise<{ shipment_id: string; tracking_code: string; format: ShipmentLabelFormat; label_url: string }> {
    const shipment = await this.prisma.shipment.findUnique({
      where: { id: shipmentId },
    });
    if (!shipment) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy vận đơn.',
        HttpStatus.NOT_FOUND,
      );
    }

    const { labelUrl } = await this.carrier.getPrintLabelUrl(
      shipment.trackingCode,
      format,
    );
    return {
      shipment_id: shipment.id,
      tracking_code: shipment.trackingCode,
      format,
      label_url: labelUrl,
    };
  }

  /**
   * External GHN Webhook handler (POST /api/v1/webhooks/ghn — UC-08-04, BR-08-07).
   * - Verifies token/ShopID and logs raw payload (redacted) to shipping_webhook_logs.
   * - Idempotent via event_dedup_key unique constraint.
   * - Monotonic status progression (never regresses shipment_status).
   * - Atomic side effects: PICKED_UP -> commitStockOut; DELIVERED -> idempotent commitStockOut + COD PAID;
   *   RETURNED -> order CANCELLED + pending_warehouse_restock + REFUND_PENDING (if PAID).
   */
  async handleGhnWebhook(
    headers: Record<string, string | string[] | undefined>,
    rawBody: Record<string, unknown>,
  ): Promise<{ received: true; duplicate: boolean; status: ShipmentStatus | null; outcome: string }> {
    const verification = this.carrier.verifyWebhookRequest(headers, rawBody);
    const parsed = this.carrier.parseWebhookPayload(rawBody);

    if (!verification.valid) {
      await this.prisma.shippingWebhookLog
        .create({
          data: {
            carrier: SHIPPING_CARRIER_GHN,
            trackingCode: parsed.trackingCode || null,
            signatureValid: false,
            duplicateIgnored: false,
            rawPayload: redactSensitivePayload(rawBody) as Prisma.InputJsonValue,
            errorMessage: verification.reason ?? 'Invalid webhook signature/token',
          },
        })
        .catch(() => undefined);

      throw new BusinessException(
        'PAYMENT_SIGNATURE_INVALID',
        'Xác thực token/chữ ký webhook GHN thất bại.',
        HttpStatus.UNAUTHORIZED,
      );
    }

    if (!parsed.trackingCode || !parsed.carrierStatus) {
      await this.prisma.shippingWebhookLog
        .create({
          data: {
            carrier: SHIPPING_CARRIER_GHN,
            trackingCode: parsed.trackingCode || null,
            signatureValid: true,
            duplicateIgnored: false,
            rawPayload: redactSensitivePayload(rawBody) as Prisma.InputJsonValue,
            errorMessage: 'Missing OrderCode or Status in GHN webhook payload',
          },
        })
        .catch(() => undefined);

      throw new BusinessException(
        'VALIDATION_ERROR',
        'Payload webhook GHN thiếu OrderCode hoặc Status.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const result = await this.applyCarrierStatusUpdate({
      trackingCode: parsed.trackingCode,
      carrierStatus: parsed.carrierStatus,
      occurredAt: parsed.occurredAt,
      description: parsed.description,
      location: parsed.location,
      source: 'WEBHOOK',
      actorId: null,
      rawPayloadForLog: rawBody,
    });

    return {
      received: true,
      duplicate: result.duplicate,
      status: result.shipmentStatus,
      outcome: result.outcome,
    };
  }

  /**
   * Admin manual sync/reconcile for a shipment (POST /api/v1/admin/shipments/:id/sync-ghn — ADR-0003).
   */
  async syncShipmentWithGhn(
    shipmentId: string,
    actorId: string | null,
    note?: string,
    actorRole?: string,
  ): Promise<{ shipment: ShipmentResponse; outcome: string; carrier_status: string }> {
    const shipment = await this.prisma.shipment.findUnique({
      where: { id: shipmentId },
    });
    if (!shipment) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy vận đơn.',
        HttpStatus.NOT_FOUND,
      );
    }

    const detail = await this.carrier.getShipmentDetail(shipment.trackingCode);
    const result = await this.applyCarrierStatusUpdate({
      trackingCode: shipment.trackingCode,
      carrierStatus: detail.carrierStatus,
      occurredAt: detail.occurredAt,
      description:
        note?.trim() || detail.description || 'Đồng bộ thủ công từ GHN',
      location: detail.location ?? null,
      source: 'MANUAL_SYNC',
      actorId,
    });

    const refreshed = await this.prisma.shipment.findUniqueOrThrow({
      where: { id: shipment.id },
      include: { trackingEvents: { orderBy: { occurredAt: 'asc' } } },
    });

    if (actorId) {
      this.recordAdminAudit(
        'SHIPMENT_SYNCED_GHN',
        actorId,
        shipment.id,
        {
          tracking_code: shipment.trackingCode,
          carrier_status: detail.carrierStatus,
          outcome: result.outcome,
          note: note ?? null,
        },
        actorRole,
      );
    }

    return {
      shipment: this.serializeShipment(refreshed),
      outcome: result.outcome,
      carrier_status: detail.carrierStatus,
    };
  }

  /**
   * Admin manual reconcile by orderId (POST /api/v1/admin/orders/:id/reconcile-shipment).
   */
  async reconcileOrderShipment(
    orderId: string,
    actorId: string,
    shipmentId?: string,
    note?: string,
    actorRole?: string,
  ): Promise<{ shipment: ShipmentResponse; outcome: string; carrier_status: string }> {
    const target = shipmentId
      ? await this.prisma.shipment.findFirst({
          where: { id: shipmentId, orderId },
        })
      : await this.prisma.shipment.findFirst({
          where: { orderId, status: { not: 'CANCELLED' } },
          orderBy: { createdAt: 'desc' },
        });

    if (!target) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Đơn hàng chưa có vận đơn đang hoạt động để đồng bộ.',
        HttpStatus.NOT_FOUND,
      );
    }

    return this.syncShipmentWithGhn(target.id, actorId, note, actorRole);
  }

  /**
   * Warehouse restock inspection after RETURNED shipment (UC-08-05, BR-08-05).
   */
  async restockReturnedShipment(
    shipmentId: string,
    actorId: string,
    input: RestockReturnedInput,
    actorRole?: string,
  ): Promise<{
    shipment: ShipmentResponse;
    total_restocked_qty: number;
    total_damaged_qty: number;
  }> {
    const shipment = await this.prisma.shipment.findUnique({
      where: { id: shipmentId },
    });
    if (!shipment) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy vận đơn.',
        HttpStatus.NOT_FOUND,
      );
    }

    if (shipment.status !== 'RETURNED' || !shipment.pendingWarehouseRestock) {
      throw new BusinessException(
        'ORDER_INVALID_TRANSITION',
        'Vận đơn không ở trạng thái chờ kiểm nhận nhập lại kho (RETURNED).',
        HttpStatus.CONFLICT,
      );
    }

    const order = await this.orders.getOrderForShipment(shipment.orderId);
    const inputBySku = new Map(input.items.map((i) => [i.sku_id, i]));

    for (const orderItem of order.items) {
      const inspected = inputBySku.get(orderItem.variantId);
      if (
        !inspected ||
        inspected.restock_qty < 0 ||
        inspected.damaged_qty < 0 ||
        inspected.restock_qty + inspected.damaged_qty !== orderItem.quantity
      ) {
        throw new BusinessException(
          'VALIDATION_ERROR',
          'Tổng số lượng nhập lại kho và hàng hư hỏng phải bằng đúng số lượng đã giao cho từng SKU.',
          HttpStatus.BAD_REQUEST,
          [{ sku_id: orderItem.variantId, ordered_qty: orderItem.quantity }],
        );
      }
    }

    const now = new Date();
    const { updatedShipment, totalRestocked, totalDamaged } =
      await this.prisma.$transaction(async (tx) => {
        const restocked = await this.inventory.restockReturnedOrderInTx(tx, {
          warehouseId: order.warehouseId,
          shipmentId: shipment.id,
          trackingCode: shipment.trackingCode,
          actorId,
          note: input.note,
          items: order.items.map((oi) => ({
            variantId: oi.variantId,
            restockQty: inputBySku.get(oi.variantId)!.restock_qty,
          })),
        });

        const damaged = order.items.reduce(
          (sum, oi) => sum + inputBySku.get(oi.variantId)!.damaged_qty,
          0,
        );

        const next = await tx.shipment.update({
          where: { id: shipment.id },
          data: {
            pendingWarehouseRestock: false,
            restockedAt: now,
            restockedBy: actorId,
          },
          include: { trackingEvents: { orderBy: { occurredAt: 'asc' } } },
        });

        return {
          updatedShipment: next,
          totalRestocked: restocked,
          totalDamaged: damaged,
        };
      });

    this.recordAdminAudit(
      'SHIPMENT_RETURNED_RESTOCKED',
      actorId,
      shipment.id,
      {
        order_id: order.id,
        tracking_code: shipment.trackingCode,
        total_restocked_qty: totalRestocked,
        total_damaged_qty: totalDamaged,
        note: input.note ?? null,
      },
      actorRole,
    );

    return {
      shipment: this.serializeShipment(updatedShipment),
      total_restocked_qty: totalRestocked,
      total_damaged_qty: totalDamaged,
    };
  }

  /**
   * Customer tracking timeline for an owned order (anti-IDOR 404).
   */
  async getTrackingForCustomer(
    userId: string,
    orderCode: string,
  ): Promise<OrderTrackingResponse> {
    const order = await this.orders.findOrderSummaryForCustomer(
      userId,
      orderCode,
    );

    const shipment = await this.prisma.shipment.findFirst({
      where: { orderId: order.id },
      orderBy: [{ createdAt: 'desc' }],
      include: { trackingEvents: { orderBy: { occurredAt: 'asc' } } },
    });

    return {
      order_id: order.id,
      order_code: order.orderCode,
      order_status: order.orderStatus,
      payment_status: order.paymentStatus,
      shipment_status: order.shipmentStatus,
      shipment: shipment ? this.serializeShipment(shipment) : null,
      events: shipment
        ? shipment.trackingEvents.map((e) => this.serializeEvent(e))
        : [],
    };
  }

  /** Admin list shipments with pagination & status filter. */
  async listAdminShipments(query: {
    page?: number;
    limit?: number;
    status?: ShipmentStatus;
    tracking_code?: string;
    pending_restock?: boolean;
  }): Promise<{ items: ShipmentResponse[]; meta: PaginationMeta }> {
    const page = Math.max(1, Number.isFinite(query.page) ? Math.floor(query.page!) : 1);
    const limit = Math.min(
      100,
      Math.max(1, Number.isFinite(query.limit) ? Math.floor(query.limit!) : 20),
    );
    const where: Prisma.ShipmentWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.tracking_code?.trim()
        ? {
            trackingCode: {
              contains: query.tracking_code.trim(),
              mode: 'insensitive',
            },
          }
        : {}),
      ...(query.pending_restock !== undefined
        ? { pendingWarehouseRestock: query.pending_restock }
        : {}),
    };

    const [total, rows] = await Promise.all([
      this.prisma.shipment.count({ where }),
      this.prisma.shipment.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
        include: {
          order: { select: { orderCode: true, shippingFee: true } },
        },
      }),
    ]);

    return {
      items: rows.map((r) => this.serializeShipment(r)),
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  /** Non-prod guarded GHN webhook simulator (security_spec.md §5.3). */
  async simulateGhnWebhook(
    actorId: string,
    simSecretHeader: string | undefined,
    input: SimulateGhnWebhookInput,
    actorRole?: string,
  ) {
    if (!isWebhookSimulationEnabled()) {
      throw new BusinessException(
        'AUTH_FORBIDDEN',
        'Endpoint mô phỏng webhook bị tắt trong môi trường hiện tại.',
        HttpStatus.FORBIDDEN,
      );
    }

    const expectedSecret = process.env.WEBHOOK_SIMULATION_SECRET?.trim() ?? '';
    if (
      !expectedSecret ||
      !simSecretHeader ||
      !safeEqual(expectedSecret, simSecretHeader.trim())
    ) {
      throw new BusinessException(
        'AUTH_FORBIDDEN',
        'Thiếu hoặc sai X-Webhook-Sim-Secret.',
        HttpStatus.FORBIDDEN,
      );
    }

    const occurredAt = input.occurred_at ? new Date(input.occurred_at) : new Date();
    const res = await this.applyCarrierStatusUpdate({
      trackingCode: input.tracking_code,
      carrierStatus: input.status,
      occurredAt: Number.isNaN(occurredAt.getTime()) ? new Date() : occurredAt,
      description: input.description ?? `Simulated GHN status: ${input.status}`,
      location: input.location ?? 'GHN Sandbox Simulation',
      source: 'WEBHOOK_SIMULATION',
      actorId,
    });

    this.recordAdminAudit(
      'GHN_WEBHOOK_SIMULATED',
      actorId,
      input.tracking_code,
      {
        status: input.status,
        outcome: res.outcome,
      },
      actorRole,
    );

    return res;
  }

  /** Best-effort background sync for stale in-flight shipments (> 6h since last sync). */
  async syncStaleShipmentsBatch(limit = 20): Promise<{ synced: number }> {
    const cutoff = new Date(Date.now() - 6 * 60 * 60 * 1000);
    const stale = await this.prisma.shipment.findMany({
      where: {
        status: {
          in: [
            'READY_TO_PICK',
            'PICKING',
            'PICKED_UP',
            'IN_TRANSIT',
            'OUT_FOR_DELIVERY',
            'DELIVERY_FAILED',
            'RETURNING',
          ],
        },
        lastSyncedAt: { lt: cutoff },
      },
      orderBy: { lastSyncedAt: 'asc' },
      take: limit,
      select: { id: true },
    });

    let synced = 0;
    for (const s of stale) {
      try {
        await this.syncShipmentWithGhn(s.id, null);
        synced += 1;
      } catch (err) {
        this.logger.warn(
          `Background GHN sync failed for shipment ${s.id}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    return { synced };
  }

  /**
   * Shared idempotent & monotonic carrier status processor used by:
   * - POST /api/v1/webhooks/ghn
   * - POST /api/v1/admin/shipments/:id/sync-ghn
   * - POST /api/v1/admin/webhooks/ghn/simulate
   */
  private async applyCarrierStatusUpdate(input: {
    trackingCode: string;
    carrierStatus: string;
    occurredAt: Date;
    description?: string | null;
    location?: string | null;
    source: 'WEBHOOK' | 'MANUAL_SYNC' | 'WEBHOOK_SIMULATION';
    actorId: string | null;
    rawPayloadForLog?: Record<string, unknown>;
  }): Promise<{
    duplicate: boolean;
    shipmentStatus: ShipmentStatus | null;
    outcome: string;
  }> {
    const mapped = mapGhnStatusToShipmentStatus(input.carrierStatus);
    if (!mapped) {
      if (input.rawPayloadForLog) {
        await this.prisma.shippingWebhookLog
          .create({
            data: {
              carrier: SHIPPING_CARRIER_GHN,
              trackingCode: input.trackingCode,
              signatureValid: true,
              duplicateIgnored: false,
              rawPayload: redactSensitivePayload(
                input.rawPayloadForLog,
              ) as Prisma.InputJsonValue,
              errorMessage: `Unrecognized GHN status: ${input.carrierStatus}`,
            },
          })
          .catch(() => undefined);
      }
      return {
        duplicate: false,
        shipmentStatus: null,
        outcome: `UNMAPPED_STATUS:${input.carrierStatus}`,
      };
    }

    const shipment = await this.prisma.shipment.findUnique({
      where: { trackingCode: input.trackingCode },
    });
    if (!shipment) {
      if (input.rawPayloadForLog) {
        await this.prisma.shippingWebhookLog
          .create({
            data: {
              carrier: SHIPPING_CARRIER_GHN,
              trackingCode: input.trackingCode,
              signatureValid: true,
              duplicateIgnored: false,
              rawPayload: redactSensitivePayload(
                input.rawPayloadForLog,
              ) as Prisma.InputJsonValue,
              errorMessage: 'Shipment tracking_code not found in DB',
            },
          })
          .catch(() => undefined);
      }
      return {
        duplicate: false,
        shipmentStatus: null,
        outcome: 'SHIPMENT_NOT_FOUND',
      };
    }

    const dedupKey = computeShipmentEventDedupKey(
      shipment.trackingCode,
      input.carrierStatus,
      input.occurredAt,
    );

    const existingEvent = await this.prisma.shipmentTrackingEvent.findUnique({
      where: {
        shipmentId_eventDedupKey: {
          shipmentId: shipment.id,
          eventDedupKey: dedupKey,
        },
      },
      select: { id: true },
    });

    if (existingEvent) {
      if (input.rawPayloadForLog) {
        await this.prisma.shippingWebhookLog
          .create({
            data: {
              carrier: SHIPPING_CARRIER_GHN,
              trackingCode: shipment.trackingCode,
              signatureValid: true,
              duplicateIgnored: true,
              rawPayload: redactSensitivePayload(
                input.rawPayloadForLog,
              ) as Prisma.InputJsonValue,
            },
          })
          .catch(() => undefined);
      }
      return {
        duplicate: true,
        shipmentStatus: shipment.status,
        outcome: 'DUPLICATE_IGNORED',
      };
    }

    const now = new Date();
    let postCommitEvent: { eventType: string; payload: Record<string, unknown> } | null = null;

    const txResult = await this.prisma.$transaction(async (tx) => {
      // Lock shipment row to serialize concurrent webhooks / syncs
      if (typeof tx.$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM shipments WHERE id = ${shipment.id}::uuid FOR UPDATE`;
      }

      const locked = await tx.shipment.findUniqueOrThrow({
        where: { id: shipment.id },
      });

      // Re-check dedup inside TX / insert tracking event
      try {
        await tx.shipmentTrackingEvent.create({
          data: {
            shipmentId: locked.id,
            eventDedupKey: dedupKey,
            carrierStatus: input.carrierStatus.trim().toLowerCase(),
            mappedStatus: mapped.mappedStatus,
            description: input.description?.trim() || mapped.defaultDescription,
            location: input.location?.trim() || null,
            occurredAt: input.occurredAt,
          },
        });
      } catch (err) {
        if (isPrismaUniqueError(err)) {
          return {
            duplicate: true,
            shipmentStatus: locked.status,
            outcome: 'DUPLICATE_IGNORED',
          };
        }
        throw err;
      }

      const canAdvance = shouldAdvanceShipmentStatus(
        locked.status,
        mapped.mappedStatus,
      );
      if (!canAdvance) {
        await tx.shipment.update({
          where: { id: locked.id },
          data: { lastSyncedAt: now },
        });
        return {
          duplicate: false,
          shipmentStatus: locked.status,
          outcome: 'OUT_OF_ORDER_LOGGED',
        };
      }

      const order = await this.orders.getOrderForShipment(locked.orderId, tx);
      const nextStatus = mapped.mappedStatus;
      const shipmentUpdate: Prisma.ShipmentUpdateInput = {
        status: nextStatus,
        lastSyncedAt: now,
        ...(mapped.carrierIncident ? { carrierIncidentFlag: true } : {}),
      };

      let nextOrderStatus: OrderStatus | undefined;
      let nextPaymentStatus: PaymentStatus | undefined;
      let pickedUpAt: Date | undefined;
      let deliveredAt: Date | undefined;
      let cancelledAt: Date | undefined;
      let cancelReason: string | undefined;

      const historyEntries: Prisma.OrderStatusHistoryCreateManyInput[] = [
        {
          orderId: order.id,
          axis: 'SHIPPING',
          fromStatus: locked.status,
          toStatus: nextStatus,
          actorType: input.source === 'WEBHOOK' ? 'WEBHOOK' : 'STAFF',
          actorId: input.actorId,
          reason: input.description?.trim() || mapped.defaultDescription,
        },
      ];

      if (nextStatus === 'PICKED_UP') {
        pickedUpAt = input.occurredAt;
        shipmentUpdate.pickedUpAt = input.occurredAt;
        // Order stays PACKING (NEVER SHIPPED — GBR-06); atomically commit physical stock out (BR-08-02)
        await this.inventory.commitStockOut(
          order.id,
          input.actorId,
          order.orderCode,
          tx,
        );
        postCommitEvent = {
          eventType: 'shipment.picked_up',
          payload: {
            order_id: order.id,
            order_code: order.orderCode,
            user_id: order.userId,
            tracking_code: locked.trackingCode,
          },
        };
      } else if (nextStatus === 'OUT_FOR_DELIVERY') {
        postCommitEvent = {
          eventType: 'shipment.out_for_delivery',
          payload: {
            order_id: order.id,
            order_code: order.orderCode,
            user_id: order.userId,
            tracking_code: locked.trackingCode,
          },
        };
      } else if (nextStatus === 'DELIVERED') {
        deliveredAt = input.occurredAt;
        shipmentUpdate.deliveredAt = input.occurredAt;
        nextOrderStatus = 'DELIVERED';

        // Idempotent atomic commitStockOut in case PICKED_UP webhook was missed before DELIVERED
        await this.inventory.commitStockOut(
          order.id,
          input.actorId,
          order.orderCode,
          tx,
        );

        historyEntries.push({
          orderId: order.id,
          axis: 'ORDER',
          fromStatus: order.orderStatus,
          toStatus: 'DELIVERED',
          actorType: input.source === 'WEBHOOK' ? 'WEBHOOK' : 'STAFF',
          actorId: input.actorId,
          reason: 'GHN xác nhận giao hàng thành công',
        });

        // COD order becomes PAID atomically on DELIVERED (FR-07-11)
        if (order.paymentMethod === 'COD' && order.paymentStatus === 'UNPAID') {
          const markedPaid = await this.payments.markCodPaidInTx(tx, order.id);
          if (markedPaid || order.paymentStatus === 'UNPAID') {
            nextPaymentStatus = 'PAID';
            historyEntries.push({
              orderId: order.id,
              axis: 'PAYMENT',
              fromStatus: order.paymentStatus,
              toStatus: 'PAID',
              actorType: input.source === 'WEBHOOK' ? 'WEBHOOK' : 'STAFF',
              actorId: input.actorId,
              reason: 'Thu hộ COD thành công khi giao hàng (GHN)',
            });
          }
        }

        postCommitEvent = {
          eventType: 'shipment.delivered',
          payload: {
            order_id: order.id,
            order_code: order.orderCode,
            user_id: order.userId,
            tracking_code: locked.trackingCode,
          },
        };
      } else if (nextStatus === 'DELIVERY_FAILED') {
        shipmentUpdate.deliveryAttemptCount = { increment: 1 };
        postCommitEvent = {
          eventType: 'shipment.delivery_failed',
          payload: {
            order_id: order.id,
            order_code: order.orderCode,
            user_id: order.userId,
            tracking_code: locked.trackingCode,
            carrier_incident: mapped.carrierIncident,
          },
        };
      } else if (nextStatus === 'RETURNED') {
        shipmentUpdate.pendingWarehouseRestock = true;
        nextOrderStatus = 'CANCELLED';
        cancelledAt = input.occurredAt;
        cancelReason = 'DELIVERY_FAILED_RETURNED';

        // Idempotent atomic commitStockOut in case PICKED_UP webhook was missed before RETURNED
        await this.inventory.commitStockOut(
          order.id,
          input.actorId,
          order.orderCode,
          tx,
        );

        historyEntries.push({
          orderId: order.id,
          axis: 'ORDER',
          fromStatus: order.orderStatus,
          toStatus: 'CANCELLED',
          actorType: input.source === 'WEBHOOK' ? 'WEBHOOK' : 'STAFF',
          actorId: input.actorId,
          reason: 'Giao thất bại — hàng đã hoàn về kho chờ kiểm nhận',
        });

        if (order.paymentStatus === 'PAID') {
          const flagged = await this.payments.markRefundPendingForReturnedOrderInTx(
            tx,
            order.id,
          );
          if (flagged || order.paymentStatus === 'PAID') {
            nextPaymentStatus = 'REFUND_PENDING';
            historyEntries.push({
              orderId: order.id,
              axis: 'PAYMENT',
              fromStatus: order.paymentStatus,
              toStatus: 'REFUND_PENDING',
              actorType: input.source === 'WEBHOOK' ? 'WEBHOOK' : 'STAFF',
              actorId: input.actorId,
              reason: 'Tạo yêu cầu hoàn tiền cho đơn đã thanh toán bị chuyển hoàn',
            });
          }
        }

        postCommitEvent = {
          eventType: 'shipment.returned',
          payload: {
            order_id: order.id,
            order_code: order.orderCode,
            tracking_code: locked.trackingCode,
          },
        };
      }

      await tx.shipment.update({
        where: { id: locked.id },
        data: shipmentUpdate,
      });

      await this.orders.syncOrderShipmentInTx(tx, {
        orderId: order.id,
        shipmentStatus: nextStatus,
        nextOrderStatus,
        nextPaymentStatus,
        pickedUpAt,
        deliveredAt,
        cancelledAt,
        cancelReason,
        historyEntries,
      });

      return {
        duplicate: false,
        shipmentStatus: nextStatus,
        outcome: `UPDATED:${nextStatus}`,
      };
    });

    if (input.rawPayloadForLog) {
      await this.prisma.shippingWebhookLog
        .create({
          data: {
            carrier: SHIPPING_CARRIER_GHN,
            trackingCode: shipment.trackingCode,
            signatureValid: true,
            duplicateIgnored: txResult.duplicate,
            rawPayload: redactSensitivePayload(
              input.rawPayloadForLog,
            ) as Prisma.InputJsonValue,
          },
        })
        .catch(() => undefined);
    }

    if (postCommitEvent && !txResult.duplicate) {
      const ev = postCommitEvent as {
        eventType: string;
        payload: Record<string, unknown>;
      };
      await this.jobQueue
        ?.enqueue({
          jobType: ev.eventType,
          dedupeKey: `${ev.eventType}:${shipment.id}:${dedupKey}`,
          payload: ev.payload as Prisma.InputJsonValue,
        })
        .catch(() => undefined);
    }

    return txResult;
  }
}
