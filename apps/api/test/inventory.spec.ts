import { ValidationPipe, VersioningType } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import * as jwt from 'jsonwebtoken';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as request from 'supertest';
import { getJwtAccessSecret, JwtAuthGuard } from '../src/auth/jwt-auth.guard';
import { PermissionsGuard } from '../src/auth/permissions.guard';
import {
  ROLE_CODES,
  ROLE_PERMISSION_MATRIX,
  type RoleCode,
} from '../src/auth/rbac.constants';
import { CategoriesService } from '../src/catalog/categories.service';
import { ProductsService } from '../src/catalog/products.service';
import { WishlistService } from '../src/catalog/wishlist.service';
import {
  AdminInventoryController,
  AdminJobsController,
  AdminWarehousesController,
} from '../src/inventory/inventory.controller';
import { InventoryService } from '../src/inventory/inventory.service';
import { LOW_STOCK_ALERT_JOB_TYPE } from '../src/inventory/inventory.types';
import { JOB_QUEUE, type JobQueue } from '../src/job-queue/job-queue.interface';
import { PrismaService } from '../src/prisma/prisma.service';
import { CloudinaryStorageAdapter } from '../src/storage/cloudinary-storage.adapter';

interface InvRow {
  id: string;
  warehouseId: string;
  variantId: string;
  sku: string;
  onHandQty: number;
  reservedQty: number;
  soldQty: number;
  lowStockThreshold: number;
  lowStockAlertSent: boolean;
  version: number;
  updatedAt: Date;
}

interface ResRow {
  id: string;
  orderId: string;
  warehouseId: string;
  variantId: string;
  qty: number;
  status: 'ACTIVE' | 'CONFIRMED' | 'EXPIRED' | 'RELEASED' | 'FULFILLED';
  expiresAt: Date | null;
}

interface TxRow {
  id: bigint;
  warehouseId: string;
  variantId: string;
  type: string;
  qtyChange: number;
  onHandBefore: number;
  onHandAfter: number;
  reservedBefore: number;
  reservedAfter: number;
  referenceType: string | null;
  referenceId: string | null;
  referenceCode: string | null;
  reasonCode: string | null;
  note: string | null;
  actorId: string | null;
  createdAt: Date;
}

function flattenSql(
  strings: readonly string[] | { strings?: readonly string[]; sql?: string; values?: unknown[] },
  args: unknown[],
): { sql: string; values: unknown[] } {
  let sql = '';
  const values: unknown[] = [];
  const visit = (val: unknown) => {
    if (val && typeof val === 'object' && 'strings' in val && 'values' in val) {
      const sub = val as { strings: readonly string[]; values: unknown[] };
      sub.strings.forEach((s, i) => {
        sql += s;
        if (i < sub.values.length) visit(sub.values[i]);
      });
    } else if (val && typeof val === 'object' && 'sql' in val && 'values' in val) {
      const sub = val as { sql: string; values: unknown[] };
      sql += sub.sql;
      values.push(...sub.values);
    } else {
      sql += '?';
      values.push(val);
    }
  };
  if (Array.isArray(strings)) {
    strings.forEach((s, i) => {
      sql += s;
      if (i < args.length) visit(args[i]);
    });
  } else if (typeof strings === 'object' && strings !== null) {
    visit(strings);
  }
  return { sql, values };
}

/**
 * In-memory PostgreSQL-faithful Inventory harness:
 * - Enforces CHECK (on_hand_qty >= 0 AND reserved_qty >= 0 AND on_hand_qty >= reserved_qty)
 * - Simulates PostgreSQL READ COMMITTED atomic row-level locking on UPDATE inventory_items
 * - Records lock acquisition order (variant_id) to assert deadlock-free ASC ordering
 */
