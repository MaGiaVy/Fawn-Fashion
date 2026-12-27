import {
  HttpStatus,
  Inject,
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  buildPaginationMeta,
  BusinessException,
  type PaginationMeta,
} from '../common/api-response';
import { uuidv7 } from '../common/uuidv7';
import { JOB_QUEUE, type JobQueue } from '../job-queue/job-queue.interface';
import { PrismaService } from '../prisma/prisma.service';
import {
  ADJUSTMENT_REASON_CODES,
  computeStockStatus,
  INVENTORY_TX_TYPES,
  LOW_STOCK_ALERT_JOB_TYPE,
  RESERVATION_EXPIRY_JOB_TYPE,
  RESERVATION_TTL_MS,
  type AdjustStockInput,
  type ListInventoryQuery,
  type ListTransactionsQuery,
  type ReserveStockInput,
  type ReserveStockResult,
  type StockInInput,
  type SweepExpiredResult,
  type VariantAvailability,
} from './inventory.types';

type DbClient = Prisma.TransactionClient | PrismaService;

interface UpdatedInventoryRow {
  id: string;
  on_hand_qty: number;
  reserved_qty: number;
  available_qty: number;
  low_stock_threshold: number;
  low_stock_alert_sent: boolean;
  version: number;
}

interface ReleasedReservationRow {
  id: string;
  order_id: string;
  warehouse_id: string;
  variant_id: string;
  qty: number;
}

interface AvailabilityQueryRow {
  warehouse_id: string;
  variant_id: string;
  on_hand_qty: number;
  reserved_qty: number;
  available_qty: number;
  low_stock_threshold: number;
  version: number;
  expired_qty: bigint | number;
}

interface LowStockQueryRow {
  id: string;
  warehouse_id: string;
  variant_id: string;
  sku: string;
  variant_label: string;
  is_active: boolean;
  product_id: string;
  product_name: string;
  product_slug: string;
  product_style_code: string;
  on_hand_qty: number;
  effective_reserved_qty: number;
  effective_available_qty: number;
  sold_qty: number;
  low_stock_threshold: number;
  version: number;
  updated_at: Date;
}

interface PendingLowStockAlert {
  warehouseId: string;
  variantId: string;
  availableQty: number;
  lowStockThreshold: number;
}

const MAX_STOCK_QTY = 100_000;
const MAX_THRESHOLD = 10_000;
const SWEEP_INTERVAL_MS = 60_000;
const ADJUSTMENT_REASON_SET = new Set<string>(ADJUSTMENT_REASON_CODES);
const TX_TYPE_SET = new Set<string>(INVENTORY_TX_TYPES);

