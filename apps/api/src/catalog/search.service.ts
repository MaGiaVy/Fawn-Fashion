import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  buildPaginationMeta,
  BusinessException,
  type PaginationMeta,
} from '../common/api-response';
import {
  normalizeSearchText,
  normalizeSku,
  sanitizeSearchQuery,
} from '../common/vietnamese';
import { InventoryService } from '../inventory/inventory.service';
import type { VariantAvailability } from '../inventory/inventory.types';
import { PrismaService } from '../prisma/prisma.service';

export type CatalogSortMode =
  | 'relevance'
  | 'newest'
  | 'best_selling'
  | 'price_asc'
  | 'price_desc';

export interface SearchProductsQuery {
  q?: string;
  category?: string;
  brand?: string[];
  color?: string[];
  size?: string[];
  material?: string[];
  min_price?: number;
  max_price?: number;
  in_stock_only?: boolean;
  sort?: CatalogSortMode;
  page?: number;
  limit?: number;
}

export interface RawCatalogQueryParams {
  q?: string;
  category?: string;
  brand?: string;
  color?: string;
  size?: string;
  material?: string;
  min_price?: string;
  max_price?: string;
  in_stock_only?: string;
  sort?: CatalogSortMode;
  page?: string;
  limit?: string;
}

export function parseCatalogQueryParams(raw: RawCatalogQueryParams): SearchProductsQuery {
  return {
    q: raw.q,
    category: raw.category,
    brand: raw.brand ? [raw.brand] : undefined,
    color: raw.color ? [raw.color] : undefined,
    size: raw.size ? [raw.size] : undefined,
    material: raw.material ? [raw.material] : undefined,
    min_price:
      raw.min_price !== undefined && raw.min_price !== '' ? Number(raw.min_price) : undefined,
    max_price:
      raw.max_price !== undefined && raw.max_price !== '' ? Number(raw.max_price) : undefined,
    in_stock_only: raw.in_stock_only === 'true',
    sort: raw.sort,
    page: raw.page ? Number(raw.page) : 1,
    limit: raw.limit ? Number(raw.limit) : 24,
  };
}

const VALID_SORTS = new Set<CatalogSortMode>([
  'relevance',
  'newest',
  'best_selling',
  'price_asc',
  'price_desc',
]);