function createInventoryHarness() {
  const WH_ID = '01950000-0000-7000-8000-000000000099';
  const items = new Map<string, InvRow>();
  const reservations: ResRow[] = [];
  const transactions: TxRow[] = [];
  const lockOrderLog: string[] = [];
  let nextTxId = 1n;

  const assertCheckConstraint = (row: InvRow) => {
    if (row.onHandQty < 0 || row.reservedQty < 0 || row.onHandQty < row.reservedQty) {
      throw new Error(
        `CHECK constraint chk_inventory_items_non_negative violated: on_hand=${row.onHandQty}, reserved=${row.reservedQty}`,
      );
    }
  };

  const seedVariant = (variantId: string, sku: string, onHandQty: number, reservedQty = 0, version = 1) => {
    const row: InvRow = {
      id: `inv-${variantId}`,
      warehouseId: WH_ID,
      variantId,
      sku,
      onHandQty,
      reservedQty,
      soldQty: 0,
      lowStockThreshold: 5,
      lowStockAlertSent: false,
      version,
      updatedAt: new Date(),
    };
    assertCheckConstraint(row);
    items.set(`${WH_ID}|${variantId}`, row);
    return row;
  };

  const toUpdatedRow = (row: InvRow) => ({
    id: row.id,
    on_hand_qty: row.onHandQty,
    reserved_qty: row.reservedQty,
    available_qty: row.onHandQty - row.reservedQty,
    low_stock_threshold: row.lowStockThreshold,
    low_stock_alert_sent: row.lowStockAlertSent,
    version: row.version,
  });

  const handleQueryRaw = async (
    strings: readonly string[],
    ...args: unknown[]
  ): Promise<unknown[]> => {
    const { sql, values } = flattenSql(strings, args);

    // 1. Inline Lazy Release or Order Sweep UPDATE stock_reservations -> EXPIRED
    if (sql.includes('UPDATE stock_reservations') && sql.includes("'EXPIRED'")) {
      const now = Date.now();
      let matched: ResRow[] = [];
      if (sql.includes('WHERE order_id =')) {
        const orderId = values[0] as string;
        matched = reservations.filter(
          (r) => r.orderId === orderId && r.status === 'ACTIVE' && r.expiresAt !== null && r.expiresAt.getTime() <= now,
        );
      } else {
        const warehouseId = values[0] as string;
        const variantIds = new Set(values.slice(1) as string[]);
        matched = reservations.filter(
          (r) =>
            r.warehouseId === warehouseId &&
            variantIds.has(r.variantId) &&
            r.status === 'ACTIVE' &&
            r.expiresAt !== null &&
            r.expiresAt.getTime() <= now,
        );
      }
      for (const r of matched) {
        r.status = 'EXPIRED';
      }
      return matched.map((r) => ({
        id: r.id,
        order_id: r.orderId,
        warehouse_id: r.warehouseId,
        variant_id: r.variantId,
        qty: r.qty,
      }));
    }

    // 2. Sweep SELECT DISTINCT order_id FROM stock_reservations
    if (sql.includes('SELECT DISTINCT order_id') && sql.includes('FROM stock_reservations')) {
      const now = Date.now();
      const orderIds = Array.from(
        new Set(
          reservations
            .filter((r) => r.status === 'ACTIVE' && r.expiresAt !== null && r.expiresAt.getTime() <= now)
            .map((r) => r.orderId),
        ),
      );
      return orderIds.map((order_id) => ({ order_id }));
    }

    // 3. Atomic Conditional Update for RESERVE: SET reserved_qty = reserved_qty + ?
    if (sql.includes('UPDATE inventory_items') && sql.includes('reserved_qty = reserved_qty +')) {
      const [qty, warehouseId, variantId] = values as [number, string, string];
      lockOrderLog.push(variantId);
      // Yield a microtask to simulate real concurrent arrival before atomic row check
      await Promise.resolve();
      const row = items.get(`${warehouseId}|${variantId}`);
      if (!row || row.onHandQty - row.reservedQty < qty) {
        return [];
      }
      row.reservedQty += qty;
      row.version += 1;
      row.updatedAt = new Date();
      assertCheckConstraint(row);
      return [toUpdatedRow(row)];
    }

    // 4. Release reserved_qty: SET reserved_qty = reserved_qty - ?
    if (sql.includes('UPDATE inventory_items') && sql.includes('reserved_qty = reserved_qty -')) {
      const [qty, , warehouseId, variantId] = values as [number, number, string, string];
      const row = items.get(`${warehouseId}|${variantId}`);
      if (!row || row.reservedQty < qty) return [];
      row.reservedQty -= qty;
      row.version += 1;
      if (row.onHandQty - row.reservedQty > row.lowStockThreshold) {
        row.lowStockAlertSent = false;
      }
      row.updatedAt = new Date();
      assertCheckConstraint(row);
      return [toUpdatedRow(row)];
    }

    // 5. Optimistic-locked ADJUSTMENT: on_hand_qty = on_hand_qty + ? ... AND version = ? AND (on_hand_qty + ?) >= reserved_qty
    if (sql.includes('UPDATE inventory_items') && sql.includes('>= reserved_qty')) {
      const [delta, , warehouseId, variantId, expectedVersion] = values as [
        number,
        number,
        string,
        string,
        number,
      ];
      const row = items.get(`${warehouseId}|${variantId}`);
      if (!row) return [];
      if (row.version !== expectedVersion) return [];
      if (row.onHandQty + delta < row.reservedQty) return [];
      row.onHandQty += delta;
      row.version += 1;
      if (row.onHandQty - row.reservedQty > row.lowStockThreshold) {
        row.lowStockAlertSent = false;
      }
      row.updatedAt = new Date();
      assertCheckConstraint(row);
      return [toUpdatedRow(row)];
    }

    // 6. STOCK_IN: on_hand_qty = on_hand_qty + ? (with optional AND version = ?)
    if (sql.includes('UPDATE inventory_items') && sql.includes('on_hand_qty = on_hand_qty +')) {
      const hasVersion = sql.includes('AND version =');
      const [qty, , warehouseId, variantId, expectedVersion] = values as [
        number,
        number,
        string,
        string,
        number | undefined,
      ];
      const row = items.get(`${warehouseId}|${variantId}`);
      if (!row) return [];
      if (hasVersion && row.version !== expectedVersion) return [];
      row.onHandQty += qty;
      row.version += 1;
      if (row.onHandQty - row.reservedQty > row.lowStockThreshold) {
        row.lowStockAlertSent = false;
      }
      row.updatedAt = new Date();
      assertCheckConstraint(row);
      return [toUpdatedRow(row)];
    }

    // 7. SQL-filtered & paginated listLowStock (WITH eff AS ...)
    if (sql.includes('WITH eff AS') && sql.includes('<= low_stock_threshold')) {
      const now = Date.now();
      const warehouseId = values[0] as string;
      const lowRows = Array.from(items.values())
        .filter((row) => row.warehouseId === warehouseId)
        .map((row) => {
          const expiredQty = reservations
            .filter(
              (r) =>
                r.warehouseId === row.warehouseId &&
                r.variantId === row.variantId &&
                r.status === 'ACTIVE' &&
                r.expiresAt !== null &&
                r.expiresAt.getTime() <= now,
            )
            .reduce((sum, r) => sum + r.qty, 0);
          const effectiveReserved = Math.max(0, row.reservedQty - expiredQty);
          const effectiveAvailable = Math.min(row.onHandQty, row.onHandQty - row.reservedQty + expiredQty);
          return { row, effectiveReserved, effectiveAvailable };
        })
        .filter((x) => x.effectiveAvailable <= x.row.lowStockThreshold)
        .sort(
          (a, b) =>
            a.effectiveAvailable - b.effectiveAvailable ||
            b.row.updatedAt.getTime() - a.row.updatedAt.getTime() ||
            b.row.id.localeCompare(a.row.id),
        );

      if (sql.includes('COUNT(*)::bigint AS total')) {
        return [{ total: BigInt(lowRows.length) }];
      }

      const limit = Number(values[1] ?? 20);
      const offset = Number(values[2] ?? 0);
      return lowRows.slice(offset, offset + limit).map(({ row, effectiveReserved, effectiveAvailable }) => ({
        id: row.id,
        warehouse_id: row.warehouseId,
        variant_id: row.variantId,
        sku: row.sku,
        variant_label: 'Cát Sa Mạc / M',
        is_active: true,
        product_id: 'p-1',
        product_name: 'Blazer Dạ Cát',
        product_slug: 'blazer-da-cat',
        product_style_code: 'FW-BLZ-01',
        on_hand_qty: row.onHandQty,
        effective_reserved_qty: effectiveReserved,
        effective_available_qty: effectiveAvailable,
        sold_qty: row.soldQty,
        low_stock_threshold: row.lowStockThreshold,
        version: row.version,
        updated_at: row.updatedAt,
      }));
    }

    // 8. Shared availability query (getAvailabilityMap)
    if (sql.includes('FROM inventory_items ii') && sql.includes('expired_qty')) {
      const now = Date.now();
      const variantIds = new Set(values.filter((v) => typeof v === 'string') as string[]);
      const rows = [];
      for (const row of items.values()) {
        if (!variantIds.has(row.variantId)) continue;
        const expiredQty = reservations
          .filter(
            (r) =>
              r.warehouseId === row.warehouseId &&
              r.variantId === row.variantId &&
              r.status === 'ACTIVE' &&
              r.expiresAt !== null &&
              r.expiresAt.getTime() <= now,
          )
          .reduce((sum, r) => sum + r.qty, 0);
        rows.push({
          warehouse_id: row.warehouseId,
          variant_id: row.variantId,
          on_hand_qty: row.onHandQty,
          reserved_qty: row.reservedQty,
          available_qty: row.onHandQty - row.reservedQty,
          low_stock_threshold: row.lowStockThreshold,
          version: row.version,
          expired_qty: BigInt(expiredQty),
        });
      }
      return rows;
    }

    return [];
  };

  const prisma: Record<string, unknown> = {
    $queryRaw: jest.fn(handleQueryRaw),
    $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>): Promise<unknown> =>
      fn(prisma),
    ),
    warehouse: {
      findFirst: jest.fn(async () => ({
        id: WH_ID,
        code: 'WH-HCM-01',
        name: 'Kho Trung Tâm TP.HCM',
        contactName: 'Fawn',
        contactPhone: '0901234568',
        provinceId: 202,
        districtId: 1442,
        wardCode: '20101',
        streetAddress: '48 Đồng Khởi',
        isDefault: true,
        isActive: true,
        deletedAt: null,
      })),
      findMany: jest.fn(async () => [
        {
          id: WH_ID,
          code: 'WH-HCM-01',
          name: 'Kho Trung Tâm TP.HCM',
          contactName: 'Fawn',
          contactPhone: '0901234568',
          provinceId: 202,
          districtId: 1442,
          wardCode: '20101',
          streetAddress: '48 Đồng Khởi',
          isDefault: true,
          isActive: true,
        },
      ]),
    },
    productVariant: {
      findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) =>
        where.id.in
          .map((id) => items.get(`${WH_ID}|${id}`))
          .filter((r): r is InvRow => Boolean(r))
          .map((r) => ({ id: r.variantId, sku: r.sku })),
      ),
      findFirst: jest.fn(async ({ where }: { where: { id: string } }) => {
        const row = items.get(`${WH_ID}|${where.id}`);
        return row ? { id: row.variantId, sku: row.sku } : null;
      }),
    },
    inventoryItem: {
      upsert: jest.fn(async ({ where }: { where: { warehouseId_variantId: { warehouseId: string; variantId: string } } }) => {
        const key = `${where.warehouseId_variantId.warehouseId}|${where.warehouseId_variantId.variantId}`;
        if (!items.has(key)) {
          seedVariant(where.warehouseId_variantId.variantId, 'AUTO', 0, 0, 0);
        }
        return items.get(key);
      }),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: Partial<InvRow> }) => {
        for (const row of items.values()) {
          if (row.id === where.id) {
            Object.assign(row, data);
            return row;
          }
        }
        throw new Error(`InventoryItem ${where.id} not found`);
      }),
      findUnique: jest.fn(async ({ where }: { where: { warehouseId_variantId: { warehouseId: string; variantId: string } } }) => {
        const row = items.get(
          `${where.warehouseId_variantId.warehouseId}|${where.warehouseId_variantId.variantId}`,
        );
        if (!row) return null;
        return {
          ...row,
          availableQty: row.onHandQty - row.reservedQty,
        };
      }),
      findMany: jest.fn(async () =>
        Array.from(items.values()).map((r) => ({
          ...r,
          availableQty: r.onHandQty - r.reservedQty,
          variant: {
            id: r.variantId,
            sku: r.sku,
            variantLabel: 'Cát Sa Mạc / M',
            isActive: true,
            product: { id: 'p-1', name: 'Blazer Dạ Cát', slug: 'blazer-da-cat', styleCode: 'FW-BLZ-01' },
          },
        })),
      ),
    },
    stockReservation: {
      create: jest.fn(async ({ data }: { data: ResRow }) => {
        reservations.push({ ...data });
        return data;
      }),
      updateMany: jest.fn(async ({ where, data }: { where: { orderId: string; status: string }; data: Partial<ResRow> }) => {
        let count = 0;
        for (const r of reservations) {
          if (r.orderId === where.orderId && r.status === where.status) {
            Object.assign(r, data);
            count += 1;
          }
        }
        return { count };
      }),
      count: jest.fn(async ({ where }: { where: { variantId: string | { in: string[] } } }) => {
        if (typeof where.variantId === 'string') {
          return reservations.filter((r) => r.variantId === where.variantId).length;
        }
        const set = new Set(where.variantId.in);
        return reservations.filter((r) => set.has(r.variantId)).length;
      }),
    },
    inventoryTransaction: {
      create: jest.fn(async ({ data }: { data: Omit<TxRow, 'id' | 'createdAt'> }) => {
        const row: TxRow = {
          id: nextTxId++,
          warehouseId: data.warehouseId,
          variantId: data.variantId,
          type: data.type,
          qtyChange: data.qtyChange,
          onHandBefore: data.onHandBefore,
          onHandAfter: data.onHandAfter,
          reservedBefore: data.reservedBefore,
          reservedAfter: data.reservedAfter,
          referenceType: data.referenceType ?? null,
          referenceId: data.referenceId ?? null,
          referenceCode: data.referenceCode ?? null,
          reasonCode: data.reasonCode ?? null,
          note: data.note ?? null,
          actorId: data.actorId ?? null,
          createdAt: new Date(),
        };
        transactions.push(row);
        return row;
      }),
      count: jest.fn(async ({ where }: { where?: { variantId?: string | { in: string[] } } }) => {
        if (!where?.variantId) return transactions.length;
        if (typeof where.variantId === 'string') {
          return transactions.filter((t) => t.variantId === where.variantId).length;
        }
        const set = new Set(where.variantId.in);
        return transactions.filter((t) => set.has(t.variantId)).length;
      }),
      findMany: jest.fn(async () =>
        transactions.map((t) => ({
          ...t,
          variant: { id: t.variantId, sku: items.get(`${WH_ID}|${t.variantId}`)?.sku ?? '', variantLabel: 'M' },
          actor: t.actorId ? { id: t.actorId, email: 'wh@fawn.vn', fullName: 'Quản lý kho' } : null,
        })),
      ),
    },
  };

  return {
    WH_ID,
    items,
    reservations,
    transactions,
    lockOrderLog,
    seedVariant,
    prisma: prisma as unknown as PrismaService,
  };
}

