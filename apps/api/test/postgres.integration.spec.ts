import { ProductsService } from '../src/catalog/products.service';
import { CategoriesService } from '../src/catalog/categories.service';
import { CouponService } from '../src/coupon/coupon.service';
import { MockEmailAdapter } from '../src/email/mock-email.adapter';
import { HealthController } from '../src/health/health.controller';
import { InventoryService } from '../src/inventory/inventory.service';
import { PostgresJobQueueService } from '../src/job-queue/postgres-job-queue.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { CloudinaryStorageAdapter } from '../src/storage/cloudinary-storage.adapter';

const runIntegration = Boolean(process.env.DATABASE_URL);
const describeIfDb = runIntegration ? describe : describe.skip;

describeIfDb('PostgreSQL integration (health, extensions, job_queue)', () => {
  let prisma: PrismaService;
  let queue: PostgresJobQueueService;
  let health: HealthController;

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    queue = new PostgresJobQueueService(prisma);
    health = new HealthController(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await prisma.jobQueue.deleteMany();
  });

  it('has pg_trgm and unaccent extensions enabled', async () => {
    const rows = await prisma.$queryRaw<Array<{ extname: string }>>`
      SELECT extname FROM pg_extension WHERE extname IN ('pg_trgm', 'unaccent')
    `;
    const names = rows.map((r) => r.extname).sort();
    expect(names).toEqual(['pg_trgm', 'unaccent']);
  });

  it('GET /health succeeds against real PostgreSQL', async () => {
    const res = await health.check();
    expect(res.status).toBe('ok');
    expect(res.db).toBe('up');
  });

  it('enqueues, deduplicates, claims with SKIP LOCKED, and processes email.send via MockEmailAdapter', async () => {
    const emailAdapter = new MockEmailAdapter();
    queue.registerHandler('email.send', async (job) => {
      await emailAdapter.sendEmail(job.payload as never);
    });

    const first = await queue.enqueue({
      jobType: 'email.send',
      dedupeKey: 'order-1001-confirm',
      payload: {
        to: [{ email: 'buyer@fawn.vn' }],
        subject: 'Đơn hàng #1001',
        htmlContent: '<p>Cảm ơn</p>',
      },
    });
    const duplicate = await queue.enqueue({
      jobType: 'email.send',
      dedupeKey: 'order-1001-confirm',
      payload: { to: [{ email: 'buyer@fawn.vn' }], subject: 'Dup', htmlContent: '<p>Dup</p>' },
    });

    expect(duplicate.id).toBe(first.id);

    const count = await queue.runOnce(5);
    expect(count).toBe(1);
    expect(emailAdapter.getSentMessages()).toHaveLength(1);

    const completed = await prisma.jobQueue.findUniqueOrThrow({ where: { id: first.id } });
    expect(completed.status).toBe('SUCCEEDED');
    expect(completed.completedAt).not.toBeNull();
  });

  it('reclaims hung PROCESSING jobs whose locked_at exceeded threshold', async () => {
    const job = await queue.enqueue({ jobType: 'stale.test', maxAttempts: 3 });
    await prisma.jobQueue.update({
      where: { id: job.id },
      data: {
        status: 'PROCESSING',
        attempts: 1,
        lockedAt: new Date(Date.now() - 600_000),
        lockedBy: 'crashed-worker',
      },
    });

    const reclaimed = await queue.reclaimStaleJobs(60_000);
    expect(reclaimed).toBe(1);

    const updated = await prisma.jobQueue.findUniqueOrThrow({ where: { id: job.id } });
    expect(updated.status).toBe('RETRY_WAITING');
    expect(updated.lockedAt).toBeNull();
    expect(updated.lockedBy).toBeNull();
  });

  it('enforces inventory CHECK constraints, append-only ledger trigger, and real concurrent reserveStock', async () => {
    const inventory = new InventoryService(prisma);
    const defaultWh = await prisma.warehouse.findFirst({ where: { isDefault: true, deletedAt: null } });
    const variant = await prisma.productVariant.findFirst({ where: { deletedAt: null } });
    if (!defaultWh || !variant) return;

    await prisma.stockReservation.deleteMany({ where: { variantId: variant.id } });
    await prisma.inventoryItem.upsert({
      where: { warehouseId_variantId: { warehouseId: defaultWh.id, variantId: variant.id } },
      update: { onHandQty: 1, reservedQty: 0, version: 1 },
      create: {
        id: '01950000-0000-7000-a999-000000000001',
        warehouseId: defaultWh.id,
        variantId: variant.id,
        onHandQty: 1,
        reservedQty: 0,
        version: 1,
      },
    });

    // Real PostgreSQL CHECK constraint blocks reserved_qty > on_hand_qty
    await expect(
      prisma.$executeRaw`
        UPDATE inventory_items
        SET reserved_qty = 2
        WHERE warehouse_id = ${defaultWh.id}::uuid AND variant_id = ${variant.id}::uuid
      `,
    ).rejects.toThrow();

    // Real PostgreSQL concurrency: 2 concurrent reserveStock calls for last item
    const results = await Promise.allSettled([
      inventory.reserveStock({
        orderId: '01950000-0000-7000-c000-000000000001',
        mode: 'ONLINE',
        items: [{ variantId: variant.id, qty: 1 }],
      }),
      inventory.reserveStock({
        orderId: '01950000-0000-7000-c000-000000000002',
        mode: 'ONLINE',
        items: [{ variantId: variant.id, qty: 1 }],
      }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);

    // Append-only trigger blocks UPDATE/DELETE on inventory_transactions
    const latestTx = await prisma.inventoryTransaction.findFirst({
      where: { variantId: variant.id },
      orderBy: { id: 'desc' },
    });
    if (latestTx) {
      await expect(
        prisma.$executeRaw`UPDATE inventory_transactions SET note = 'tampered' WHERE id = ${latestTx.id}`,
      ).rejects.toThrow();
      await expect(
        prisma.$executeRaw`DELETE FROM inventory_transactions WHERE id = ${latestTx.id}`,
      ).rejects.toThrow();
    }
  });

  it('TC-EDGE-08: real PostgreSQL concurrent coupon last-slot race, per-customer advisory lock & releaseUsage', async () => {
    const categories = new CategoriesService(prisma);
    const products = new ProductsService(
      prisma,
      categories,
      new CloudinaryStorageAdapter(),
    );
    const couponService = new CouponService(prisma, products);

    const catId = '01950000-0000-7000-8999-000000000001';
    const prodId = '01950000-0000-7000-8999-000000000002';
    const varId = '01950000-0000-7000-8999-000000000003';
    const userAId = '01950000-0000-7000-8999-000000000011';
    const userBId = '01950000-0000-7000-8999-000000000012';

    await prisma.category.upsert({
      where: { id: catId },
      update: { isActive: true, deletedAt: null, materializedPath: `/${catId}/` },
      create: {
        id: catId,
        name: 'Danh mục Test Edge08',
        slug: 'cat-test-edge08',
        level: 0,
        materializedPath: `/${catId}/`,
        isActive: true,
      },
    });
    await prisma.product.upsert({
      where: { id: prodId },
      update: { status: 'ACTIVE', deletedAt: null, basePrice: 600_000n },
      create: {
        id: prodId,
        categoryId: catId,
        styleCode: 'FW-EDGE-08',
        name: 'Sản phẩm Test Edge08',
        slug: 'sp-test-edge08',
        basePrice: 600_000n,
        minPrice: 600_000n,
        maxPrice: 600_000n,
        status: 'ACTIVE',
      },
    });
    await prisma.productVariant.upsert({
      where: { id: varId },
      update: { isActive: true, deletedAt: null },
      create: {
        id: varId,
        productId: prodId,
        sku: 'FW-EDGE-08-DEF',
        variantLabel: 'Mặc định',
        attributeSignature: 'DEFAULT',
        isDefault: true,
        isActive: true,
      },
    });
    await prisma.user.upsert({
      where: { id: userAId },
      update: { status: 'ACTIVE', deletedAt: null },
      create: {
        id: userAId,
        email: 'edge08-a@fawn.vn',
        passwordHash: '$2b$12$testonlypasswordhashforintegration00000000000000000000',
        fullName: 'Edge08 User A',
        status: 'ACTIVE',
      },
    });
    await prisma.user.upsert({
      where: { id: userBId },
      update: { status: 'ACTIVE', deletedAt: null },
      create: {
        id: userBId,
        email: 'edge08-b@fawn.vn',
        passwordHash: '$2b$12$testonlypasswordhashforintegration00000000000000000000',
        fullName: 'Edge08 User B',
        status: 'ACTIVE',
      },
    });

    const couponId = '01950000-0000-7000-b999-000000000001';
    await prisma.couponUsage.deleteMany({ where: { couponId } });
    await prisma.coupon.upsert({
      where: { id: couponId },
      update: {
        usedCount: 0,
        maxUses: 1,
        maxUsesPerCustomer: 1,
        status: 'ACTIVE',
        startsAt: new Date(Date.now() - 60_000),
        endsAt: new Date(Date.now() + 3_600_000),
      },
      create: {
        id: couponId,
        code: 'EDGELAST1',
        name: 'Last Slot Test',
        discountType: 'FIXED_AMOUNT',
        discountValue: 50_000n,
        minOrderAmount: 0n,
        scopeType: 'ALL_SHOP',
        maxUses: 1,
        usedCount: 0,
        maxUsesPerCustomer: 1,
        isPublic: false,
        status: 'ACTIVE',
        startsAt: new Date(Date.now() - 60_000),
        endsAt: new Date(Date.now() + 3_600_000),
      },
    });

    const orderA = '01950000-0000-7000-d999-000000000001';
    const orderB = '01950000-0000-7000-d999-000000000002';

    const results = await Promise.allSettled([
      prisma.$transaction((tx) =>
        couponService.beginUsage(tx, {
          couponCode: 'EDGELAST1',
          userId: userAId,
          orderId: orderA,
          items: [{ sku_id: varId, quantity: 1 }],
        }),
      ),
      prisma.$transaction((tx) =>
        couponService.beginUsage(tx, {
          couponCode: 'EDGELAST1',
          userId: userBId,
          orderId: orderB,
          items: [{ sku_id: varId, quantity: 1 }],
        }),
      ),
    ]);

    const succeeded = results.filter((r) => r.status === 'fulfilled');
    const failed = results.filter((r) => r.status === 'rejected');
    expect(succeeded).toHaveLength(1);
    expect(failed).toHaveLength(1);

    const afterConsume = await prisma.coupon.findUniqueOrThrow({
      where: { id: couponId },
    });
    expect(afterConsume.usedCount).toBe(1);
    expect(afterConsume.status).toBe('DEPLETED');

    const usageRow = await prisma.couponUsage.findFirstOrThrow({
      where: { couponId, status: 'APPLIED' },
    });
    expect(Number(usageRow.discountAmount)).toBe(50_000);

    await prisma.$transaction((tx) =>
      couponService.releaseUsage(tx, usageRow.orderId),
    );
    const afterRelease = await prisma.coupon.findUniqueOrThrow({
      where: { id: couponId },
    });
    expect(afterRelease.usedCount).toBe(0);
    expect(afterRelease.status).toBe('ACTIVE');
  });
});