@Injectable()
export class SearchService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly inventory?: InventoryService,
  ) {}

  private parseCsvParam(values?: string[]): string[] {
    if (!values || values.length === 0) return [];
    const items = values
      .flatMap((v) => v.split(','))
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (items.length > 20) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Mỗi nhóm bộ lọc tối đa 20 giá trị.',
        HttpStatus.BAD_REQUEST,
      );
    }
    return Array.from(new Set(items));
  }

  /**
   * PostgreSQL FTS + unaccent + pg_trgm search & multi-criteria filter engine.
   * Guarantees:
   * - BR-SRC-01: ACTIVE products + active category ancestor chain + >= 1 active variant
   * - BR-SRC-02: Vietnamese accent-insensitive + typo-tolerant (pg_trgm)
   * - BR-SRC-03: Exact SKU/style_code > FTS > pg_trgm similarity ranking
   * - BR-SRC-04 & BR-SRC-05: OR within group, AND across groups on the SAME active variant
   * - BR-SRC-08: Deterministic tie-breaker ORDER BY ..., p.id DESC
   * - FR-SRC-05: Facets aggregated across the full matched result set (not just current page)
   */
  async searchProducts(query: SearchProductsQuery): Promise<{
    items: unknown[];
    facets: {
      price_range: { min: number; max: number };
      colors: Array<{ slug: string; name: string; hex: string | null; count: number }>;
      sizes: Array<{ slug: string; name: string; count: number }>;
      brands: Array<{ slug: string; name: string; count: number }>;
      materials: Array<{ value: string; count: number }>;
    };
    meta: PaginationMeta;
  }> {
    const qRaw = sanitizeSearchQuery(query.q);
    const qNorm = normalizeSearchText([qRaw]);
    const qSku = normalizeSku(qRaw);

    const brands = this.parseCsvParam(query.brand);
    const colors = this.parseCsvParam(query.color);
    const sizes = this.parseCsvParam(query.size);
    const materials = this.parseCsvParam(query.material);

    const minPrice = query.min_price;
    const maxPrice = query.max_price;
    if (minPrice !== undefined && minPrice < 0) {
      throw new BusinessException('VALIDATION_ERROR', 'Khoảng giá không hợp lệ.', HttpStatus.BAD_REQUEST);
    }
    if (maxPrice !== undefined && maxPrice < 0) {
      throw new BusinessException('VALIDATION_ERROR', 'Khoảng giá không hợp lệ.', HttpStatus.BAD_REQUEST);
    }
    if (minPrice !== undefined && maxPrice !== undefined && minPrice > maxPrice) {
      throw new BusinessException('VALIDATION_ERROR', 'Khoảng giá không hợp lệ.', HttpStatus.BAD_REQUEST);
    }

    const page = query.page ?? 1;
    if (!Number.isInteger(page) || page < 1) {
      throw new BusinessException('VALIDATION_ERROR', 'Số trang phải >= 1.', HttpStatus.BAD_REQUEST);
    }
    const limit = Math.min(60, Math.max(1, query.limit ?? 24));
    const sort: CatalogSortMode =
      query.sort && VALID_SORTS.has(query.sort)
        ? query.sort
        : qNorm
          ? 'relevance'
          : 'newest';

    // Resolve category subtree path if category slug provided (FR-CAT-07)
    let categoryPathPrefix: string | null = null;
    if (query.category) {
      const cat = await this.prisma.category.findFirst({
        where: { slug: query.category.trim().toLowerCase(), isActive: true, deletedAt: null },
        select: { id: true, materializedPath: true },
      });
      if (!cat) {
        return {
          items: [],
          facets: {
            price_range: { min: 0, max: 0 },
            colors: [],
            sizes: [],
            brands: [],
            materials: [],
          },
          meta: buildPaginationMeta(page, limit, 0),
        };
      }
      categoryPathPrefix = cat.materializedPath;
    }

    // Build parameterized SQL WHERE clauses
    const conditions: Prisma.Sql[] = [
      Prisma.sql`p.status = 'ACTIVE'`,
      Prisma.sql`p.deleted_at IS NULL`,
      Prisma.sql`c.is_active = TRUE AND c.deleted_at IS NULL`,
      Prisma.sql`NOT EXISTS (
        SELECT 1 FROM categories anc
        WHERE anc.deleted_at IS NULL
          AND anc.is_active = FALSE
          AND c.materialized_path LIKE (anc.materialized_path || '%')
      )`,
    ];

    if (categoryPathPrefix) {
      conditions.push(Prisma.sql`c.materialized_path LIKE ${`${categoryPathPrefix}%`}`);
    }

    if (brands.length > 0) {
      conditions.push(Prisma.sql`b.slug IN (${Prisma.join(brands)})`);
    }

    if (materials.length > 0) {
      const matClauses = materials.map(
        (m) => Prisma.sql`unaccent(lower(COALESCE(p.material, ''))) LIKE ${`%${m}%`}`,
      );
      conditions.push(Prisma.sql`(${Prisma.join(matClauses, ' OR ')})`);
    }

    // Cross-attribute variant match (BR-SRC-05) + effective_price range (BR-SRC-06)
    const variantConditions: Prisma.Sql[] = [
      Prisma.sql`pv.product_id = p.id`,
      Prisma.sql`pv.deleted_at IS NULL`,
      Prisma.sql`pv.is_active = TRUE`,
    ];

    if (query.in_stock_only) {
      variantConditions.push(Prisma.sql`EXISTS (
        SELECT 1
        FROM inventory_items ii
        JOIN warehouses wh ON wh.id = ii.warehouse_id
          AND wh.is_default = TRUE
          AND wh.is_active = TRUE
          AND wh.deleted_at IS NULL
        WHERE ii.variant_id = pv.id
          AND (
            ii.on_hand_qty - ii.reserved_qty + COALESCE((
              SELECT SUM(sr.qty)
              FROM stock_reservations sr
              WHERE sr.warehouse_id = ii.warehouse_id
                AND sr.variant_id = ii.variant_id
                AND sr.status = 'ACTIVE'::reservation_status_enum
                AND sr.expires_at IS NOT NULL
                AND sr.expires_at <= NOW()
            ), 0)
          ) > 0
      )`);
    }

    if (minPrice !== undefined) {
      variantConditions.push(
        Prisma.sql`COALESCE(pv.price_override, p.base_price) >= ${BigInt(minPrice)}`,
      );
    }
    if (maxPrice !== undefined) {
      variantConditions.push(
        Prisma.sql`COALESCE(pv.price_override, p.base_price) <= ${BigInt(maxPrice)}`,
      );
    }
    if (colors.length > 0) {
      variantConditions.push(Prisma.sql`EXISTS (
        SELECT 1
        FROM variant_attribute_values vav_c
        JOIN attribute_values av_c ON av_c.id = vav_c.attribute_value_id
        JOIN attributes a_c ON a_c.id = av_c.attribute_id
        WHERE vav_c.variant_id = pv.id
          AND a_c.code = 'color'
          AND av_c.slug IN (${Prisma.join(colors)})
      )`);
    }
    if (sizes.length > 0) {
      variantConditions.push(Prisma.sql`EXISTS (
        SELECT 1
        FROM variant_attribute_values vav_s
        JOIN attribute_values av_s ON av_s.id = vav_s.attribute_value_id
        JOIN attributes a_s ON a_s.id = av_s.attribute_id
        WHERE vav_s.variant_id = pv.id
          AND a_s.code = 'size'
          AND av_s.slug IN (${Prisma.join(sizes)})
      )`);
    }

    conditions.push(
      Prisma.sql`EXISTS (SELECT 1 FROM product_variants pv WHERE ${Prisma.join(variantConditions, ' AND ')})`,
    );

    // Keyword search: Exact SKU/style_code OR FTS OR pg_trgm (BR-SRC-02, BR-SRC-03)
    let relevanceExpr = Prisma.sql`0::float8`;
    if (qNorm.length > 0) {
      if (qNorm.length === 1) {
        conditions.push(
          Prisma.sql`(p.search_text LIKE ${`${qNorm}%`} OR p.search_text LIKE ${`% ${qNorm}%`})`,
        );
      } else {
        conditions.push(Prisma.sql`(
          upper(p.style_code) = ${qSku}
          OR EXISTS (
            SELECT 1 FROM product_variants pv_q
            WHERE pv_q.product_id = p.id
              AND pv_q.deleted_at IS NULL
              AND (upper(pv_q.sku) = ${qSku} OR upper(pv_q.sku) LIKE ${`${qSku}%`})
          )
          OR to_tsvector('simple', p.search_text) @@ plainto_tsquery('simple', ${qNorm})
          OR p.search_text LIKE ${`%${qNorm}%`}
          OR similarity(p.search_text, ${qNorm}) >= 0.2
        )`);

        relevanceExpr = Prisma.sql`(
          CASE
            WHEN upper(p.style_code) = ${qSku} THEN 100.0
            WHEN EXISTS (
              SELECT 1 FROM product_variants pv_r
              WHERE pv_r.product_id = p.id AND pv_r.deleted_at IS NULL AND upper(pv_r.sku) = ${qSku}
            ) THEN 95.0
            ELSE 0.0
          END
          + ts_rank(to_tsvector('simple', p.search_text), plainto_tsquery('simple', ${qNorm})) * 10.0
          + similarity(p.search_text, ${qNorm}) * 5.0
        )`;
      }
    }

    const whereSql = Prisma.join(conditions, ' AND ');

    // Push out-of-stock products to the bottom using real effective availability (lazy-sweep aware)
    const inStockRankExpr = Prisma.sql`CASE WHEN EXISTS (
      SELECT 1
      FROM product_variants pv_stk
      JOIN inventory_items ii_stk ON ii_stk.variant_id = pv_stk.id
      JOIN warehouses wh_stk ON wh_stk.id = ii_stk.warehouse_id
        AND wh_stk.is_default = TRUE
        AND wh_stk.is_active = TRUE
        AND wh_stk.deleted_at IS NULL
      WHERE pv_stk.product_id = p.id
        AND pv_stk.deleted_at IS NULL
        AND pv_stk.is_active = TRUE
        AND (
          ii_stk.on_hand_qty - ii_stk.reserved_qty + COALESCE((
            SELECT SUM(sr_stk.qty)
            FROM stock_reservations sr_stk
            WHERE sr_stk.warehouse_id = ii_stk.warehouse_id
              AND sr_stk.variant_id = ii_stk.variant_id
              AND sr_stk.status = 'ACTIVE'::reservation_status_enum
              AND sr_stk.expires_at IS NOT NULL
              AND sr_stk.expires_at <= NOW()
          ), 0)
        ) > 0
    ) THEN 1 ELSE 0 END`;

    // Deterministic ORDER BY: in-stock first, then requested sort, with p.id DESC tie-breaker (BR-SRC-08)
    let orderBySql: Prisma.Sql;
    switch (sort) {
      case 'price_asc':
        orderBySql = Prisma.sql`in_stock_rank DESC, p.min_price ASC, p.id DESC`;
        break;
      case 'price_desc':
        orderBySql = Prisma.sql`in_stock_rank DESC, p.min_price DESC, p.id DESC`;
        break;
      case 'best_selling':
        orderBySql = Prisma.sql`in_stock_rank DESC, p.total_sold DESC, p.id DESC`;
        break;
      case 'relevance':
        orderBySql = qNorm
          ? Prisma.sql`in_stock_rank DESC, relevance_score DESC, p.created_at DESC, p.id DESC`
          : Prisma.sql`in_stock_rank DESC, p.created_at DESC, p.id DESC`;
        break;
      case 'newest':
      default:
        orderBySql = Prisma.sql`in_stock_rank DESC, p.created_at DESC, p.id DESC`;
        break;
    }

    const offset = (page - 1) * limit;

    // Aggregate count, page IDs, and full-result-set facets in parallel (FR-SRC-05)
    const [countRows, idRows, attrFacetRows, brandFacetRows, materialFacetRows] =
      await Promise.all([
        this.prisma.$queryRaw<Array<{ total: bigint; min_p: bigint | null; max_p: bigint | null }>>`
          SELECT COUNT(*)::bigint AS total, MIN(p.min_price) AS min_p, MAX(p.max_price) AS max_p
          FROM products p
          JOIN categories c ON c.id = p.category_id
          LEFT JOIN brands b ON b.id = p.brand_id
          WHERE ${whereSql}
        `,
        this.prisma.$queryRaw<Array<{ id: string; relevance_score: number; in_stock_rank: number }>>`
          SELECT p.id, ${relevanceExpr} AS relevance_score, ${inStockRankExpr} AS in_stock_rank
          FROM products p
          JOIN categories c ON c.id = p.category_id
          LEFT JOIN brands b ON b.id = p.brand_id
          WHERE ${whereSql}
          ORDER BY ${orderBySql}
          LIMIT ${limit} OFFSET ${offset}
        `,
        this.prisma.$queryRaw<
          Array<{
            attr_code: string;
            slug: string;
            name: string;
            hex: string | null;
            count: bigint;
          }>
        >`
          SELECT a.code AS attr_code, av.slug, av.value AS name, av.hex_color AS hex, COUNT(DISTINCT p.id)::bigint AS count
          FROM products p
          JOIN categories c ON c.id = p.category_id
          LEFT JOIN brands b ON b.id = p.brand_id
          JOIN product_variants pv_f ON pv_f.product_id = p.id AND pv_f.deleted_at IS NULL AND pv_f.is_active = TRUE
          JOIN variant_attribute_values vav_f ON vav_f.variant_id = pv_f.id
          JOIN attribute_values av ON av.id = vav_f.attribute_value_id AND av.is_active = TRUE
          JOIN attributes a ON a.id = av.attribute_id AND a.code IN ('color', 'size')
          WHERE ${whereSql}
          GROUP BY a.code, av.slug, av.value, av.hex_color, av.sort_order
          ORDER BY av.sort_order ASC, av.value ASC
        `,
        this.prisma.$queryRaw<Array<{ slug: string; name: string; count: bigint }>>`
          SELECT b.slug, b.name, COUNT(DISTINCT p.id)::bigint AS count
          FROM products p
          JOIN categories c ON c.id = p.category_id
          JOIN brands b ON b.id = p.brand_id AND b.deleted_at IS NULL AND b.is_active = TRUE
          WHERE ${whereSql}
          GROUP BY b.slug, b.name
          ORDER BY b.name ASC
        `,
        this.prisma.$queryRaw<Array<{ value: string; count: bigint }>>`
          SELECT p.material AS value, COUNT(DISTINCT p.id)::bigint AS count
          FROM products p
          JOIN categories c ON c.id = p.category_id
          LEFT JOIN brands b ON b.id = p.brand_id
          WHERE ${whereSql} AND p.material IS NOT NULL AND trim(p.material) <> ''
          GROUP BY p.material
          ORDER BY count DESC, p.material ASC
        `,
      ]);

    const totalItems = Number(countRows[0]?.total ?? 0n);
    const orderedIds = idRows.map((r) => r.id);

    const facets = {
      price_range: {
        min: Number(countRows[0]?.min_p ?? 0n),
        max: Number(countRows[0]?.max_p ?? 0n),
      },
      colors: (attrFacetRows ?? [])
        .filter((r) => r.attr_code === 'color')
        .map((r) => ({ slug: r.slug, name: r.name, hex: r.hex, count: Number(r.count) })),
      sizes: (attrFacetRows ?? [])
        .filter((r) => r.attr_code === 'size')
        .map((r) => ({ slug: r.slug, name: r.name, count: Number(r.count) })),
      brands: (brandFacetRows ?? []).map((r) => ({
        slug: r.slug,
        name: r.name,
        count: Number(r.count),
      })),
      materials: (materialFacetRows ?? []).map((r) => ({
        value: r.value,
        count: Number(r.count),
      })),
    };

    if (orderedIds.length === 0) {
      return {
        items: [],
        facets,
        meta: buildPaginationMeta(page, limit, totalItems),
      };
    }

    const products = await this.prisma.product.findMany({
      where: { id: { in: orderedIds } },
      include: {
        category: { select: { id: true, name: true, slug: true } },
        brand: { select: { id: true, name: true, slug: true } },
        images: { orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }] },
        variants: {
          where: { deletedAt: null, isActive: true },
          include: {
            attributeValues: {
              include: { attributeValue: { include: { attribute: true } } },
            },
          },
        },
      },
    });

    const byId = new Map(products.map((p) => [p.id, p]));
    const inStockRankById = new Map(idRows.map((r) => [r.id, r.in_stock_rank]));
    const allVariantIds = products.flatMap((p) => p.variants.map((v) => v.id));
    const availabilityMap = this.inventory
      ? await this.inventory.getAvailabilityMap(allVariantIds)
      : new Map<string, VariantAvailability>();
    const singleFilteredColor = colors.length === 1 ? colors[0] : null;

    const items = orderedIds
      .map((id) => byId.get(id))
      .filter((p): p is NonNullable<typeof p> => Boolean(p))
      .map((p) => {
        const availableColorsMap = new Map<
          string,
          { id: string; slug: string; name: string; hex: string | null }
        >();

        for (const v of p.variants) {
          for (const link of v.attributeValues) {
            const av = link.attributeValue;
            if (av.attribute.code === 'color' && !availableColorsMap.has(av.slug)) {
              availableColorsMap.set(av.slug, {
                id: av.id,
                slug: av.slug,
                name: av.value,
                hex: av.hexColor,
              });
            }
          }
        }

        // BR-SRC-10: if filtering by 1 color, prefer image tagged with that color
        let primaryImageUrl = p.images[0]?.imageUrl ?? null;
        if (singleFilteredColor) {
          const colorMatch = availableColorsMap.get(singleFilteredColor);
          if (colorMatch) {
            const colorImg = p.images.find(
              (img) => img.colorAttributeValueId === colorMatch.id,
            );
            if (colorImg) primaryImageUrl = colorImg.imageUrl;
          }
        }

        const minP = Number(p.minPrice);
        const maxP = Number(p.maxPrice);
        const compareAt = p.baseCompareAtPrice ? Number(p.baseCompareAtPrice) : null;
        const discountPercent =
          compareAt && compareAt > minP ? Math.round((1 - minP / compareAt) * 100) : 0;

        return {
          id: p.id,
          name: p.name,
          slug: p.slug,
          style_code: p.styleCode,
          material: p.material,
          fit_style: p.fitStyle,
          category: p.category,
          brand: p.brand,
          primary_image_url: primaryImageUrl,
          secondary_image_url: p.images[1]?.imageUrl ?? primaryImageUrl,
          min_price: minP,
          max_price: maxP,
          compare_at_price: compareAt,
          discount_percent: discountPercent,
          avg_rating: Number(p.avgRating),
          review_count: p.reviewCount,
          in_stock: this.inventory
            ? p.variants.some((v) => (availabilityMap.get(v.id)?.availableQty ?? 0) > 0)
            : (inStockRankById.get(p.id) ?? 0) > 0,
          available_colors: Array.from(availableColorsMap.values()).map((c) => ({
            slug: c.slug,
            name: c.name,
            hex: c.hex,
          })),
        };
      });

    return {
      items,
      facets,
      meta: buildPaginationMeta(page, limit, totalItems),
    };
  }

  async suggest(rawQuery: string) {
    const qRaw = sanitizeSearchQuery(rawQuery);
    const qNorm = normalizeSearchText([qRaw]);
    if (qNorm.length < 2) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Từ khóa gợi ý cần tối thiểu 2 ký tự.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const [productResult, categories] = await Promise.all([
      this.searchProducts({ q: qRaw, sort: 'relevance', page: 1, limit: 6 }),
      this.prisma.$queryRaw<Array<{ id: string; name: string; slug: string }>>`
        SELECT c.id, c.name, c.slug
        FROM categories c
        WHERE c.deleted_at IS NULL
          AND c.is_active = TRUE
          AND (
            unaccent(lower(c.name)) LIKE ${`%${qNorm}%`}
            OR similarity(unaccent(lower(c.name)), ${qNorm}) >= 0.25
          )
        ORDER BY similarity(unaccent(lower(c.name)), ${qNorm}) DESC, c.sort_order ASC
        LIMIT 3
      `,
    ]);

    return {
      products: productResult.items,
      categories,
    };
  }
}