describe('Inventory Core: Anti-oversell, Inline Lazy Release, Optimistic Lock & Catalog Integration (Issue #6)', () => {
  const SKU_A = '01950000-0000-7000-9000-000000000001';
  const SKU_B = '01950000-0000-7000-9000-000000000002';

  it('TC-EDGE-01 (Concurrency): 2 simultaneous reserve requests for the last item -> exactly 1 succeeds, 1 gets INSUFFICIENT_STOCK, available never negative', async () => {
    const h = createInventoryHarness();
    h.seedVariant(SKU_A, 'ATB01-DEN-M', 1, 0, 1);
    const service = new InventoryService(h.prisma);

    const results = await Promise.allSettled([
      service.reserveStock({
        orderId: '01950000-0000-7000-b000-000000000001',
        orderCode: 'ORD-001',
        mode: 'ONLINE',
        items: [{ variantId: SKU_A, qty: 1 }],
      }),
      service.reserveStock({
        orderId: '01950000-0000-7000-b000-000000000002',
        orderCode: 'ORD-002',
        mode: 'ONLINE',
        items: [{ variantId: SKU_A, qty: 1 }],
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toMatchObject({ errorCode: 'INVENTORY_INSUFFICIENT_STOCK' });

    const row = h.items.get(`${h.WH_ID}|${SKU_A}`)!;
    expect(row.onHandQty).toBe(1);
    expect(row.reservedQty).toBe(1);
    expect(row.onHandQty - row.reservedQty).toBe(0);
    expect(h.transactions.filter((t) => t.type === 'RESERVE')).toHaveLength(1);
  });

  it('BR-INV-04 (Deadlock prevention): sorts multi-SKU reserve items by variant_id ASC', async () => {
    const h = createInventoryHarness();
    h.seedVariant(SKU_A, 'SKU-A', 5, 0, 1);
    h.seedVariant(SKU_B, 'SKU-B', 5, 0, 1);
    const service = new InventoryService(h.prisma);

    // Caller passes SKU_B before SKU_A
    await service.reserveStock({
      orderId: '01950000-0000-7000-b000-000000000003',
      mode: 'COD',
      items: [
        { variantId: SKU_B, qty: 1 },
        { variantId: SKU_A, qty: 2 },
      ],
    });

    expect(h.lockOrderLog).toEqual([SKU_A, SKU_B]);
    expect(h.reservations.every((r) => r.status === 'CONFIRMED' && r.expiresAt === null)).toBe(true);
  });

  it('AC-INV-02A (Inline Lazy Release): expired 15-min reservation is released inline without cron, allowing next buyer to purchase', async () => {
    const h = createInventoryHarness();
    h.seedVariant(SKU_A, 'ATB01-DEN-M', 1, 1, 2);
    // Simulate an ACTIVE reservation that expired 2 minutes ago (Render Free slept, no cron ran)
    h.reservations.push({
      id: 'res-expired-1',
      orderId: '01950000-0000-7000-b000-000000000010',
      warehouseId: h.WH_ID,
      variantId: SKU_A,
      qty: 1,
      status: 'ACTIVE',
      expiresAt: new Date(Date.now() - 2 * 60 * 1000),
    });

    const service = new InventoryService(h.prisma);

    // 1. Shared availability read treats expired hold as available
    const availMap = await service.getAvailabilityMap([SKU_A]);
    expect(availMap.get(SKU_A)?.availableQty).toBe(1);
    expect(availMap.get(SKU_A)?.reservedQty).toBe(0);

    // 2. Next buyer's reserveStock runs Inline Lazy Release automatically and succeeds!
    const res = await service.reserveStock({
      orderId: '01950000-0000-7000-b000-000000000011',
      orderCode: 'ORD-NEW',
      mode: 'ONLINE',
      items: [{ variantId: SKU_A, qty: 1 }],
    });

    expect(res.items[0].availableQty).toBe(0);
    expect(res.expiresAt).not.toBeNull();
    // Old reservation is now EXPIRED; new reservation is ACTIVE
    expect(h.reservations.find((r) => r.id === 'res-expired-1')?.status).toBe('EXPIRED');
    expect(h.reservations.filter((r) => r.status === 'ACTIVE')).toHaveLength(1);
    // Ledger recorded both RELEASE_EXPIRED and RESERVE
    expect(h.transactions.map((t) => t.type)).toEqual(['RELEASE_EXPIRED', 'RESERVE']);
  });

  it('Optimistic Locking (version) & below-reserved guard on adjustStock and stockIn + immutable ledger', async () => {
    const h = createInventoryHarness();
    h.seedVariant(SKU_A, 'ATB01-DEN-M', 10, 4, 5);
    const service = new InventoryService(h.prisma);

    // Stale expected_version -> 409 INVENTORY_VERSION_CONFLICT
    await expect(
      service.adjustStock(
        {
          sku_id: SKU_A,
          delta_qty: -2,
          reason_code: 'DAMAGED',
          note: 'Phát hiện 2 áo bị rách cổ khi kiểm kho.',
          expected_version: 4,
        },
        'actor-1',
      ),
    ).rejects.toMatchObject({ errorCode: 'INVENTORY_VERSION_CONFLICT' });

    // Reducing on_hand below reserved (10 - 7 = 3 < 4) -> 400 INVENTORY_BELOW_RESERVED
    await expect(
      service.adjustStock(
        {
          sku_id: SKU_A,
          delta_qty: -7,
          reason_code: 'LOST',
          note: 'Thiếu 7 chiếc khi kiểm kê đột xuất.',
          expected_version: 5,
        },
        'actor-1',
      ),
    ).rejects.toMatchObject({ errorCode: 'INVENTORY_BELOW_RESERVED' });

    // Valid adjustment with matching version=5 -> succeeds & increments version to 6 + appends ADJUSTMENT ledger
    const adj = await service.adjustStock(
      {
        sku_id: SKU_A,
        delta_qty: -2,
        reason_code: 'DAMAGED',
        note: 'Phát hiện 2 áo bị rách cổ khi kiểm kho.',
        expected_version: 5,
      },
      'actor-1',
    );
    expect(adj.on_hand_qty).toBe(8);
    expect(adj.reserved_qty).toBe(4);
    expect(adj.available_qty).toBe(4);
    expect(adj.version).toBe(6);

    // Stock-in with stale version=5 -> 409 INVENTORY_VERSION_CONFLICT
    await expect(
      service.stockIn(
        { items: [{ sku_id: SKU_A, qty: 5, expected_version: 5 }] },
        'actor-1',
      ),
    ).rejects.toMatchObject({ errorCode: 'INVENTORY_VERSION_CONFLICT' });

    // Stock-in with matching version=6 -> succeeds & appends STOCK_IN ledger
    const stockInRes = await service.stockIn(
      {
        reference_code: 'PN-202612-001',
        note: 'Nhập bổ sung lô cuối năm',
        items: [{ sku_id: SKU_A, qty: 5, expected_version: 6 }],
      },
      'actor-1',
    );
    expect(stockInRes.items[0].on_hand_qty).toBe(13);
    expect(stockInRes.items[0].version).toBe(7);
    expect(h.transactions.map((t) => t.type)).toEqual(['ADJUSTMENT', 'STOCK_IN']);
  });

  it('Migration SQL enforces DB CHECK constraint (non-negative & reserved <= on_hand) and append-only trigger', () => {
    const migrationSql = readFileSync(
      join(
        __dirname,
        '../prisma/migrations/20261224100000_inventory_ledger_reservations/migration.sql',
      ),
      'utf8',
    );
    expect(migrationSql).toContain('chk_inventory_items_non_negative');
    expect(migrationSql).toContain('"on_hand_qty" >= "reserved_qty"');
    expect(migrationSql).toContain('BEFORE UPDATE OR DELETE ON "inventory_transactions"');
    expect(migrationSql).toContain('trg_inventory_transactions_immutable');
  });

  it('Catalog wiring: ProductsService returns real available_qty, blocks SKU rename & hard-delete when inventory_transactions exist; WishlistService returns real in_stock', async () => {
    const h = createInventoryHarness();
    h.seedVariant(SKU_A, 'FW-BLZ-01-CAT-M', 7, 2, 3); // available = 5
    h.seedVariant(SKU_B, 'FW-BLZ-01-CAT-L', 0, 0, 1); // available = 0
    const inventoryService = new InventoryService(h.prisma);

    // Record 1 inventory transaction on SKU_A so it has history
    await inventoryService.stockIn(
      { items: [{ sku_id: SKU_A, qty: 1, expected_version: 3 }] },
      'actor-1',
    );
    // Now SKU_A has onHand=8, reserved=2, available=6

    const mockCategories = {
      isCategoryChainActive: jest.fn().mockResolvedValue(true),
      getBreadcrumb: jest.fn().mockResolvedValue([]),
    } as unknown as CategoriesService;

    const catalogPrisma = {
      product: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'prod-1',
          categoryId: 'cat-1',
          styleCode: 'FW-BLZ-01',
          name: 'Blazer Dạ Cát',
          slug: 'blazer-da-cat',
          status: 'ACTIVE',
          basePrice: 2_450_000n,
          baseCompareAtPrice: null,
          minPrice: 2_450_000n,
          maxPrice: 2_450_000n,
          totalSold: 0,
          avgRating: 0,
          reviewCount: 0,
          category: { id: 'cat-1', name: 'Blazer', slug: 'blazer' },
          brand: null,
          sizeGuide: null,
          images: [],
          variants: [
            {
              id: SKU_A,
              sku: 'FW-BLZ-01-CAT-M',
              variantLabel: 'Cát / M',
              attributeSignature: 'DEFAULT',
              priceOverride: null,
              compareAtPriceOverride: null,
              weightGrams: 300,
              isDefault: true,
              isActive: true,
              attributeValues: [],
            },
          ],
        }),
      },
      productVariant: {
        findFirst: jest.fn().mockImplementation(async (args: { where?: { id?: string; sku?: string; NOT?: { id?: string } } }) => {
          // Duplicate-SKU precheck query: no duplicate.
          if (args?.where?.sku) return null;
          return {
            id: SKU_A,
            productId: 'prod-1',
            sku: 'FW-BLZ-01-CAT-M',
            isActive: true,
            priceOverride: null,
            compareAtPriceOverride: null,
          };
        }),
      },
      wishlistItem: {
        count: jest.fn().mockResolvedValue(2),
        findMany: jest.fn().mockResolvedValue([
          {
            productId: 'prod-in-stock',
            createdAt: new Date(),
            product: {
              id: 'prod-in-stock',
              name: 'In Stock',
              slug: 'in-stock',
              styleCode: 'IS-1',
              minPrice: 100_000n,
              maxPrice: 100_000n,
              baseCompareAtPrice: null,
              status: 'ACTIVE',
              images: [],
              variants: [{ id: SKU_A }],
            },
          },
          {
            productId: 'prod-out-of-stock',
            createdAt: new Date(),
            product: {
              id: 'prod-out-of-stock',
              name: 'Out Of Stock',
              slug: 'out-of-stock',
              styleCode: 'OOS-1',
              minPrice: 100_000n,
              maxPrice: 100_000n,
              baseCompareAtPrice: null,
              status: 'ACTIVE',
              images: [],
              variants: [{ id: SKU_B }],
            },
          },
        ]),
      },
      $transaction: async (fn: (tx: PrismaService) => Promise<unknown>) => fn(catalogPrisma as unknown as PrismaService),
    } as unknown as PrismaService;
    (catalogPrisma as unknown as { inventoryTransaction: unknown; stockReservation: unknown }).inventoryTransaction =
      (h.prisma as unknown as { inventoryTransaction: unknown }).inventoryTransaction;
    (catalogPrisma as unknown as { stockReservation: unknown }).stockReservation =
      (h.prisma as unknown as { stockReservation: unknown }).stockReservation;

    const productsService = new ProductsService(
      catalogPrisma,
      mockCategories,
      new CloudinaryStorageAdapter(),
      inventoryService,
    );

    // 1. PDP returns real available_qty = 6 (on_hand=8, reserved=2)
    const pdp = await productsService.getPublicBySlug('blazer-da-cat');
    expect(pdp.variants[0].available_qty).toBe(6);
    expect(pdp.variants[0].inventory).toEqual({
      on_hand_qty: 8,
      reserved_qty: 2,
      available_qty: 6,
    });

    // 2. Blocks SKU rename when inventory_transactions exist (BR-PRD-04 -> 409)
    await expect(
      productsService.updateVariant('prod-1', SKU_A, { sku: 'FW-BLZ-01-RENAMED' }),
    ).rejects.toMatchObject({ errorCode: 'SKU_IMMUTABLE_HAS_HISTORY' });

    // 3. Blocks hard-delete when inventory_transactions exist -> 409
    await expect(productsService.softDeleteProduct('prod-1')).rejects.toMatchObject({
      errorCode: 'SKU_IMMUTABLE_HAS_HISTORY',
    });

    // 4. WishlistService returns real in_stock flag (true for SKU_A, false for SKU_B)
    const wishlistService = new WishlistService(catalogPrisma, inventoryService);
    const wl = await wishlistService.list('user-1');
    const wlItems = wl.items as Array<{ product_id: string; product: { in_stock: boolean } }>;
    expect(wlItems.find((i) => i.product_id === 'prod-in-stock')?.product.in_stock).toBe(true);
    expect(wlItems.find((i) => i.product_id === 'prod-out-of-stock')?.product.in_stock).toBe(false);
  });

  it('adjustStock runs Inline Lazy Release on expired 15-min holds before checking reserved_qty (SRS §3.1A)', async () => {
    const h = createInventoryHarness();
    // on_hand=5, reserved=3 (2 expired, 1 active), version=10
    h.seedVariant(SKU_A, 'ATB01-DEN-M', 5, 3, 10);
    h.reservations.push(
      {
        id: 'res-exp-adj',
        orderId: '01950000-0000-7000-b000-000000000021',
        warehouseId: h.WH_ID,
        variantId: SKU_A,
        qty: 2,
        status: 'ACTIVE',
        expiresAt: new Date(Date.now() - 120_000),
      },
      {
        id: 'res-live-adj',
        orderId: '01950000-0000-7000-b000-000000000022',
        warehouseId: h.WH_ID,
        variantId: SKU_A,
        qty: 1,
        status: 'ACTIVE',
        expiresAt: new Date(Date.now() + 600_000),
      },
    );

    const service = new InventoryService(h.prisma);

    // Without lazy release, delta=-3 (5-3=2 < 3) would falsely throw INVENTORY_BELOW_RESERVED.
    // With lazy release, expired qty=2 is released first -> reserved=1, so on_hand=2 >= 1 succeeds!
    const res = await service.adjustStock(
      {
        sku_id: SKU_A,
        delta_qty: -3,
        reason_code: 'DAMAGED',
        note: 'Hỏng 3 sản phẩm do ẩm kho khu B.',
        expected_version: 10,
      },
      'actor-wh',
    );

    expect(res.on_hand_qty).toBe(2);
    expect(res.reserved_qty).toBe(1);
    expect(res.available_qty).toBe(1);
    expect(h.reservations.find((r) => r.id === 'res-exp-adj')?.status).toBe('EXPIRED');
    expect(h.transactions.map((t) => t.type)).toEqual(['RELEASE_EXPIRED', 'ADJUSTMENT']);
  });

  it('listLowStock filters and paginates directly in SQL without a 100-SKU cap', async () => {
    const h = createInventoryHarness();
    // Seed 110 healthy SKUs (available = 20) + 15 low-stock SKUs (available = 2 <= threshold 5)
    for (let i = 1; i <= 110; i++) {
      const id = `01950000-0000-7000-9100-${String(i).padStart(12, '0')}`;
      h.seedVariant(id, `HEALTHY-${i}`, 20, 0, 1);
    }
    for (let i = 1; i <= 15; i++) {
      const id = `01950000-0000-7000-9200-${String(i).padStart(12, '0')}`;
      h.seedVariant(id, `LOW-${i}`, 2, 0, 1);
    }

    const service = new InventoryService(h.prisma);
    const page1 = await service.listLowStock(1, 10);
    const page2 = await service.listLowStock(2, 10);

    expect(page1.meta.total_items).toBe(15);
    expect(page1.items).toHaveLength(10);
    expect(page2.items).toHaveLength(5);
    expect(page2.items.every((item) => item.stock_status === 'LOW_STOCK')).toBe(true);
  });

  it('sets low_stock_alert_sent=true and enqueues low-stock notification once when crossing threshold (FR-INV-11)', async () => {
    const h = createInventoryHarness();
    h.seedVariant(SKU_A, 'ATB01-DEN-M', 6, 0, 1); // threshold = 5
    const enqueueMock = jest.fn().mockResolvedValue({ id: 'job-1' });
    const mockQueue: JobQueue = {
      enqueue: enqueueMock,
      registerHandler: jest.fn(),
      reclaimStaleJobs: jest.fn().mockResolvedValue(0),
      runOnce: jest.fn().mockResolvedValue(0),
    };

    const service = new InventoryService(h.prisma, mockQueue);

    // Reserve 1 -> available drops 6 -> 5 (<= threshold 5) -> enqueues alert once & sets flag
    await service.reserveStock({
      orderId: '01950000-0000-7000-b000-000000000031',
      mode: 'ONLINE',
      items: [{ variantId: SKU_A, qty: 1 }],
    });
    expect(h.items.get(`${h.WH_ID}|${SKU_A}`)?.lowStockAlertSent).toBe(true);
    expect(enqueueMock).toHaveBeenCalledTimes(1);
    expect(enqueueMock).toHaveBeenCalledWith(
      expect.objectContaining({
        jobType: LOW_STOCK_ALERT_JOB_TYPE,
        payload: expect.objectContaining({
          variant_id: SKU_A,
          available_qty: 5,
          low_stock_threshold: 5,
        }),
      }),
    );

    // Reserve another 1 -> available drops 5 -> 4, flag already true -> does NOT spam enqueue
    await service.reserveStock({
      orderId: '01950000-0000-7000-b000-000000000032',
      mode: 'ONLINE',
      items: [{ variantId: SKU_A, qty: 1 }],
    });
    expect(enqueueMock).toHaveBeenCalledTimes(1);
  });
});

describe('Admin Inventory & Manual Job Trigger HTTP RBAC + Idempotency (Issue #6)', () => {
  let app: NestExpressApplication;
  let harness: ReturnType<typeof createInventoryHarness>;
  const SKU_A = '01950000-0000-7000-9000-000000000001';

  const makeToken = (userId: string, role: RoleCode) =>
    jwt.sign(
      { sub: userId, roles: [role], sid: `sid-${userId}`, tv: 1 },
      getJwtAccessSecret(),
      { expiresIn: 900 },
    );

  const usersById: Record<string, { id: string; email: string; fullName: string; role: RoleCode }> = {
    'u-customer': { id: 'u-customer', email: 'c@fawn.vn', fullName: 'Khách', role: ROLE_CODES.CUSTOMER },
    'u-order': { id: 'u-order', email: 'o@fawn.vn', fullName: 'Đơn hàng', role: ROLE_CODES.ORDER_STAFF },
    'u-wh': { id: 'u-wh', email: 'w@fawn.vn', fullName: 'Kho', role: ROLE_CODES.WAREHOUSE_MANAGER },
    'u-admin': { id: 'u-admin', email: 'a@fawn.vn', fullName: 'Admin', role: ROLE_CODES.ADMIN },
  };

  beforeAll(async () => {
    process.env.JWT_ACCESS_SECRET =
      process.env.JWT_ACCESS_SECRET ?? 'fawn-test-jwt-access-secret-key-32chars-min';
    harness = createInventoryHarness();
    harness.seedVariant(SKU_A, 'ATB01-DEN-M', 5, 2, 1);
    harness.reservations.push({
      id: 'res-due-1',
      orderId: '01950000-0000-7000-b000-000000000099',
      warehouseId: harness.WH_ID,
      variantId: SKU_A,
      qty: 2,
      status: 'ACTIVE',
      expiresAt: new Date(Date.now() - 60_000),
    });

    const prismaWithAuth = Object.assign(harness.prisma, {
      userSession: {
        findUnique: jest.fn(({ where }: { where: { id: string } }) =>
          Promise.resolve({
            id: where.id,
            userId: where.id.replace(/^sid-/, ''),
            status: 'ACTIVE',
            expiresAt: new Date(Date.now() + 3600_000),
          }),
        ),
      },
      user: {
        findFirst: jest.fn(({ where }: { where: { id: string } }) => {
          const u = usersById[where.id];
          if (!u) return Promise.resolve(null);
          return Promise.resolve({
            id: u.id,
            email: u.email,
            fullName: u.fullName,
            status: 'ACTIVE',
            tokenVersion: 1,
            deletedAt: null,
            userRoles: [
              {
                role: {
                  code: u.role,
                  rolePermissions: ROLE_PERMISSION_MATRIX[u.role].map((key) => ({
                    permission: { key },
                  })),
                },
              },
            ],
          });
        }),
      },
    });

    const moduleRef = await Test.createTestingModule({
      controllers: [AdminInventoryController, AdminWarehousesController, AdminJobsController],
      providers: [
        InventoryService,
        JwtAuthGuard,
        PermissionsGuard,
        { provide: PrismaService, useValue: prismaWithAuth },
        {
          provide: JOB_QUEUE,
          useValue: {
            registerHandler: jest.fn(),
            runOnce: jest.fn().mockResolvedValue(0),
            enqueue: jest.fn(),
          },
        },
      ],
    }).compile();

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

  it('enforces RBAC on /api/v1/admin/inventory/* endpoints', async () => {
    const customerToken = makeToken('u-customer', ROLE_CODES.CUSTOMER);
    const orderStaffToken = makeToken('u-order', ROLE_CODES.ORDER_STAFF);
    const whToken = makeToken('u-wh', ROLE_CODES.WAREHOUSE_MANAGER);

    // CUSTOMER blocked (403)
    await request(app.getHttpServer())
      .get('/api/v1/admin/inventory')
      .set('Authorization', `Bearer ${customerToken}`)
      .expect(403);

    // ORDER_STAFF can read (200) but cannot stock-in (403)
    await request(app.getHttpServer())
      .get('/api/v1/admin/inventory')
      .set('Authorization', `Bearer ${orderStaffToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .post('/api/v1/admin/inventory/stock-in')
      .set('Authorization', `Bearer ${orderStaffToken}`)
      .send({ items: [{ sku_id: SKU_A, qty: 3, expected_version: 1 }] })
      .expect(403);

    // WAREHOUSE_MANAGER can stock-in (201) & view ledger (200)
    const stockInRes = await request(app.getHttpServer())
      .post('/api/v1/admin/inventory/stock-in')
      .set('Authorization', `Bearer ${whToken}`)
      .send({
        reference_code: 'PN-001',
        items: [{ sku_id: SKU_A, qty: 3, expected_version: 1 }],
      })
      .expect(201);
    expect(stockInRes.body.data.items[0].on_hand_qty).toBe(8);

    const txRes = await request(app.getHttpServer())
      .get('/api/v1/admin/inventory/transactions')
      .set('Authorization', `Bearer ${whToken}`)
      .expect(200);
    expect(txRes.body.data).toHaveLength(1);
    expect(txRes.body.data[0].type).toBe('STOCK_IN');
  });

  it('POST /api/v1/admin/jobs/run-due sweeps expired reservations safely and idempotently (AC #4)', async () => {
    const whToken = makeToken('u-wh', ROLE_CODES.WAREHOUSE_MANAGER);
    const adminToken = makeToken('u-admin', ROLE_CODES.ADMIN);

    // WAREHOUSE_MANAGER does not have system.jobs.manage -> 403
    await request(app.getHttpServer())
      .post('/api/v1/admin/jobs/run-due')
      .set('Authorization', `Bearer ${whToken}`)
      .expect(403);

    // 1st call by ADMIN -> releases the 1 expired reservation (qty = 2)
    const first = await request(app.getHttpServer())
      .post('/api/v1/admin/jobs/run-due')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(first.body.data).toMatchObject({
      expired_orders_swept: 1,
      expired_reservations_released: 1,
      released_qty_total: 2,
    });
    expect(harness.items.get(`${harness.WH_ID}|${SKU_A}`)?.reservedQty).toBe(0);

    // 2nd call by ADMIN -> idempotent (0 released, reserved_qty stays 0)
    const second = await request(app.getHttpServer())
      .post('/api/v1/admin/jobs/run-due')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(second.body.data).toMatchObject({
      expired_orders_swept: 0,
      expired_reservations_released: 0,
      released_qty_total: 0,
    });
    expect(harness.items.get(`${harness.WH_ID}|${SKU_A}`)?.reservedQty).toBe(0);
  });

  it('rejects stock-in when expected_version is missing (AC #6)', async () => {
    const whToken = makeToken('u-wh', ROLE_CODES.WAREHOUSE_MANAGER);

    await request(app.getHttpServer())
      .post('/api/v1/admin/inventory/stock-in')
      .set('Authorization', `Bearer ${whToken}`)
      .send({
        reference_code: 'PN-MISSING-VERSION',
        items: [{ sku_id: SKU_A, qty: 1 }],
      })
      .expect(400);
  });

  it('rejects extra non-whitelisted fields with 400 on admin inventory write routes (security_spec.md §6.4)', async () => {
    const whToken = makeToken('u-wh', ROLE_CODES.WAREHOUSE_MANAGER);
    const adminToken = makeToken('u-admin', ROLE_CODES.ADMIN);

    await request(app.getHttpServer())
      .post('/api/v1/admin/inventory/stock-in')
      .set('Authorization', `Bearer ${whToken}`)
      .send({
        items: [{ sku_id: SKU_A, qty: 1, expected_version: 1, injected: true }],
      })
      .expect(400);

    await request(app.getHttpServer())
      .post('/api/v1/admin/inventory/adjustments')
      .set('Authorization', `Bearer ${whToken}`)
      .send({
        sku_id: SKU_A,
        delta_qty: -1,
        reason_code: 'DAMAGED',
        note: 'Kiểm thử chặn trường thừa DTO',
        expected_version: 1,
        role: 'SUPER_ADMIN',
      })
      .expect(400);

    await request(app.getHttpServer())
      .patch(`/api/v1/admin/inventory/inv-${SKU_A}/threshold`)
      .set('Authorization', `Bearer ${whToken}`)
      .send({
        low_stock_threshold: 5,
        expected_version: 1,
        extra_field: 'nope',
      })
      .expect(400);

    await request(app.getHttpServer())
      .post('/api/v1/admin/jobs/run-due')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ batch_limit: 50, unexpected: 123 })
      .expect(400);
  });
});
