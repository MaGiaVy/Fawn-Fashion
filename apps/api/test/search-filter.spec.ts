import { SearchService, type CatalogSortMode } from '../src/catalog/search.service';
import {
  normalizeSearchText,
  sanitizeSearchQuery,
  stripVietnameseAccents,
} from '../src/common/vietnamese';
import { PrismaService } from '../src/prisma/prisma.service';

function flattenTaggedSql(strings: readonly string[], args: unknown[]): { sql: string; scalars: unknown[] } {
  let sql = '';
  const scalars: unknown[] = [];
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
      scalars.push(...sub.values);
    } else {
      sql += '?';
      scalars.push(val);
    }
  };
  strings.forEach((s, i) => {
    sql += s;
    if (i < args.length) visit(args[i]);
  });
  return { sql, scalars };
}

describe('Search & Filter (Vietnamese accent-insensitive, validation, stable pagination)', () => {
  it('normalizes Vietnamese accented and unaccented text identically (BR-SRC-02)', () => {
    expect(stripVietnameseAccents('Áo sơ mi Linen Trắng Đen')).toBe('Ao so mi Linen Trang Den');
    expect(normalizeSearchText(['Áo sơ mi Linen Trắng'])).toBe(
      normalizeSearchText(['ao so mi linen trang']),
    );
    expect(normalizeSearchText(['Blazer Dạ Cát · Đỏ Son'])).toBe('blazer da cat do son');
  });

  it('sanitizes control characters and truncates overly long queries safely', () => {
    expect(sanitizeSearchQuery('  ao\u0000thun\tden  ')).toBe('ao thun den');
    expect(sanitizeSearchQuery('a'.repeat(150)).length).toBe(100);
  });

  it('rejects invalid price range (min_price > max_price) and page < 1', async () => {
    const mockPrisma = {} as unknown as PrismaService;
    const service = new SearchService(mockPrisma);

    await expect(
      service.searchProducts({ min_price: 500_000, max_price: 200_000 }),
    ).rejects.toMatchObject({ errorCode: 'VALIDATION_ERROR' });

    await expect(service.searchProducts({ page: 0 })).rejects.toMatchObject({
      errorCode: 'VALIDATION_ERROR',
    });

    await expect(service.suggest('a')).rejects.toMatchObject({
      errorCode: 'VALIDATION_ERROR',
    });
  });

  it('enforces deterministic p.id DESC tie-breaker across all sort modes and cross-attribute variant matching', async () => {
    const capturedSqls: string[] = [];
    const mockPrisma = {
      $queryRaw: jest.fn().mockImplementation((strings: readonly string[], ...args: unknown[]) => {
        const { sql } = flattenTaggedSql(strings, args);
        capturedSqls.push(sql);
        if (sql.includes('COUNT(*)')) {
          return Promise.resolve([{ total: 0n, min_p: 0n, max_p: 0n }]);
        }
        return Promise.resolve([]);
      }),
    } as unknown as PrismaService;

    const service = new SearchService(mockPrisma);
    const sorts: CatalogSortMode[] = [
      'relevance',
      'newest',
      'best_selling',
      'price_asc',
      'price_desc',
    ];

    for (const sort of sorts) {
      capturedSqls.length = 0;
      await service.searchProducts({
        q: 'ao so mi trang',
        color: ['den', 'trang'],
        size: ['m'],
        min_price: 200_000,
        max_price: 500_000,
        in_stock_only: true,
        sort,
        page: 1,
        limit: 12,
      });

      const joined = capturedSqls.join('\n');
      expect(joined).toContain('p.id DESC');
      expect(joined).toContain('in_stock_rank DESC');
      expect(joined).toContain('EXISTS (SELECT 1 FROM product_variants pv');
      expect(joined).toContain('FROM inventory_items ii');
      expect(joined).toContain('FROM stock_reservations sr');
      expect(joined).toContain('similarity(p.search_text');
      expect(joined).toContain("to_tsvector('simple', p.search_text)");
      // Full-result-set facets SQL (not single-page aggregation)
      expect(joined).toContain('GROUP BY a.code, av.slug');
      expect(joined).toContain('GROUP BY p.material');
    }
  });

  it('produces stable non-overlapping pagination slices for 30 equal-price products', async () => {
    // Simulate 30 deterministic UUIDv7 products all priced at 299,000đ ordered by id DESC
    const thirtyIds = Array.from({ length: 30 }, (_, i) =>
      `01950000-0000-7000-8000-${String(30 - i).padStart(12, '0')}`,
    );

    const mockPrisma = {
      $queryRaw: jest.fn().mockImplementation((strings: readonly string[], ...args: unknown[]) => {
        const { sql, scalars } = flattenTaggedSql(strings, args);
        if (sql.includes('COUNT(*)::bigint AS total')) {
          return Promise.resolve([{ total: 30n, min_p: 299_000n, max_p: 299_000n }]);
        }
        if (sql.includes('GROUP BY')) {
          return Promise.resolve([]);
        }
        const limit = Number(scalars[scalars.length - 2] ?? 12);
        const offset = Number(scalars[scalars.length - 1] ?? 0);
        return Promise.resolve(
          thirtyIds.slice(offset, offset + limit).map((id) => ({ id, relevance_score: 0 })),
        );
      }),
      product: {
        findMany: jest.fn().mockImplementation(({ where }: { where: { id: { in: string[] } } }) =>
          Promise.resolve(
            where.id.in.map((id) => ({
              id,
              name: `Product ${id.slice(-2)}`,
              slug: `product-${id.slice(-2)}`,
              styleCode: `ST-${id.slice(-2)}`,
              material: 'Cotton',
              fitStyle: 'Regular',
              category: { id: 'c1', name: 'Áo', slug: 'ao' },
              brand: null,
              images: [],
              minPrice: 299_000n,
              maxPrice: 299_000n,
              baseCompareAtPrice: null,
              avgRating: 0,
              reviewCount: 0,
              variants: [{ id: `v-${id}`, attributeValues: [] }],
            })),
          ),
        ),
      },
    } as unknown as PrismaService;

    const service = new SearchService(mockPrisma);
    const p1 = await service.searchProducts({ sort: 'price_asc', page: 1, limit: 12 });
    const p2 = await service.searchProducts({ sort: 'price_asc', page: 2, limit: 12 });
    const p3 = await service.searchProducts({ sort: 'price_asc', page: 3, limit: 12 });

    expect(p1.items).toHaveLength(12);
    expect(p2.items).toHaveLength(12);
    expect(p3.items).toHaveLength(6);
    expect(p1.meta.total_pages).toBe(3);
    expect(p1.meta.has_next).toBe(true);
    expect(p3.meta.has_next).toBe(false);

    const allIds = [
      ...p1.items.map((x) => (x as { id: string }).id),
      ...p2.items.map((x) => (x as { id: string }).id),
      ...p3.items.map((x) => (x as { id: string }).id),
    ];
    expect(new Set(allIds).size).toBe(30);
  });
});

// Live PostgreSQL integration suite (runs automatically when DATABASE_URL is configured)
const describeIfDb = process.env.DATABASE_URL ? describe : describe.skip;

describeIfDb('PostgreSQL Catalog FTS + pg_trgm + unaccent integration', () => {
  let prisma: PrismaService;
  let search: SearchService;

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    search = new SearchService(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('executes live Vietnamese accent-insensitive search query without SQL error', async () => {
    const result = await search.searchProducts({
      q: 'ao so mi trang',
      sort: 'relevance',
      page: 1,
      limit: 12,
    });
    expect(result.meta.page).toBe(1);
    expect(Array.isArray(result.items)).toBe(true);
  });
});