@Injectable()
export class InventoryService implements OnModuleInit, OnModuleDestroy {
  private sweepTimer: ReturnType<typeof setInterval> | null = null;
  private isSweeping = false;
  private orderExpiredHandler?: (
    orderId: string,
    reason: string,
    tx?: Prisma.TransactionClient,
  ) => Promise<unknown>;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() @Inject(JOB_QUEUE) private readonly jobQueue?: JobQueue,
  ) {}

  registerOrderExpiredHandler(
    handler: (
      orderId: string,
      reason: string,
      tx?: Prisma.TransactionClient,
    ) => Promise<unknown>,
  ): void {
    this.orderExpiredHandler = handler;
  }

  onModuleInit(): void {
    this.jobQueue?.registerHandler(RESERVATION_EXPIRY_JOB_TYPE, async () => {
      await this.sweepExpiredReservations();
    });

    // Best-effort 60s sweep when app is running (FR-INV-05); skipped in tests and unref'd
    if (process.env.NODE_ENV !== 'test') {
      this.sweepTimer = setInterval(() => {
        if (this.isSweeping) return;
        this.isSweeping = true;
        void this.sweepExpiredReservations()
          .catch(() => undefined)
          .finally(() => {
            this.isSweeping = false;
          });
      }, SWEEP_INTERVAL_MS);
      this.sweepTimer.unref();
    }
  }

  onModuleDestroy(): void {
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = null;
    }
  }

  /** Resolve active warehouse by id, or the single V1.0 default warehouse (BR-INV-12). */
  async resolveWarehouse(warehouseId?: string, db: DbClient = this.prisma) {
    const warehouse = warehouseId
      ? await db.warehouse.findFirst({
          where: { id: warehouseId, isActive: true, deletedAt: null },
        })
      : await db.warehouse.findFirst({
          where: { isDefault: true, isActive: true, deletedAt: null },
        });

    if (!warehouse) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Kho hàng không tồn tại hoặc đang ngừng hoạt động.',
        HttpStatus.NOT_FOUND,
      );
    }
    return warehouse;
  }

  /** Idempotently initialize an inventory_items row (0/0) for a variant at default warehouse. */
  async ensureInventoryItem(
    tx: DbClient,
    variantId: string,
    warehouseId?: string,
  ): Promise<void> {
    const warehouse = warehouseId
      ? { id: warehouseId }
      : await tx.warehouse.findFirst({
          where: { isDefault: true, isActive: true, deletedAt: null },
          select: { id: true },
        });
    if (!warehouse) return;

    await tx.inventoryItem.upsert({
      where: {
        warehouseId_variantId: {
          warehouseId: warehouse.id,
          variantId,
        },
      },
      update: {},
      create: {
        id: uuidv7(),
        warehouseId: warehouse.id,
        variantId,
        onHandQty: 0,
        reservedQty: 0,
        soldQty: 0,
        lowStockThreshold: 5,
        version: 0,
      },
    });
  }

  /** Check whether a variant has any immutable ledger or reservation history (BR-PRD-04). */
  async hasVariantHistory(variantId: string, db: DbClient = this.prisma): Promise<boolean> {
    const [txCount, resCount] = await Promise.all([
      db.inventoryTransaction.count({ where: { variantId } }),
      db.stockReservation.count({ where: { variantId } }),
    ]);
    return txCount > 0 || resCount > 0;
  }

  /** Check whether any variant in a list has inventory ledger or reservation history. */
  async hasAnyVariantHistory(variantIds: string[], db: DbClient = this.prisma): Promise<boolean> {
    if (variantIds.length === 0) return false;
    const [txCount, resCount] = await Promise.all([
      db.inventoryTransaction.count({ where: { variantId: { in: variantIds } } }),
      db.stockReservation.count({ where: { variantId: { in: variantIds } } }),
    ]);
    return txCount > 0 || resCount > 0;
  }

  /** Delete inventory_items for variants with no history (Table Ownership helper for Catalog). */
  async deleteInventoryItemsForVariants(tx: DbClient, variantIds: string[]): Promise<void> {
    if (variantIds.length === 0) return;
    await tx.inventoryItem.deleteMany({ where: { variantId: { in: variantIds } } });
  }

  /**
   * Shared availability read (SRS 3.1A): computes true effective availability
   * treating expired ACTIVE reservations (expires_at <= NOW()) as released even
   * before the best-effort sweep job runs.
   */
  async getAvailabilityMap(
    variantIds: string[],
    warehouseId?: string,
    db: DbClient = this.prisma,
  ): Promise<Map<string, VariantAvailability>> {
    const result = new Map<string, VariantAvailability>();
    const uniqueIds = Array.from(new Set(variantIds));
    if (uniqueIds.length === 0) return result;

    const whFilter = warehouseId
      ? Prisma.sql`wh.id = ${warehouseId}::uuid`
      : Prisma.sql`wh.is_default = TRUE`;

    const rows = await db.$queryRaw<AvailabilityQueryRow[]>`
      SELECT
        ii.warehouse_id,
        ii.variant_id,
        ii.on_hand_qty,
        ii.reserved_qty,
        ii.available_qty,
        ii.low_stock_threshold,
        ii.version,
        COALESCE((
          SELECT SUM(sr.qty)
          FROM stock_reservations sr
          WHERE sr.warehouse_id = ii.warehouse_id
            AND sr.variant_id = ii.variant_id
            AND sr.status = 'ACTIVE'::reservation_status_enum
            AND sr.expires_at IS NOT NULL
            AND sr.expires_at <= NOW()
        ), 0)::bigint AS expired_qty
      FROM inventory_items ii
      JOIN warehouses wh ON wh.id = ii.warehouse_id
        AND wh.is_active = TRUE
        AND wh.deleted_at IS NULL
        AND ${whFilter}
      WHERE ii.variant_id IN (${Prisma.join(uniqueIds.map((id) => Prisma.sql`${id}::uuid`))})
    `;

    for (const row of rows) {
      const expiredQty = Number(row.expired_qty ?? 0);
      const effectiveReserved = Math.max(0, row.reserved_qty - expiredQty);
      const effectiveAvailable = Math.min(row.on_hand_qty, row.available_qty + expiredQty);
      result.set(row.variant_id, {
        warehouseId: row.warehouse_id,
        variantId: row.variant_id,
        onHandQty: row.on_hand_qty,
        reservedQty: effectiveReserved,
        availableQty: effectiveAvailable,
        lowStockThreshold: row.low_stock_threshold,
        version: row.version,
        stockStatus: computeStockStatus(effectiveAvailable, row.low_stock_threshold),
      });
    }

    return result;
  }

  /**
   * Inline Lazy Release (SRS 3.1A / AC-INV-02A):
   * Atomically transitions expired ACTIVE reservations for the given variants
   * to EXPIRED, decrements reserved_qty in variant_id ASC order, and appends
   * RELEASE_EXPIRED rows to inventory_transactions — all inside the caller's TX.
   */
  async releaseExpiredReservationsForVariants(
    tx: Prisma.TransactionClient,
    warehouseId: string,
    variantIds: string[],
  ): Promise<number> {
    if (variantIds.length === 0) return 0;

    const expiredRows = await tx.$queryRaw<ReleasedReservationRow[]>`
      UPDATE stock_reservations
      SET status = 'EXPIRED'::reservation_status_enum,
          updated_at = NOW()
      WHERE warehouse_id = ${warehouseId}::uuid
        AND variant_id IN (${Prisma.join(variantIds.map((id) => Prisma.sql`${id}::uuid`))})
        AND status = 'ACTIVE'::reservation_status_enum
        AND expires_at IS NOT NULL
        AND expires_at <= NOW()
      RETURNING id, order_id, warehouse_id, variant_id, qty
    `;

    if (expiredRows.length === 0) return 0;

    await this.applyReleasedReservations(tx, expiredRows, 'RELEASE_EXPIRED', null, 'Tự động giải phóng giữ hàng quá hạn 15 phút (Inline Lazy Release)');
    if (this.orderExpiredHandler) {
      const expiredOrderIds = Array.from(
        new Set(expiredRows.map((r) => r.order_id)),
      );
      for (const expiredOrderId of expiredOrderIds) {
        await this.orderExpiredHandler(expiredOrderId, 'PAYMENT_TIMEOUT', tx);
      }
    }
    return expiredRows.length;
  }

  /**
   * Atomic Conditional Update stock reservation (UC-INV-02, BR-INV-01, BR-INV-03, BR-INV-04):
   * 1. Deduplicates & sorts items by variant_id ASC (deadlock prevention).
   * 2. Runs Inline Lazy Release for those variants first (no cron dependency).
   * 3. Executes atomic conditional UPDATE checking (on_hand_qty - reserved_qty) >= qty.
   * 4. Creates stock_reservations (15-min TTL for ONLINE; CONFIRMED for COD).
   * 5. Appends immutable RESERVE entries to inventory_transactions.
   */
  async reserveStock(
    input: ReserveStockInput,
    outerTx?: Prisma.TransactionClient,
  ): Promise<ReserveStockResult> {
    if (!input.items || input.items.length === 0) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Danh sách SKU cần giữ hàng không được trống.',
        HttpStatus.BAD_REQUEST,
      );
    }

    // Aggregate duplicate variantIds and sort by variant_id ASC (BR-INV-04)
    const qtyByVariant = new Map<string, number>();
    for (const item of input.items) {
      if (!Number.isInteger(item.qty) || item.qty <= 0) {
        throw new BusinessException(
          'VALIDATION_ERROR',
          'Số lượng giữ hàng phải là số nguyên dương.',
          HttpStatus.BAD_REQUEST,
        );
      }
      qtyByVariant.set(item.variantId, (qtyByVariant.get(item.variantId) ?? 0) + item.qty);
    }
    const sortedItems = Array.from(qtyByVariant.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([variantId, qty]) => ({ variantId, qty }));

    const pendingLowStockAlerts: PendingLowStockAlert[] = [];

    const run = async (tx: Prisma.TransactionClient): Promise<ReserveStockResult> => {
      const warehouse = await this.resolveWarehouse(input.warehouseId, tx);
      const variantIds = sortedItems.map((i) => i.variantId);

      // Step 1: Inline Lazy Release of any expired 15-min holds on these variants
      await this.releaseExpiredReservationsForVariants(tx, warehouse.id, variantIds);

      const expiresAt =
        input.mode === 'ONLINE' ? new Date(Date.now() + RESERVATION_TTL_MS) : null;
      const reservationStatus = input.mode === 'ONLINE' ? 'ACTIVE' : 'CONFIRMED';

      const reservedItems: ReserveStockResult['items'] = [];

      // Step 2: Atomic Conditional Update per SKU in variant_id ASC order
      for (const item of sortedItems) {
        const updated = await tx.$queryRaw<UpdatedInventoryRow[]>`
          UPDATE inventory_items
          SET reserved_qty = reserved_qty + ${item.qty},
              version = version + 1,
              updated_at = NOW()
          WHERE warehouse_id = ${warehouse.id}::uuid
            AND variant_id = ${item.variantId}::uuid
            AND (on_hand_qty - reserved_qty) >= ${item.qty}
          RETURNING
            id,
            on_hand_qty,
            reserved_qty,
            available_qty,
            low_stock_threshold,
            low_stock_alert_sent,
            version
        `;

        if (updated.length === 0) {
          const current = await tx.inventoryItem.findUnique({
            where: {
              warehouseId_variantId: {
                warehouseId: warehouse.id,
                variantId: item.variantId,
              },
            },
            select: { availableQty: true },
          });
          throw new BusinessException(
            'INVENTORY_INSUFFICIENT_STOCK',
            'Sản phẩm không đủ tồn kho khả dụng.',
            HttpStatus.CONFLICT,
            [
              {
                sku_id: item.variantId,
                requested_qty: item.qty,
                available_qty: current?.availableQty ?? 0,
              },
            ],
          );
        }

        const row = updated[0];

        // Step 3: Record reservation
        await tx.stockReservation.create({
          data: {
            id: uuidv7(),
            orderId: input.orderId,
            warehouseId: warehouse.id,
            variantId: item.variantId,
            qty: item.qty,
            status: reservationStatus,
            expiresAt,
          },
        });

        // Step 4: Append immutable ledger entry
        await tx.inventoryTransaction.create({
          data: {
            warehouseId: warehouse.id,
            variantId: item.variantId,
            type: 'RESERVE',
            qtyChange: item.qty,
            onHandBefore: row.on_hand_qty,
            onHandAfter: row.on_hand_qty,
            reservedBefore: row.reserved_qty - item.qty,
            reservedAfter: row.reserved_qty,
            referenceType: 'ORDER',
            referenceId: input.orderId,
            referenceCode: input.orderCode ?? null,
            actorId: input.actorId ?? null,
            note:
              input.mode === 'ONLINE'
                ? 'Giữ hàng thanh toán trực tuyến (hạn 15 phút)'
                : 'Giữ hàng đơn COD',
          },
        });

        // Step 5: Mark low_stock_alert_sent once when crossing threshold (FR-INV-11)
        if (!row.low_stock_alert_sent && row.available_qty <= row.low_stock_threshold) {
          await tx.inventoryItem.update({
            where: { id: row.id },
            data: { lowStockAlertSent: true },
          });
          pendingLowStockAlerts.push({
            warehouseId: warehouse.id,
            variantId: item.variantId,
            availableQty: row.available_qty,
            lowStockThreshold: row.low_stock_threshold,
          });
        }

        reservedItems.push({
          variantId: item.variantId,
          qty: item.qty,
          onHandQty: row.on_hand_qty,
          reservedQty: row.reserved_qty,
          availableQty: row.available_qty,
          version: row.version,
        });
      }

      return {
        warehouseId: warehouse.id,
        expiresAt,
        items: reservedItems,
      };
    };

    const result = await (outerTx ? run(outerTx) : this.prisma.$transaction(run));
    await this.enqueueLowStockAlerts(pendingLowStockAlerts);
    return result;
  }

  /** Confirm ACTIVE reservations for an order (e.g., on successful ZaloPay webhook). Idempotent. */
  async confirmReservation(orderId: string, outerTx?: Prisma.TransactionClient): Promise<number> {
    const run = async (tx: Prisma.TransactionClient) => {
      const updated = await tx.stockReservation.updateMany({
        where: { orderId, status: 'ACTIVE' },
        data: { status: 'CONFIRMED', expiresAt: null },
      });
      return updated.count;
    };
    return outerTx ? run(outerTx) : this.prisma.$transaction(run);
  }

  /** Release ACTIVE/CONFIRMED reservations when an order is cancelled before shipment pickup. Idempotent. */
  async releaseReservation(
    orderId: string,
    actorId: string | null = null,
    note = 'Giải phóng giữ hàng do hủy đơn hàng',
    outerTx?: Prisma.TransactionClient,
  ): Promise<number> {
    const run = async (tx: Prisma.TransactionClient) => {
      const released = await tx.$queryRaw<ReleasedReservationRow[]>`
        UPDATE stock_reservations
        SET status = 'RELEASED'::reservation_status_enum,
            updated_at = NOW()
        WHERE order_id = ${orderId}::uuid
          AND status IN ('ACTIVE'::reservation_status_enum, 'CONFIRMED'::reservation_status_enum)
        RETURNING id, order_id, warehouse_id, variant_id, qty
      `;
      if (released.length === 0) return 0;

      await this.applyReleasedReservations(tx, released, 'RELEASE_CANCELLED', actorId, note);
      return released.length;
    };
    return outerTx ? run(outerTx) : this.prisma.$transaction(run);
  }

  /** Commit STOCK_OUT when an order is handed over to carrier (UC-INV-04). Idempotent. */
  async commitStockOut(
    orderId: string,
    actorId: string | null = null,
    orderCode?: string,
    outerTx?: Prisma.TransactionClient,
  ): Promise<number> {
    const run = async (tx: Prisma.TransactionClient) => {
      const fulfilled = await tx.$queryRaw<ReleasedReservationRow[]>`
        UPDATE stock_reservations
        SET status = 'FULFILLED'::reservation_status_enum,
            updated_at = NOW()
        WHERE order_id = ${orderId}::uuid
          AND status = 'CONFIRMED'::reservation_status_enum
        RETURNING id, order_id, warehouse_id, variant_id, qty
      `;
      if (fulfilled.length === 0) return 0;

      const sorted = [...fulfilled].sort((a, b) => a.variant_id.localeCompare(b.variant_id));
      for (const res of sorted) {
        const updated = await tx.$queryRaw<UpdatedInventoryRow[]>`
          UPDATE inventory_items
          SET on_hand_qty = on_hand_qty - ${res.qty},
              reserved_qty = reserved_qty - ${res.qty},
              sold_qty = sold_qty + ${res.qty},
              version = version + 1,
              updated_at = NOW()
          WHERE warehouse_id = ${res.warehouse_id}::uuid
            AND variant_id = ${res.variant_id}::uuid
            AND on_hand_qty >= ${res.qty}
            AND reserved_qty >= ${res.qty}
          RETURNING
            id, on_hand_qty, reserved_qty, available_qty,
            low_stock_threshold, low_stock_alert_sent, version
        `;
        if (updated.length === 0) {
          throw new BusinessException(
            'INVENTORY_BELOW_RESERVED',
            'Không thể xuất kho do số liệu tồn kho không khớp lượng giữ hàng.',
            HttpStatus.CONFLICT,
          );
        }
        const row = updated[0];
        await tx.inventoryTransaction.create({
          data: {
            warehouseId: res.warehouse_id,
            variantId: res.variant_id,
            type: 'STOCK_OUT',
            qtyChange: -res.qty,
            onHandBefore: row.on_hand_qty + res.qty,
            onHandAfter: row.on_hand_qty,
            reservedBefore: row.reserved_qty + res.qty,
            reservedAfter: row.reserved_qty,
            referenceType: 'ORDER',
            referenceId: orderId,
            referenceCode: orderCode ?? null,
            actorId,
            note: 'Xuất kho bàn giao vận chuyển',
          },
        });
      }
      return sorted.length;
    };
    return outerTx ? run(outerTx) : this.prisma.$transaction(run);
  }

  /**
   * Table-ownership public API for ShippingModule (UC-08-05):
   * Restocks verified good-condition items from a RETURNED shipment into on_hand_qty
   * and appends RETURN_RESTOCK rows to inventory_transactions inside the caller's TX.
   */
  async restockReturnedOrderInTx(
    tx: Prisma.TransactionClient,
    input: {
      warehouseId: string;
      shipmentId: string;
      trackingCode: string;
      actorId: string;
      note?: string | null;
      items: Array<{ variantId: string; restockQty: number }>;
    },
  ): Promise<number> {
    const positiveItems = input.items
      .filter((i) => i.restockQty > 0)
      .sort((a, b) => a.variantId.localeCompare(b.variantId));

    let totalRestocked = 0;
    for (const item of positiveItems) {
      await this.ensureInventoryItem(tx, item.variantId, input.warehouseId);
      const updated = await tx.$queryRaw<UpdatedInventoryRow[]>`
        UPDATE inventory_items
        SET on_hand_qty = on_hand_qty + ${item.restockQty},
            version = version + 1,
            low_stock_alert_sent = CASE
              WHEN (on_hand_qty + ${item.restockQty} - reserved_qty) > low_stock_threshold THEN FALSE
              ELSE low_stock_alert_sent
            END,
            updated_at = NOW()
        WHERE warehouse_id = ${input.warehouseId}::uuid
          AND variant_id = ${item.variantId}::uuid
        RETURNING
          id, on_hand_qty, reserved_qty, available_qty,
          low_stock_threshold, low_stock_alert_sent, version
      `;
      if (updated.length === 0) {
        throw new BusinessException(
          'RESOURCE_NOT_FOUND',
          'Không tìm thấy bản ghi tồn kho để nhập lại hàng hoàn.',
          HttpStatus.NOT_FOUND,
        );
      }
      const row = updated[0];
      await tx.inventoryTransaction.create({
        data: {
          warehouseId: input.warehouseId,
          variantId: item.variantId,
          type: 'RETURN_RESTOCK',
          qtyChange: item.restockQty,
          onHandBefore: row.on_hand_qty - item.restockQty,
          onHandAfter: row.on_hand_qty,
          reservedBefore: row.reserved_qty,
          reservedAfter: row.reserved_qty,
          referenceType: 'SHIPMENT',
          referenceId: input.shipmentId,
          referenceCode: input.trackingCode,
          actorId: input.actorId,
          note: input.note?.trim() || 'Nhập lại kho từ vận đơn giao thất bại hoàn về',
        },
      });
      totalRestocked += item.restockQty;
    }
    return totalRestocked;
  }

  /**
   * Table-ownership public API for ReturnsService (FR-ORD-17, BR-ORD-13):
   * Restocks verified RESELLABLE items from a customer Return Request into on_hand_qty
   * and appends RETURN_RESTOCK rows to inventory_transactions inside the caller's TX.
   * DAMAGED items must NOT be passed with positive restockQty (never added back to sellable stock).
   */
  async restockReturnRequestInTx(
    tx: Prisma.TransactionClient,
    input: {
      warehouseId: string;
      returnRequestId: string;
      returnCode: string;
      actorId: string;
      note?: string | null;
      items: Array<{ variantId: string; restockQty: number }>;
    },
  ): Promise<number> {
    const positiveItems = input.items
      .filter((i) => i.restockQty > 0)
      .sort((a, b) => a.variantId.localeCompare(b.variantId));

    let totalRestocked = 0;
    for (const item of positiveItems) {
      await this.ensureInventoryItem(tx, item.variantId, input.warehouseId);
      const updated = await tx.$queryRaw<UpdatedInventoryRow[]>`
        UPDATE inventory_items
        SET on_hand_qty = on_hand_qty + ${item.restockQty},
            version = version + 1,
            low_stock_alert_sent = CASE
              WHEN (on_hand_qty + ${item.restockQty} - reserved_qty) > low_stock_threshold THEN FALSE
              ELSE low_stock_alert_sent
            END,
            updated_at = NOW()
        WHERE warehouse_id = ${input.warehouseId}::uuid
          AND variant_id = ${item.variantId}::uuid
        RETURNING
          id, on_hand_qty, reserved_qty, available_qty,
          low_stock_threshold, low_stock_alert_sent, version
      `;
      if (updated.length === 0) {
        throw new BusinessException(
          'RESOURCE_NOT_FOUND',
          'Không tìm thấy bản ghi tồn kho để nhập lại hàng hoàn.',
          HttpStatus.NOT_FOUND,
        );
      }
      const row = updated[0];
      await tx.inventoryTransaction.create({
        data: {
          warehouseId: input.warehouseId,
          variantId: item.variantId,
          type: 'RETURN_RESTOCK',
          qtyChange: item.restockQty,
          onHandBefore: row.on_hand_qty - item.restockQty,
          onHandAfter: row.on_hand_qty,
          reservedBefore: row.reserved_qty,
          reservedAfter: row.reserved_qty,
          referenceType: 'RETURN_REQUEST',
          referenceId: input.returnRequestId,
          referenceCode: input.returnCode,
          actorId: input.actorId,
          note: input.note?.trim() || 'Nhập lại kho từ yêu cầu trả hàng đạt chuẩn RESELLABLE',
        },
      });
      totalRestocked += item.restockQty;
    }
    return totalRestocked;
  }

  /**
   * Best-effort / manual sweep of expired 15-min reservations (UC-INV-03, EC-INV-07).
   * Processes each expired order in an independent transaction with WHERE status = 'ACTIVE'
   * so concurrent runs or late webhooks never double-release.
   */
  async sweepExpiredReservations(batchLimit = 100): Promise<SweepExpiredResult> {
    const safeLimit = Math.min(500, Math.max(1, batchLimit));
    const dueOrders = await this.prisma.$queryRaw<Array<{ order_id: string }>>`
      SELECT DISTINCT order_id
      FROM stock_reservations
      WHERE status = 'ACTIVE'::reservation_status_enum
        AND expires_at IS NOT NULL
        AND expires_at <= NOW()
      LIMIT ${safeLimit}
    `;

    let expiredOrdersSwept = 0;
    let expiredReservationsReleased = 0;
    let releasedQtyTotal = 0;

    for (const { order_id: orderId } of dueOrders) {
      const released = await this.prisma.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<ReleasedReservationRow[]>`
          UPDATE stock_reservations
          SET status = 'EXPIRED'::reservation_status_enum,
              updated_at = NOW()
          WHERE order_id = ${orderId}::uuid
            AND status = 'ACTIVE'::reservation_status_enum
            AND expires_at IS NOT NULL
            AND expires_at <= NOW()
          RETURNING id, order_id, warehouse_id, variant_id, qty
        `;
        if (rows.length === 0) return [];

        await this.applyReleasedReservations(
          tx,
          rows,
          'RELEASE_EXPIRED',
          null,
          'Giải phóng giữ hàng quá hạn thanh toán 15 phút',
        );
        if (this.orderExpiredHandler) {
          await this.orderExpiredHandler(orderId, 'PAYMENT_TIMEOUT', tx);
        }
        return rows;
      });

      if (released.length > 0) {
        expiredOrdersSwept += 1;
        expiredReservationsReleased += released.length;
        releasedQtyTotal += released.reduce((sum, r) => sum + r.qty, 0);
      }
    }

    return {
      expired_orders_swept: expiredOrdersSwept,
      expired_reservations_released: expiredReservationsReleased,
      released_qty_total: releasedQtyTotal,
    };
  }

  /** Admin: Stock-in one or more SKUs sorted by variant_id ASC (UC-INV-01). */
  async stockIn(input: StockInInput, actorId: string) {
    if (!input.items || input.items.length === 0) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Phiếu nhập kho phải có ít nhất 1 dòng SKU.',
        HttpStatus.BAD_REQUEST,
      );
    }

    for (const item of input.items) {
      if (!Number.isInteger(item.qty) || item.qty < 1 || item.qty > MAX_STOCK_QTY) {
        throw new BusinessException(
          'VALIDATION_ERROR',
          `Số lượng nhập kho phải từ 1 đến ${MAX_STOCK_QTY}.`,
          HttpStatus.BAD_REQUEST,
        );
      }
      if (!Number.isInteger(item.expected_version) || item.expected_version < 0) {
        throw new BusinessException(
          'VALIDATION_ERROR',
          'expected_version phải là số nguyên không âm.',
          HttpStatus.BAD_REQUEST,
        );
      }
    }

    // Aggregate duplicate sku_id and sort ascending (BR-INV-04)
    const bySku = new Map<string, { qty: number; expectedVersion: number }>();
    for (const item of input.items) {
      const prev = bySku.get(item.sku_id);
      if (prev) {
        if (prev.expectedVersion !== item.expected_version) {
          throw new BusinessException(
            'VALIDATION_ERROR',
            'expected_version phải nhất quán cho cùng một SKU trong phiếu nhập kho.',
            HttpStatus.BAD_REQUEST,
          );
        }
        prev.qty += item.qty;
      } else {
        bySku.set(item.sku_id, {
          qty: item.qty,
          expectedVersion: item.expected_version,
        });
      }
    }
    const sorted = Array.from(bySku.entries()).sort(([a], [b]) => a.localeCompare(b));

    return this.prisma.$transaction(async (tx) => {
      const warehouse = await this.resolveWarehouse(input.warehouse_id, tx);
      const variantIds = sorted.map(([id]) => id);

      const variants = await tx.productVariant.findMany({
        where: { id: { in: variantIds }, deletedAt: null },
        select: { id: true, sku: true },
      });
      if (variants.length !== variantIds.length) {
        throw new BusinessException(
          'RESOURCE_NOT_FOUND',
          'Mã SKU không tồn tại.',
          HttpStatus.NOT_FOUND,
        );
      }
      const skuById = new Map(variants.map((v) => [v.id, v.sku]));

      const results = [];

      for (const [variantId, { qty, expectedVersion }] of sorted) {
        await this.ensureInventoryItem(tx, variantId, warehouse.id);

        const updated = await tx.$queryRaw<UpdatedInventoryRow[]>`
          UPDATE inventory_items
          SET on_hand_qty = on_hand_qty + ${qty},
              version = version + 1,
              low_stock_alert_sent = CASE
                WHEN (on_hand_qty + ${qty} - reserved_qty) > low_stock_threshold THEN FALSE
                ELSE low_stock_alert_sent
              END,
              updated_at = NOW()
          WHERE warehouse_id = ${warehouse.id}::uuid
            AND variant_id = ${variantId}::uuid
            AND version = ${expectedVersion}
          RETURNING
            id, on_hand_qty, reserved_qty, available_qty,
            low_stock_threshold, low_stock_alert_sent, version
        `;

        if (updated.length === 0) {
          throw new BusinessException(
            'INVENTORY_VERSION_CONFLICT',
            'Dữ liệu tồn kho vừa được cập nhật bởi thao tác khác. Vui lòng tải lại trước khi lưu.',
            HttpStatus.CONFLICT,
          );
        }

        const row = updated[0];
        const ledger = await tx.inventoryTransaction.create({
          data: {
            warehouseId: warehouse.id,
            variantId,
            type: 'STOCK_IN',
            qtyChange: qty,
            onHandBefore: row.on_hand_qty - qty,
            onHandAfter: row.on_hand_qty,
            reservedBefore: row.reserved_qty,
            reservedAfter: row.reserved_qty,
            referenceType: 'PURCHASE_RECEIPT',
            referenceCode: input.reference_code?.trim() || null,
            note: input.note?.trim() || null,
            actorId,
          },
        });

        results.push({
          inventory_item_id: row.id,
          sku_id: variantId,
          sku: skuById.get(variantId) ?? '',
          on_hand_qty: row.on_hand_qty,
          reserved_qty: row.reserved_qty,
          available_qty: row.available_qty,
          version: row.version,
          transaction_id: ledger.id.toString(),
        });
      }

      return {
        warehouse_id: warehouse.id,
        reference_code: input.reference_code?.trim() || null,
        items: results,
      };
    });
  }

  /** Admin: Manual inventory adjustment with Optimistic Locking & reason (UC-INV-05). */
  async adjustStock(input: AdjustStockInput, actorId: string) {
    if (
      !Number.isInteger(input.delta_qty) ||
      input.delta_qty === 0 ||
      Math.abs(input.delta_qty) > MAX_STOCK_QTY
    ) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        `Số lượng điều chỉnh phải khác 0 và không vượt quá ±${MAX_STOCK_QTY}.`,
        HttpStatus.BAD_REQUEST,
      );
    }
    if (!ADJUSTMENT_REASON_SET.has(input.reason_code)) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Vui lòng chọn lý do điều chỉnh hợp lệ.',
        HttpStatus.BAD_REQUEST,
      );
    }
    const note = (input.note ?? '').trim();
    if (note.length < 5 || note.length > 500) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Ghi chú điều chỉnh phải từ 5 đến 500 ký tự.',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (!Number.isInteger(input.expected_version) || input.expected_version < 0) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'expected_version là bắt buộc và phải >= 0.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const pendingLowStockAlerts: PendingLowStockAlert[] = [];

    const result = await this.prisma.$transaction(async (tx) => {
      const warehouse = await this.resolveWarehouse(input.warehouse_id, tx);

      const variant = await tx.productVariant.findFirst({
        where: { id: input.sku_id, deletedAt: null },
        select: { id: true, sku: true },
      });
      if (!variant) {
        throw new BusinessException(
          'RESOURCE_NOT_FOUND',
          'Mã SKU không tồn tại.',
          HttpStatus.NOT_FOUND,
        );
      }

      // Inline Lazy Release before checking on_hand_qty + delta_qty >= reserved_qty (SRS §3.1A)
      const releasedCount = await this.releaseExpiredReservationsForVariants(tx, warehouse.id, [
        input.sku_id,
      ]);
      // applyReleasedReservations bumps version by 1 when expired holds were released in this TX
      const effectiveExpectedVersion = input.expected_version + (releasedCount > 0 ? 1 : 0);

      const updated = await tx.$queryRaw<UpdatedInventoryRow[]>`
        UPDATE inventory_items
        SET on_hand_qty = on_hand_qty + ${input.delta_qty},
            version = version + 1,
            low_stock_alert_sent = CASE
              WHEN (on_hand_qty + ${input.delta_qty} - reserved_qty) > low_stock_threshold THEN FALSE
              ELSE low_stock_alert_sent
            END,
            updated_at = NOW()
        WHERE warehouse_id = ${warehouse.id}::uuid
          AND variant_id = ${input.sku_id}::uuid
          AND version = ${effectiveExpectedVersion}
          AND (on_hand_qty + ${input.delta_qty}) >= reserved_qty
        RETURNING
          id, on_hand_qty, reserved_qty, available_qty,
          low_stock_threshold, low_stock_alert_sent, version
      `;

      if (updated.length === 0) {
        const current = await tx.inventoryItem.findUnique({
          where: {
            warehouseId_variantId: {
              warehouseId: warehouse.id,
              variantId: input.sku_id,
            },
          },
          select: { onHandQty: true, reservedQty: true, version: true },
        });
        if (!current) {
          throw new BusinessException(
            'RESOURCE_NOT_FOUND',
            'Không tìm thấy bản ghi tồn kho cho SKU này.',
            HttpStatus.NOT_FOUND,
          );
        }
        if (current.version !== effectiveExpectedVersion) {
          throw new BusinessException(
            'INVENTORY_VERSION_CONFLICT',
            'Dữ liệu tồn kho vừa được cập nhật bởi thao tác khác. Vui lòng tải lại trước khi lưu.',
            HttpStatus.CONFLICT,
            [
              {
                expected_version: input.expected_version,
                current_version: current.version,
                current_on_hand_qty: current.onHandQty,
                current_reserved_qty: current.reservedQty,
              },
            ],
          );
        }
        throw new BusinessException(
          'INVENTORY_BELOW_RESERVED',
          'Số lượng điều chỉnh làm tồn kho nhỏ hơn số lượng đang giữ cho đơn hàng.',
          HttpStatus.BAD_REQUEST,
          [
            {
              current_on_hand_qty: current.onHandQty,
              current_reserved_qty: current.reservedQty,
              delta_qty: input.delta_qty,
            },
          ],
        );
      }

      const row = updated[0];
      const ledger = await tx.inventoryTransaction.create({
        data: {
          warehouseId: warehouse.id,
          variantId: input.sku_id,
          type: 'ADJUSTMENT',
          qtyChange: input.delta_qty,
          onHandBefore: row.on_hand_qty - input.delta_qty,
          onHandAfter: row.on_hand_qty,
          reservedBefore: row.reserved_qty,
          reservedAfter: row.reserved_qty,
          referenceType: 'MANUAL',
          reasonCode: input.reason_code,
          note,
          actorId,
        },
      });

      if (!row.low_stock_alert_sent && row.available_qty <= row.low_stock_threshold) {
        await tx.inventoryItem.update({
          where: { id: row.id },
          data: { lowStockAlertSent: true },
        });
        pendingLowStockAlerts.push({
          warehouseId: warehouse.id,
          variantId: input.sku_id,
          availableQty: row.available_qty,
          lowStockThreshold: row.low_stock_threshold,
        });
      }

      return {
        inventory_item_id: row.id,
        sku_id: variant.id,
        sku: variant.sku,
        on_hand_qty: row.on_hand_qty,
        reserved_qty: row.reserved_qty,
        available_qty: row.available_qty,
        version: row.version,
        transaction_id: ledger.id.toString(),
      };
    });

    await this.enqueueLowStockAlerts(pendingLowStockAlerts);
    return result;
  }

  /** Admin: Update low_stock_threshold with Optimistic Locking. */
  async updateThreshold(
    inventoryItemId: string,
    lowStockThreshold: number,
    expectedVersion: number,
  ) {
    if (!Number.isInteger(lowStockThreshold) || lowStockThreshold < 0 || lowStockThreshold > MAX_THRESHOLD) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        `Ngưỡng cảnh báo sắp hết hàng phải từ 0 đến ${MAX_THRESHOLD}.`,
        HttpStatus.BAD_REQUEST,
      );
    }
    if (!Number.isInteger(expectedVersion) || expectedVersion < 0) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'expected_version là bắt buộc và phải >= 0.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const updated = await this.prisma.$queryRaw<UpdatedInventoryRow[]>`
      UPDATE inventory_items
      SET low_stock_threshold = ${lowStockThreshold},
          version = version + 1,
          updated_at = NOW()
      WHERE id = ${inventoryItemId}::uuid
        AND version = ${expectedVersion}
      RETURNING
        id, on_hand_qty, reserved_qty, available_qty,
        low_stock_threshold, low_stock_alert_sent, version
    `;

    if (updated.length === 0) {
      const exists = await this.prisma.inventoryItem.findUnique({
        where: { id: inventoryItemId },
        select: { id: true, version: true },
      });
      if (!exists) {
        throw new BusinessException(
          'RESOURCE_NOT_FOUND',
          'Không tìm thấy bản ghi tồn kho.',
          HttpStatus.NOT_FOUND,
        );
      }
      throw new BusinessException(
        'INVENTORY_VERSION_CONFLICT',
        'Dữ liệu tồn kho vừa được cập nhật bởi thao tác khác. Vui lòng tải lại trước khi lưu.',
        HttpStatus.CONFLICT,
      );
    }

    const row = updated[0];
    return {
      inventory_item_id: row.id,
      low_stock_threshold: row.low_stock_threshold,
      version: row.version,
    };
  }

  /** Admin: Paginated inventory overview (FR-INV-01). */
  async listInventory(
    query: ListInventoryQuery,
  ): Promise<{ items: unknown[]; meta: PaginationMeta }> {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 20));
    const warehouse = await this.resolveWarehouse(query.warehouse_id);

    const where: Prisma.InventoryItemWhereInput = {
      warehouseId: warehouse.id,
      variant: {
        deletedAt: null,
        ...(query.sku ? { sku: { contains: query.sku.trim().toUpperCase(), mode: 'insensitive' } } : {}),
        ...(query.category_id ? { product: { categoryId: query.category_id, deletedAt: null } } : {}),
      },
    };

    const allRows = await this.prisma.inventoryItem.findMany({
      where,
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      include: {
        variant: {
          select: {
            id: true,
            sku: true,
            variantLabel: true,
            isActive: true,
            product: { select: { id: true, name: true, slug: true, styleCode: true } },
          },
        },
      },
    });

    const availabilityMap = await this.getAvailabilityMap(
      allRows.map((r) => r.variantId),
      warehouse.id,
    );

    const enriched = allRows
      .map((row) => {
        const eff = availabilityMap.get(row.variantId);
        const onHandQty = eff?.onHandQty ?? row.onHandQty;
        const reservedQty = eff?.reservedQty ?? row.reservedQty;
        const availableQty = eff?.availableQty ?? row.availableQty;
        const stockStatus = computeStockStatus(availableQty, row.lowStockThreshold);

        return {
          id: row.id,
          warehouse_id: row.warehouseId,
          sku_id: row.variantId,
          sku: row.variant.sku,
          variant_label: row.variant.variantLabel,
          is_active: row.variant.isActive,
          product: row.variant.product,
          on_hand_qty: onHandQty,
          reserved_qty: reservedQty,
          available_qty: availableQty,
          sold_qty: row.soldQty,
          low_stock_threshold: row.lowStockThreshold,
          stock_status: stockStatus,
          version: row.version,
          updated_at: row.updatedAt.toISOString(),
        };
      })
      .filter((item) => !query.stock_status || item.stock_status === query.stock_status);

    const total = enriched.length;
    const paged = enriched.slice((page - 1) * limit, page * limit);
    return { items: paged, meta: buildPaginationMeta(page, limit, total) };
  }

  /** Admin: Low-stock SKUs filtered & paginated directly in SQL (FR-INV-11). */
  async listLowStock(page = 1, limit = 20, warehouseId?: string) {
    const safePage = Math.max(1, page);
    const safeLimit = Math.min(100, Math.max(1, limit));
    const offset = (safePage - 1) * safeLimit;
    const warehouse = await this.resolveWarehouse(warehouseId);

    const [countRows, rows] = await Promise.all([
      this.prisma.$queryRaw<Array<{ total: bigint | number }>>`
        WITH eff AS (
          SELECT
            ii.on_hand_qty,
            ii.available_qty,
            ii.low_stock_threshold,
            COALESCE((
              SELECT SUM(sr.qty)
              FROM stock_reservations sr
              WHERE sr.warehouse_id = ii.warehouse_id
                AND sr.variant_id = ii.variant_id
                AND sr.status = 'ACTIVE'::reservation_status_enum
                AND sr.expires_at IS NOT NULL
                AND sr.expires_at <= NOW()
            ), 0)::int AS expired_qty
          FROM inventory_items ii
          JOIN product_variants pv ON pv.id = ii.variant_id AND pv.deleted_at IS NULL
          JOIN products p ON p.id = pv.product_id AND p.deleted_at IS NULL
          WHERE ii.warehouse_id = ${warehouse.id}::uuid
        )
        SELECT COUNT(*)::bigint AS total
        FROM eff
        WHERE LEAST(on_hand_qty, available_qty + expired_qty) <= low_stock_threshold
      `,
      this.prisma.$queryRaw<LowStockQueryRow[]>`
        WITH eff AS (
          SELECT
            ii.id,
            ii.warehouse_id,
            ii.variant_id,
            pv.sku,
            pv.variant_label,
            pv.is_active,
            p.id AS product_id,
            p.name AS product_name,
            p.slug AS product_slug,
            p.style_code AS product_style_code,
            ii.on_hand_qty,
            ii.reserved_qty,
            ii.available_qty,
            ii.sold_qty,
            ii.low_stock_threshold,
            ii.version,
            ii.updated_at,
            COALESCE((
              SELECT SUM(sr.qty)
              FROM stock_reservations sr
              WHERE sr.warehouse_id = ii.warehouse_id
                AND sr.variant_id = ii.variant_id
                AND sr.status = 'ACTIVE'::reservation_status_enum
                AND sr.expires_at IS NOT NULL
                AND sr.expires_at <= NOW()
            ), 0)::int AS expired_qty
          FROM inventory_items ii
          JOIN product_variants pv ON pv.id = ii.variant_id AND pv.deleted_at IS NULL
          JOIN products p ON p.id = pv.product_id AND p.deleted_at IS NULL
          WHERE ii.warehouse_id = ${warehouse.id}::uuid
        )
        SELECT
          id,
          warehouse_id,
          variant_id,
          sku,
          variant_label,
          is_active,
          product_id,
          product_name,
          product_slug,
          product_style_code,
          on_hand_qty,
          GREATEST(0, reserved_qty - expired_qty) AS effective_reserved_qty,
          LEAST(on_hand_qty, available_qty + expired_qty) AS effective_available_qty,
          sold_qty,
          low_stock_threshold,
          version,
          updated_at
        FROM eff
        WHERE LEAST(on_hand_qty, available_qty + expired_qty) <= low_stock_threshold
        ORDER BY LEAST(on_hand_qty, available_qty + expired_qty) ASC, updated_at DESC, id DESC
        LIMIT ${safeLimit}
        OFFSET ${offset}
      `,
    ]);

    const total = Number(countRows[0]?.total ?? 0);
    return {
      items: rows.map((row) => ({
        id: row.id,
        warehouse_id: row.warehouse_id,
        sku_id: row.variant_id,
        sku: row.sku,
        variant_label: row.variant_label,
        is_active: row.is_active,
        product: {
          id: row.product_id,
          name: row.product_name,
          slug: row.product_slug,
          style_code: row.product_style_code,
        },
        on_hand_qty: row.on_hand_qty,
        reserved_qty: row.effective_reserved_qty,
        available_qty: row.effective_available_qty,
        sold_qty: row.sold_qty,
        low_stock_threshold: row.low_stock_threshold,
        stock_status: computeStockStatus(row.effective_available_qty, row.low_stock_threshold),
        version: row.version,
        updated_at:
          row.updated_at instanceof Date
            ? row.updated_at.toISOString()
            : new Date(row.updated_at).toISOString(),
      })),
      meta: buildPaginationMeta(safePage, safeLimit, total),
    };
  }

  /** Admin: Query append-only inventory_transactions ledger (FR-INV-12). */
  async listTransactions(
    query: ListTransactionsQuery,
  ): Promise<{ items: unknown[]; meta: PaginationMeta }> {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 20));

    if (query.type && !TX_TYPE_SET.has(query.type)) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Loại giao dịch kho không hợp lệ.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const where: Prisma.InventoryTransactionWhereInput = {
      ...(query.warehouse_id ? { warehouseId: query.warehouse_id } : {}),
      ...(query.sku_id ? { variantId: query.sku_id } : {}),
      ...(query.type ? { type: query.type } : {}),
      ...(query.reference_id ? { referenceId: query.reference_id } : {}),
      ...(query.actor_id ? { actorId: query.actor_id } : {}),
      ...(query.from_date || query.to_date
        ? {
            createdAt: {
              ...(query.from_date ? { gte: new Date(query.from_date) } : {}),
              ...(query.to_date ? { lte: new Date(query.to_date) } : {}),
            },
          }
        : {}),
    };

    const [total, rows] = await Promise.all([
      this.prisma.inventoryTransaction.count({ where }),
      this.prisma.inventoryTransaction.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
        include: {
          variant: { select: { id: true, sku: true, variantLabel: true } },
          actor: { select: { id: true, email: true, fullName: true } },
        },
      }),
    ]);

    return {
      items: rows.map((row) => ({
        id: row.id.toString(),
        warehouse_id: row.warehouseId,
        sku_id: row.variantId,
        sku: row.variant.sku,
        variant_label: row.variant.variantLabel,
        type: row.type,
        qty_change: row.qtyChange,
        on_hand_before: row.onHandBefore,
        on_hand_after: row.onHandAfter,
        reserved_before: row.reservedBefore,
        reserved_after: row.reservedAfter,
        reference_type: row.referenceType,
        reference_id: row.referenceId,
        reference_code: row.referenceCode,
        reason_code: row.reasonCode,
        note: row.note,
        actor: row.actor
          ? { id: row.actor.id, email: row.actor.email, full_name: row.actor.fullName }
          : null,
        created_at: row.createdAt.toISOString(),
      })),
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  async listWarehouses() {
    const rows = await this.prisma.warehouse.findMany({
      where: { deletedAt: null },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
    });
    return rows.map((w) => ({
      id: w.id,
      code: w.code,
      name: w.name,
      contact_name: w.contactName,
      contact_phone: w.contactPhone,
      province_id: w.provinceId,
      district_id: w.districtId,
      ward_code: w.wardCode,
      street_address: w.streetAddress,
      is_default: w.isDefault,
      is_active: w.isActive,
    }));
  }

  private async enqueueLowStockAlerts(alerts: PendingLowStockAlert[]): Promise<void> {
    if (!this.jobQueue || alerts.length === 0) return;
    const dayKey = new Date().toISOString().slice(0, 10);
    for (const alert of alerts) {
      await this.jobQueue.enqueue({
        jobType: LOW_STOCK_ALERT_JOB_TYPE,
        dedupeKey: `low-stock:${alert.warehouseId}:${alert.variantId}:${dayKey}`,
        payload: {
          warehouse_id: alert.warehouseId,
          variant_id: alert.variantId,
          available_qty: alert.availableQty,
          low_stock_threshold: alert.lowStockThreshold,
        },
      });
    }
  }

  /** Helper: decrement reserved_qty in variant_id ASC order and append ledger rows. */
  private async applyReleasedReservations(
    tx: Prisma.TransactionClient,
    releasedRows: ReleasedReservationRow[],
    txType: 'RELEASE_EXPIRED' | 'RELEASE_CANCELLED',
    actorId: string | null,
    note: string,
  ): Promise<void> {
    // Group by (warehouse_id, variant_id) and sort by variant_id ASC (BR-INV-04)
    const grouped = new Map<string, ReleasedReservationRow[]>();
    for (const row of releasedRows) {
      const key = `${row.warehouse_id}|${row.variant_id}`;
      const list = grouped.get(key) ?? [];
      list.push(row);
      grouped.set(key, list);
    }

    const sortedGroups = Array.from(grouped.values()).sort((a, b) =>
      a[0].variant_id.localeCompare(b[0].variant_id),
    );

    for (const group of sortedGroups) {
      const warehouseId = group[0].warehouse_id;
      const variantId = group[0].variant_id;
      const totalQty = group.reduce((sum, r) => sum + r.qty, 0);

      const updated = await tx.$queryRaw<UpdatedInventoryRow[]>`
        UPDATE inventory_items
        SET reserved_qty = reserved_qty - ${totalQty},
            version = version + 1,
            low_stock_alert_sent = CASE
              WHEN (on_hand_qty - (reserved_qty - ${totalQty})) > low_stock_threshold THEN FALSE
              ELSE low_stock_alert_sent
            END,
            updated_at = NOW()
        WHERE warehouse_id = ${warehouseId}::uuid
          AND variant_id = ${variantId}::uuid
          AND reserved_qty >= ${totalQty}
        RETURNING
          id, on_hand_qty, reserved_qty, available_qty,
          low_stock_threshold, low_stock_alert_sent, version
      `;

      if (updated.length === 0) continue;

      const row = updated[0];
      // Track running reserved_before -> reserved_after across each released reservation
      let runningReserved = row.reserved_qty + totalQty;
      for (const res of group) {
        const before = runningReserved;
        const after = runningReserved - res.qty;
        runningReserved = after;
        await tx.inventoryTransaction.create({
          data: {
            warehouseId,
            variantId,
            type: txType,
            qtyChange: -res.qty,
            onHandBefore: row.on_hand_qty,
            onHandAfter: row.on_hand_qty,
            reservedBefore: before,
            reservedAfter: after,
            referenceType: 'ORDER',
            referenceId: res.order_id,
            actorId,
            note,
          },
        });
      }
    }
  }
}
