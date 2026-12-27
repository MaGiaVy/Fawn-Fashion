import {
  forwardRef,
  HttpStatus,
  Inject,
  Injectable,
  Optional,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  buildPaginationMeta,
  BusinessException,
  type PaginationMeta,
} from '../common/api-response';
import { uuidv7 } from '../common/uuidv7';
import {
  buildAttributeSignature,
  normalizeSearchText,
  normalizeSku,
  toSlug,
} from '../common/vietnamese';
import { InventoryService } from '../inventory/inventory.service';
import type { VariantAvailability } from '../inventory/inventory.types';
import { OrdersService } from '../orders/orders.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  STORAGE_PROVIDER,
  type StorageProvider,
} from '../storage/storage-provider.interface';
import { CategoriesService } from './categories.service';

export type ProductStatus = 'DRAFT' | 'ACTIVE' | 'HIDDEN' | 'ARCHIVED';

const ALLOWED_STATUS_TRANSITIONS: Record<ProductStatus, ProductStatus[]> = {
  DRAFT: ['ACTIVE', 'ARCHIVED'],
  ACTIVE: ['DRAFT', 'HIDDEN', 'ARCHIVED'],
  HIDDEN: ['ACTIVE', 'ARCHIVED'],
  ARCHIVED: ['DRAFT'],
};

const SKU_REGEX = /^[A-Z0-9_-]{3,64}$/;
const STYLE_CODE_REGEX = /^[A-Z0-9_-]{2,50}$/;
const MAX_IMAGES_PER_PRODUCT = 15;

export interface CreateVariantInput {
  sku: string;
  attribute_value_ids?: string[];
  price_override?: number | null;
  compare_at_price_override?: number | null;
  weight_grams?: number;
  is_default?: boolean;
  is_active?: boolean;
}

export interface CreateProductInput {
  name: string;
  style_code: string;
  slug?: string;
  category_id: string;
  brand_id?: string | null;
  size_guide_id?: string | null;
  description?: string | null;
  material?: string | null;
  fit_style?: string | null;
  care_instructions?: string | null;
  video_url?: string | null;
  base_price: number;
  base_compare_at_price?: number | null;
  status?: ProductStatus;
  variants?: CreateVariantInput[];
}

export interface UpdateProductInput {
  name?: string;
  slug?: string;
  category_id?: string;
  brand_id?: string | null;
  size_guide_id?: string | null;
  description?: string | null;
  material?: string | null;
  fit_style?: string | null;
  care_instructions?: string | null;
  video_url?: string | null;
  base_price?: number;
  base_compare_at_price?: number | null;
}

export interface UpdateVariantInput {
  sku?: string;
  price_override?: number | null;
  compare_at_price_override?: number | null;
  weight_grams?: number;
  is_default?: boolean;
  is_active?: boolean;
}

export interface AttachProductImageInput {
  object_key: string;
  image_url: string;
  color_attribute_value_id?: string | null;
  alt_text?: string | null;
  sort_order?: number;
  is_primary?: boolean;
  width?: number | null;
  height?: number | null;
  mime_type?: string | null;
  file_size_bytes?: number | null;
}

export interface CatalogVariantForCart {
  variantId: string;
  sku: string;
  variantLabel: string;
  productId: string;
  productName: string;
  productSlug: string;
  categoryId: string;
  categoryIds: string[];
  currentPrice: number;
  compareAtPrice: number | null;
  weightGrams?: number;
  thumbnailUrl: string | null;
  isPurchasable: boolean;
}

@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly categories: CategoriesService,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
    @Optional() private readonly inventory?: InventoryService,
    @Optional()
    @Inject(forwardRef(() => OrdersService))
    private readonly orders?: OrdersService,
  ) {}

  private validatePricePair(
    price: number,
    compareAt: number | null | undefined,
    fieldLabel = 'Giá bán',
  ): void {
    if (!Number.isInteger(price) || price < 1_000 || price > 100_000_000) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        `${fieldLabel} phải từ 1.000đ đến 100.000.000đ.`,
        HttpStatus.BAD_REQUEST,
      );
    }
    if (compareAt !== null && compareAt !== undefined && compareAt < price) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Giá gốc phải lớn hơn hoặc bằng giá bán.',
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  private computePriceRange(
    basePrice: number,
    variants: Array<{ priceOverride: bigint | number | null; isActive: boolean }>,
  ): { minPrice: bigint; maxPrice: bigint } {
    const active = variants.filter((v) => v.isActive);
    const pool = active.length > 0 ? active : variants;
    if (pool.length === 0) {
      return { minPrice: BigInt(basePrice), maxPrice: BigInt(basePrice) };
    }
    const prices = pool.map((v) =>
      v.priceOverride !== null ? Number(v.priceOverride) : basePrice,
    );
    return {
      minPrice: BigInt(Math.min(...prices)),
      maxPrice: BigInt(Math.max(...prices)),
    };
  }

  private async verifyCategoryChainActive(categoryId: string): Promise<boolean> {
    return this.categories.isCategoryChainActive(categoryId);
  }

  private async buildCategoryBreadcrumb(categoryId: string) {
    return this.categories.getBreadcrumb(categoryId);
  }

  private async refreshProductDerivedFields(
    tx: Prisma.TransactionClient,
    productId: string,
  ): Promise<void> {
    const product = await tx.product.findUnique({
      where: { id: productId },
      include: {
        category: { select: { name: true } },
        brand: { select: { name: true } },
        variants: { where: { deletedAt: null } },
      },
    });
    if (!product) return;

    const { minPrice, maxPrice } = this.computePriceRange(
      Number(product.basePrice),
      product.variants,
    );
    const searchText = normalizeSearchText([
      product.name,
      product.styleCode,
      product.material,
      product.fitStyle,
      product.category?.name,
      product.brand?.name,
      ...product.variants.map((v) => v.sku),
    ]);

    await tx.product.update({
      where: { id: productId },
      data: { minPrice, maxPrice, searchText },
    });
  }

  private serializeVariant(
    variant: {
      id: string;
      sku: string;
      variantLabel: string;
      attributeSignature: string;
      priceOverride: bigint | null;
      compareAtPriceOverride: bigint | null;
      weightGrams: number;
      isDefault: boolean;
      isActive: boolean;
      attributeValues?: Array<{
        attributeValue: {
          id: string;
          value: string;
          slug: string;
          code: string;
          hexColor: string | null;
          sortOrder: number;
          attribute: { code: string; name: string; displayType: string };
        };
      }>;
    },
    basePrice: bigint,
    baseCompareAtPrice: bigint | null,
    availability?: VariantAvailability,
  ) {
    const effectivePrice = Number(variant.priceOverride ?? basePrice);
    const compareAt =
      variant.compareAtPriceOverride !== null
        ? Number(variant.compareAtPriceOverride)
        : baseCompareAtPrice !== null
          ? Number(baseCompareAtPrice)
          : null;
    const onHandQty = availability?.onHandQty ?? 0;
    const reservedQty = availability?.reservedQty ?? 0;
    const availableQty = variant.isActive ? (availability?.availableQty ?? 0) : 0;

    return {
      id: variant.id,
      sku: variant.sku,
      variant_label: variant.variantLabel,
      attribute_signature: variant.attributeSignature,
      price_override: variant.priceOverride !== null ? Number(variant.priceOverride) : null,
      compare_at_price_override:
        variant.compareAtPriceOverride !== null
          ? Number(variant.compareAtPriceOverride)
          : null,
      effective_price: effectivePrice,
      compare_at_price: compareAt,
      weight_grams: variant.weightGrams,
      is_default: variant.isDefault,
      is_active: variant.isActive,
      available_qty: availableQty,
      inventory: {
        on_hand_qty: onHandQty,
        reserved_qty: reservedQty,
        available_qty: availableQty,
      },
      attributes: (variant.attributeValues ?? []).map((link) => ({
        attribute_code: link.attributeValue.attribute.code,
        attribute_name: link.attributeValue.attribute.name,
        display_type: link.attributeValue.attribute.displayType,
        value_id: link.attributeValue.id,
        value: link.attributeValue.value,
        slug: link.attributeValue.slug,
        code: link.attributeValue.code,
        hex_color: link.attributeValue.hexColor,
        sort_order: link.attributeValue.sortOrder,
      })),
    };
  }

  async getPublicBySlug(slug: string) {
    const product = await this.prisma.product.findFirst({
      where: { slug, status: 'ACTIVE', deletedAt: null },
      include: {
        category: true,
        brand: true,
        sizeGuide: true,
        images: { orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }] },
        variants: {
          where: { deletedAt: null, isActive: true },
          orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
          include: {
            attributeValues: {
              include: {
                attributeValue: {
                  include: { attribute: true },
                },
              },
            },
          },
        },
      },
    });

    if (!product) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy sản phẩm.',
        HttpStatus.NOT_FOUND,
      );
    }

    const catActive = await this.verifyCategoryChainActive(product.categoryId);
    if (!catActive) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy sản phẩm.',
        HttpStatus.NOT_FOUND,
      );
    }

    const [breadcrumb, availabilityMap] = await Promise.all([
      this.buildCategoryBreadcrumb(product.categoryId),
      this.inventory
        ? this.inventory.getAvailabilityMap(product.variants.map((v) => v.id))
        : Promise.resolve(new Map<string, VariantAvailability>()),
    ]);
    const serializedVariants = product.variants.map((v) =>
      this.serializeVariant(
        v,
        product.basePrice,
        product.baseCompareAtPrice,
        availabilityMap.get(v.id),
      ),
    );

    // Derive distinct color & size options in sort_order for PDP selectors
    const colorMap = new Map<
      string,
      { id: string; value: string; slug: string; hex_color: string | null; sort_order: number }
    >();
    const sizeMap = new Map<
      string,
      { id: string; value: string; slug: string; sort_order: number }
    >();

    for (const v of serializedVariants) {
      for (const attr of v.attributes) {
        if (attr.attribute_code === 'color' && !colorMap.has(attr.value_id)) {
          colorMap.set(attr.value_id, {
            id: attr.value_id,
            value: attr.value,
            slug: attr.slug,
            hex_color: attr.hex_color,
            sort_order: attr.sort_order,
          });
        }
        if (attr.attribute_code === 'size' && !sizeMap.has(attr.value_id)) {
          sizeMap.set(attr.value_id, {
            id: attr.value_id,
            value: attr.value,
            slug: attr.slug,
            sort_order: attr.sort_order,
          });
        }
      }
    }

    return {
      id: product.id,
      style_code: product.styleCode,
      name: product.name,
      slug: product.slug,
      description: product.description,
      material: product.material,
      fit_style: product.fitStyle,
      care_instructions: product.careInstructions,
      video_url: product.videoUrl,
      base_price: Number(product.basePrice),
      base_compare_at_price: product.baseCompareAtPrice
        ? Number(product.baseCompareAtPrice)
        : null,
      min_price: Number(product.minPrice),
      max_price: Number(product.maxPrice),
      total_sold: product.totalSold,
      avg_rating: Number(product.avgRating),
      review_count: product.reviewCount,
      category: {
        id: product.category.id,
        name: product.category.name,
        slug: product.category.slug,
      },
      brand: product.brand
        ? { id: product.brand.id, name: product.brand.name, slug: product.brand.slug }
        : null,
      size_guide: product.sizeGuide
        ? {
            id: product.sizeGuide.id,
            name: product.sizeGuide.name,
            chart_data: product.sizeGuide.chartData,
            image_url: product.sizeGuide.imageUrl,
            notes: product.sizeGuide.notes,
          }
        : null,
      breadcrumb,
      colors: Array.from(colorMap.values()).sort((a, b) => a.sort_order - b.sort_order),
      sizes: Array.from(sizeMap.values()).sort((a, b) => a.sort_order - b.sort_order),
      images: product.images.map((img) => ({
        id: img.id,
        object_key: img.objectKey,
        image_url: img.imageUrl,
        alt_text: img.altText,
        color_attribute_value_id: img.colorAttributeValueId,
        sort_order: img.sortOrder,
        is_primary: img.isPrimary,
        width: img.width,
        height: img.height,
        mime_type: img.mimeType,
        file_size_bytes: img.fileSizeBytes,
        is_embedding_indexed: img.isEmbeddingIndexed,
      })),
      variants: serializedVariants,
    };
  }

  async listAdmin(params: {
    page?: number;
    limit?: number;
    status?: string;
    category_id?: string;
    sku?: string;
  }): Promise<{ items: unknown[]; meta: PaginationMeta }> {
    const page = Math.max(1, params.page ?? 1);
    const limit = Math.min(100, Math.max(1, params.limit ?? 20));
    const where: Prisma.ProductWhereInput = {
      deletedAt: null,
      ...(params.status ? { status: params.status } : {}),
      ...(params.category_id ? { categoryId: params.category_id } : {}),
      ...(params.sku
        ? {
            variants: {
              some: {
                deletedAt: null,
                sku: { contains: normalizeSku(params.sku), mode: 'insensitive' },
              },
            },
          }
        : {}),
    };

    const [total, rows] = await Promise.all([
      this.prisma.product.count({ where }),
      this.prisma.product.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
        include: {
          category: { select: { id: true, name: true, slug: true } },
          images: { orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }], take: 1 },
          variants: { where: { deletedAt: null }, select: { id: true, sku: true, isActive: true } },
        },
      }),
    ]);

    return {
      items: rows.map((p) => ({
        id: p.id,
        style_code: p.styleCode,
        name: p.name,
        slug: p.slug,
        status: p.status,
        base_price: Number(p.basePrice),
        min_price: Number(p.minPrice),
        max_price: Number(p.maxPrice),
        category: p.category,
        primary_image_url: p.images[0]?.imageUrl ?? null,
        variant_count: p.variants.length,
        created_at: p.createdAt.toISOString(),
      })),
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  async getAdminById(id: string) {
    const product = await this.prisma.product.findFirst({
      where: { id, deletedAt: null },
      include: {
        category: true,
        brand: true,
        sizeGuide: true,
        images: { orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }] },
        variants: {
          where: { deletedAt: null },
          orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
          include: {
            attributeValues: {
              include: { attributeValue: { include: { attribute: true } } },
            },
          },
        },
      },
    });
    if (!product) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy sản phẩm.',
        HttpStatus.NOT_FOUND,
      );
    }

    const availabilityMap = this.inventory
      ? await this.inventory.getAvailabilityMap(product.variants.map((v) => v.id))
      : new Map<string, VariantAvailability>();

    return {
      id: product.id,
      style_code: product.styleCode,
      name: product.name,
      slug: product.slug,
      status: product.status,
      description: product.description,
      material: product.material,
      fit_style: product.fitStyle,
      care_instructions: product.careInstructions,
      video_url: product.videoUrl,
      base_price: Number(product.basePrice),
      base_compare_at_price: product.baseCompareAtPrice
        ? Number(product.baseCompareAtPrice)
        : null,
      min_price: Number(product.minPrice),
      max_price: Number(product.maxPrice),
      category_id: product.categoryId,
      brand_id: product.brandId,
      size_guide_id: product.sizeGuideId,
      images: product.images.map((img) => ({
        id: img.id,
        object_key: img.objectKey,
        image_url: img.imageUrl,
        color_attribute_value_id: img.colorAttributeValueId,
        alt_text: img.altText,
        sort_order: img.sortOrder,
        is_primary: img.isPrimary,
        width: img.width,
        height: img.height,
        mime_type: img.mimeType,
        file_size_bytes: img.fileSizeBytes,
        is_embedding_indexed: img.isEmbeddingIndexed,
      })),
      variants: product.variants.map((v) =>
        this.serializeVariant(
          v,
          product.basePrice,
          product.baseCompareAtPrice,
          availabilityMap.get(v.id),
        ),
      ),
    };
  }

  async create(input: CreateProductInput) {
    const styleCode = normalizeSku(input.style_code);
    if (!STYLE_CODE_REGEX.test(styleCode)) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Mã mẫu sản phẩm không hợp lệ (chỉ gồm A-Z, 0-9, -, _).',
        HttpStatus.BAD_REQUEST,
      );
    }

    const slug = toSlug(input.slug ?? input.name);
    if (slug.length < 3) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Đường dẫn (slug) sản phẩm không hợp lệ.',
        HttpStatus.BAD_REQUEST,
      );
    }

    // UC-PRD-01 E2 / BR-PRD-07: cannot publish ACTIVE on create without primary image
    if (input.status === 'ACTIVE') {
      throw new BusinessException(
        'PRODUCT_PUBLISH_PRECONDITION_FAILED',
        'Sản phẩm cần có ít nhất 1 ảnh chính trước khi xuất bản.',
        HttpStatus.BAD_REQUEST,
      );
    }

    this.validatePricePair(input.base_price, input.base_compare_at_price, 'Giá bán cơ sở');

    const category = await this.categories.findById(input.category_id);
    if (!category) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Danh mục sản phẩm không hợp lệ.',
        HttpStatus.BAD_REQUEST,
      );
    }

    let brandName: string | null = null;
    if (input.brand_id) {
      const brand = await this.prisma.brand.findFirst({
        where: { id: input.brand_id, deletedAt: null },
        select: { name: true },
      });
      if (!brand) {
        throw new BusinessException(
          'VALIDATION_ERROR',
          'Thương hiệu không tồn tại.',
          HttpStatus.BAD_REQUEST,
        );
      }
      brandName = brand.name;
    }

    const [dupStyle, dupSlug] = await Promise.all([
      this.prisma.product.findFirst({ where: { styleCode, deletedAt: null } }),
      this.prisma.product.findFirst({ where: { slug, deletedAt: null } }),
    ]);
    if (dupStyle) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Mã mẫu sản phẩm đã tồn tại.',
        HttpStatus.CONFLICT,
      );
    }
    if (dupSlug) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Đường dẫn (slug) đã tồn tại, vui lòng chọn slug khác.',
        HttpStatus.CONFLICT,
      );
    }

    // Enforce BR-PRD-01: if variants omitted/empty, auto-create 1 default variant (case c)
    const rawVariants: CreateVariantInput[] =
      input.variants && input.variants.length > 0
        ? input.variants
        : [
            {
              sku: `${styleCode}-DEF`,
              attribute_value_ids: [],
              weight_grams: 300,
              is_default: true,
              is_active: true,
            },
          ];

    // Validate all SKUs and attribute_signatures within payload before touching DB
    const seenSkus = new Set<string>();
    const seenSignatures = new Set<string>();
    const allAttrValueIds = new Set<string>();

    const normalizedVariants = rawVariants.map((v, idx) => {
      const sku = normalizeSku(v.sku);
      if (!SKU_REGEX.test(sku)) {
        throw new BusinessException(
          'VALIDATION_ERROR',
          `Mã SKU "${v.sku}" phải từ 3–64 ký tự (A-Z, 0-9, -, _).`,
          HttpStatus.BAD_REQUEST,
        );
      }
      if (seenSkus.has(sku)) {
        throw new BusinessException(
          'SKU_ALREADY_EXISTS',
          `Mã SKU "${sku}" bị trùng lặp trong danh sách biến thể.`,
          HttpStatus.CONFLICT,
        );
      }
      seenSkus.add(sku);

      const attrIds = v.attribute_value_ids ?? [];
      attrIds.forEach((id) => allAttrValueIds.add(id));
      const signature = buildAttributeSignature(attrIds);
      if (seenSignatures.has(signature)) {
        throw new BusinessException(
          'SKU_ALREADY_EXISTS',
          'Không được phép tạo 2 biến thể có cùng tổ hợp thuộc tính trong một sản phẩm.',
          HttpStatus.CONFLICT,
        );
      }
      seenSignatures.add(signature);

      if (v.price_override !== null && v.price_override !== undefined) {
        this.validatePricePair(
          v.price_override,
          v.compare_at_price_override,
          `Giá bán biến thể ${sku}`,
        );
      }
      const weightGrams = v.weight_grams ?? 300;
      if (weightGrams < 10 || weightGrams > 30_000) {
        throw new BusinessException(
          'VALIDATION_ERROR',
          'Khối lượng đóng gói phải từ 10g đến 30.000g.',
          HttpStatus.BAD_REQUEST,
        );
      }

      return {
        id: uuidv7(),
        sku,
        attrIds: Array.from(new Set(attrIds)),
        signature,
        priceOverride: v.price_override ?? null,
        compareAtPriceOverride: v.compare_at_price_override ?? null,
        weightGrams,
        isDefault: v.is_default ?? idx === 0,
        isActive: v.is_active ?? true,
      };
    });

    // Global SKU uniqueness check (BR-PRD-03)
    const existingSkus = await this.prisma.productVariant.findMany({
      where: { sku: { in: Array.from(seenSkus) }, deletedAt: null },
      select: { sku: true },
    });
    if (existingSkus.length > 0) {
      throw new BusinessException(
        'SKU_ALREADY_EXISTS',
        `Mã SKU "${existingSkus[0].sku}" đã tồn tại trong hệ thống.`,
        HttpStatus.CONFLICT,
      );
    }

    // Resolve attribute values for variant_label generation
    const attrValueMap = new Map<string, { value: string; sortOrder: number; attrSort: number }>();
    if (allAttrValueIds.size > 0) {
      const rows = await this.prisma.attributeValue.findMany({
        where: { id: { in: Array.from(allAttrValueIds) } },
        include: { attribute: { select: { sortOrder: true } } },
      });
      if (rows.length !== allAttrValueIds.size) {
        throw new BusinessException(
          'VALIDATION_ERROR',
          'Một hoặc nhiều giá trị thuộc tính không tồn tại.',
          HttpStatus.BAD_REQUEST,
        );
      }
      for (const r of rows) {
        attrValueMap.set(r.id, {
          value: r.value,
          sortOrder: r.sortOrder,
          attrSort: r.attribute.sortOrder,
        });
      }
    }

    const productId = uuidv7();
    const { minPrice, maxPrice } = this.computePriceRange(
      input.base_price,
      normalizedVariants.map((v) => ({
        priceOverride: v.priceOverride !== null ? BigInt(v.priceOverride) : null,
        isActive: v.isActive,
      })),
    );

    const searchText = normalizeSearchText([
      input.name,
      styleCode,
      input.material,
      input.fit_style,
      category.name,
      brandName,
      ...normalizedVariants.map((v) => v.sku),
    ]);

    const created = await this.prisma.$transaction(async (tx) => {
      await tx.product.create({
        data: {
          id: productId,
          categoryId: input.category_id,
          brandId: input.brand_id ?? null,
          sizeGuideId: input.size_guide_id ?? null,
          styleCode,
          name: input.name.trim(),
          slug,
          description: input.description ?? null,
          material: input.material ?? null,
          fitStyle: input.fit_style ?? null,
          careInstructions: input.care_instructions ?? null,
          videoUrl: input.video_url ?? null,
          basePrice: BigInt(input.base_price),
          baseCompareAtPrice:
            input.base_compare_at_price !== null && input.base_compare_at_price !== undefined
              ? BigInt(input.base_compare_at_price)
              : null,
          minPrice,
          maxPrice,
          status: input.status ?? 'DRAFT',
          searchText,
        },
      });

      for (const v of normalizedVariants) {
        const label =
          v.attrIds.length === 0
            ? 'Mặc định'
            : v.attrIds
                .map((aid) => attrValueMap.get(aid)!)
                .sort((a, b) => a.attrSort - b.attrSort || a.sortOrder - b.sortOrder)
                .map((a) => a.value)
                .join(' / ');

        await tx.productVariant.create({
          data: {
            id: v.id,
            productId,
            sku: v.sku,
            variantLabel: label,
            attributeSignature: v.signature,
            priceOverride: v.priceOverride !== null ? BigInt(v.priceOverride) : null,
            compareAtPriceOverride:
              v.compareAtPriceOverride !== null ? BigInt(v.compareAtPriceOverride) : null,
            weightGrams: v.weightGrams,
            isDefault: v.isDefault,
            isActive: v.isActive,
            ...(v.attrIds.length > 0
              ? {
                  attributeValues: {
                    create: v.attrIds.map((attributeValueId) => ({ attributeValueId })),
                  },
                }
              : {}),
          },
        });
        await this.inventory?.ensureInventoryItem(tx, v.id);
      }

      return tx.product.findUniqueOrThrow({
        where: { id: productId },
        include: {
          variants: {
            include: {
              attributeValues: { include: { attributeValue: { include: { attribute: true } } } },
            },
          },
        },
      });
    });

    return {
      id: created.id,
      style_code: created.styleCode,
      slug: created.slug,
      status: created.status,
      min_price: Number(created.minPrice),
      max_price: Number(created.maxPrice),
      variants: created.variants.map((v) =>
        this.serializeVariant(v, created.basePrice, created.baseCompareAtPrice),
      ),
    };
  }

  async update(id: string, input: UpdateProductInput) {
    const existing = await this.prisma.product.findFirst({
      where: { id, deletedAt: null },
    });
    if (!existing) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy sản phẩm.',
        HttpStatus.NOT_FOUND,
      );
    }

    const nextPrice = input.base_price ?? Number(existing.basePrice);
    const nextCompare =
      input.base_compare_at_price !== undefined
        ? input.base_compare_at_price
        : existing.baseCompareAtPrice !== null
          ? Number(existing.baseCompareAtPrice)
          : null;
    this.validatePricePair(nextPrice, nextCompare, 'Giá bán cơ sở');

    const nextSlug = input.slug !== undefined ? toSlug(input.slug) : existing.slug;
    if (nextSlug !== existing.slug) {
      const dup = await this.prisma.product.findFirst({
        where: { slug: nextSlug, deletedAt: null, NOT: { id } },
      });
      if (dup) {
        throw new BusinessException(
          'VALIDATION_ERROR',
          'Đường dẫn (slug) đã tồn tại.',
          HttpStatus.CONFLICT,
        );
      }
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.product.update({
        where: { id },
        data: {
          ...(input.name !== undefined ? { name: input.name.trim() } : {}),
          slug: nextSlug,
          ...(input.category_id !== undefined ? { categoryId: input.category_id } : {}),
          ...(input.brand_id !== undefined ? { brandId: input.brand_id } : {}),
          ...(input.size_guide_id !== undefined ? { sizeGuideId: input.size_guide_id } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.material !== undefined ? { material: input.material } : {}),
          ...(input.fit_style !== undefined ? { fitStyle: input.fit_style } : {}),
          ...(input.care_instructions !== undefined
            ? { careInstructions: input.care_instructions }
            : {}),
          ...(input.video_url !== undefined ? { videoUrl: input.video_url } : {}),
          basePrice: BigInt(nextPrice),
          baseCompareAtPrice: nextCompare !== null ? BigInt(nextCompare) : null,
        },
      });
      await this.refreshProductDerivedFields(tx, id);
    });

    return this.getAdminById(id);
  }

  async changeStatus(id: string, nextStatus: ProductStatus) {
    const product = await this.prisma.product.findFirst({
      where: { id, deletedAt: null },
      include: {
        images: true,
        variants: { where: { deletedAt: null } },
      },
    });
    if (!product) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy sản phẩm.',
        HttpStatus.NOT_FOUND,
      );
    }

    const current = product.status as ProductStatus;
    if (current === nextStatus) {
      return { id: product.id, status: current };
    }

    if (!ALLOWED_STATUS_TRANSITIONS[current]?.includes(nextStatus)) {
      throw new BusinessException(
        'ORDER_INVALID_TRANSITION',
        `Không thể chuyển trạng thái sản phẩm từ ${current} sang ${nextStatus}.`,
        HttpStatus.CONFLICT,
      );
    }

    if (nextStatus === 'ACTIVE') {
      const hasPrimaryImage = product.images.some((img) => img.isPrimary);
      if (!hasPrimaryImage) {
        throw new BusinessException(
          'PRODUCT_PUBLISH_PRECONDITION_FAILED',
          'Sản phẩm cần có ít nhất 1 ảnh chính trước khi xuất bản.',
          HttpStatus.BAD_REQUEST,
        );
      }
      const hasActiveVariant = product.variants.some((v) => v.isActive);
      if (!hasActiveVariant) {
        throw new BusinessException(
          'PRODUCT_PUBLISH_PRECONDITION_FAILED',
          'Sản phẩm cần có ít nhất 1 biến thể đang hoạt động trước khi xuất bản.',
          HttpStatus.BAD_REQUEST,
        );
      }
      const categoryActive = await this.verifyCategoryChainActive(product.categoryId);
      if (!categoryActive) {
        throw new BusinessException(
          'PRODUCT_PUBLISH_PRECONDITION_FAILED',
          'Danh mục của sản phẩm đang bị ẩn, không thể xuất bản.',
          HttpStatus.BAD_REQUEST,
        );
      }
    }

    const updated = await this.prisma.product.update({
      where: { id },
      data: { status: nextStatus },
    });
    return { id: updated.id, status: updated.status };
  }

  async addVariant(productId: string, input: CreateVariantInput) {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, deletedAt: null },
    });
    if (!product) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy sản phẩm.',
        HttpStatus.NOT_FOUND,
      );
    }

    const sku = normalizeSku(input.sku);
    if (!SKU_REGEX.test(sku)) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Mã SKU phải từ 3–64 ký tự (A-Z, 0-9, -, _).',
        HttpStatus.BAD_REQUEST,
      );
    }

    const attrIds = Array.from(new Set(input.attribute_value_ids ?? []));
    const signature = buildAttributeSignature(attrIds);

    const [dupSku, dupSig] = await Promise.all([
      this.prisma.productVariant.findFirst({ where: { sku, deletedAt: null } }),
      this.prisma.productVariant.findFirst({
        where: { productId, attributeSignature: signature, deletedAt: null },
      }),
    ]);

    if (dupSku) {
      throw new BusinessException(
        'SKU_ALREADY_EXISTS',
        `Mã SKU "${sku}" đã tồn tại.`,
        HttpStatus.CONFLICT,
      );
    }
    if (dupSig) {
      throw new BusinessException(
        'SKU_ALREADY_EXISTS',
        'Tổ hợp thuộc tính biến thể này đã tồn tại trên sản phẩm.',
        HttpStatus.CONFLICT,
      );
    }

    if (input.price_override !== null && input.price_override !== undefined) {
      this.validatePricePair(
        input.price_override,
        input.compare_at_price_override,
        `Giá bán biến thể ${sku}`,
      );
    }

    let label = 'Mặc định';
    if (attrIds.length > 0) {
      const rows = await this.prisma.attributeValue.findMany({
        where: { id: { in: attrIds } },
        include: { attribute: { select: { sortOrder: true } } },
      });
      if (rows.length !== attrIds.length) {
        throw new BusinessException(
          'VALIDATION_ERROR',
          'Giá trị thuộc tính không tồn tại.',
          HttpStatus.BAD_REQUEST,
        );
      }
      label = rows
        .sort((a, b) => a.attribute.sortOrder - b.attribute.sortOrder || a.sortOrder - b.sortOrder)
        .map((r) => r.value)
        .join(' / ');
    }

    const variantId = uuidv7();
    const created = await this.prisma.$transaction(async (tx) => {
      const v = await tx.productVariant.create({
        data: {
          id: variantId,
          productId,
          sku,
          variantLabel: label,
          attributeSignature: signature,
          priceOverride:
            input.price_override !== null && input.price_override !== undefined
              ? BigInt(input.price_override)
              : null,
          compareAtPriceOverride:
            input.compare_at_price_override !== null &&
            input.compare_at_price_override !== undefined
              ? BigInt(input.compare_at_price_override)
              : null,
          weightGrams: input.weight_grams ?? 300,
          isDefault: input.is_default ?? false,
          isActive: input.is_active ?? true,
          ...(attrIds.length > 0
            ? {
                attributeValues: {
                  create: attrIds.map((attributeValueId) => ({ attributeValueId })),
                },
              }
            : {}),
        },
        include: {
          attributeValues: { include: { attributeValue: { include: { attribute: true } } } },
        },
      });
      await this.inventory?.ensureInventoryItem(tx, variantId);
      await this.refreshProductDerivedFields(tx, productId);
      return v;
    });

    return this.serializeVariant(created, product.basePrice, product.baseCompareAtPrice);
  }

  async updateVariant(productId: string, variantId: string, input: UpdateVariantInput) {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, deletedAt: null },
    });
    if (!product) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy sản phẩm.',
        HttpStatus.NOT_FOUND,
      );
    }
    const variant = await this.prisma.productVariant.findFirst({
      where: { id: variantId, productId, deletedAt: null },
    });
    if (!variant) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy biến thể.',
        HttpStatus.NOT_FOUND,
      );
    }

    let nextSku = variant.sku;
    if (input.sku !== undefined) {
      nextSku = normalizeSku(input.sku);
      if (!SKU_REGEX.test(nextSku)) {
        throw new BusinessException(
          'VALIDATION_ERROR',
          'Mã SKU không hợp lệ.',
          HttpStatus.BAD_REQUEST,
        );
      }
      if (nextSku !== variant.sku) {
        const dup = await this.prisma.productVariant.findFirst({
          where: { sku: nextSku, deletedAt: null, NOT: { id: variantId } },
        });
        if (dup) {
          throw new BusinessException(
            'SKU_ALREADY_EXISTS',
            `Mã SKU "${nextSku}" đã tồn tại.`,
            HttpStatus.CONFLICT,
          );
        }
      }
    }

    // Validate effective selling_price vs compare_at_price even when price_override is omitted (BR-PRD-05)
    const nextEffectivePrice =
      input.price_override !== undefined
        ? input.price_override !== null
          ? input.price_override
          : Number(product.basePrice)
        : variant.priceOverride !== null
          ? Number(variant.priceOverride)
          : Number(product.basePrice);
    const nextCompareAt =
      input.compare_at_price_override !== undefined
        ? input.compare_at_price_override
        : variant.compareAtPriceOverride !== null
          ? Number(variant.compareAtPriceOverride)
          : null;
    if (input.price_override !== undefined || input.compare_at_price_override !== undefined) {
      this.validatePricePair(nextEffectivePrice, nextCompareAt, `Giá bán biến thể ${nextSku}`);
    }

    // Block disabling the last active variant while Product is ACTIVE (§2.9)
    if (input.is_active === false && variant.isActive && product.status === 'ACTIVE') {
      const otherActiveCount = await this.prisma.productVariant.count({
        where: {
          productId,
          deletedAt: null,
          isActive: true,
          NOT: { id: variantId },
        },
      });
      if (otherActiveCount === 0) {
        throw new BusinessException(
          'PRODUCT_PUBLISH_PRECONDITION_FAILED',
          'Không thể tắt biến thể cuối cùng khi sản phẩm đang ACTIVE; vui lòng ẩn sản phẩm trước.',
          HttpStatus.BAD_REQUEST,
        );
      }
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      if (nextSku !== variant.sku) {
        const [hasInventoryHistory, hasOrderHistory] = await Promise.all([
          this.inventory
            ? this.inventory.hasVariantHistory(variantId, tx)
            : Promise.resolve(false),
          this.orders
            ? this.orders.hasVariantOrderHistory(variantId, tx)
            : Promise.resolve(false),
        ]);
        if (hasInventoryHistory || hasOrderHistory) {
          throw new BusinessException(
            'SKU_IMMUTABLE_HAS_HISTORY',
            'Không thể sửa mã SKU đã phát sinh lịch sử kho hoặc đơn hàng.',
            HttpStatus.CONFLICT,
          );
        }
      }

      const v = await tx.productVariant.update({
        where: { id: variantId },
        data: {
          sku: nextSku,
          ...(input.price_override !== undefined
            ? {
                priceOverride:
                  input.price_override !== null ? BigInt(input.price_override) : null,
              }
            : {}),
          ...(input.compare_at_price_override !== undefined
            ? {
                compareAtPriceOverride:
                  input.compare_at_price_override !== null
                    ? BigInt(input.compare_at_price_override)
                    : null,
              }
            : {}),
          ...(input.weight_grams !== undefined ? { weightGrams: input.weight_grams } : {}),
          ...(input.is_default !== undefined ? { isDefault: input.is_default } : {}),
          ...(input.is_active !== undefined ? { isActive: input.is_active } : {}),
        },
        include: {
          attributeValues: { include: { attributeValue: { include: { attribute: true } } } },
        },
      });
      await this.refreshProductDerivedFields(tx, productId);
      return v;
    });

    const availabilityMap = this.inventory
      ? await this.inventory.getAvailabilityMap([updated.id])
      : new Map<string, VariantAvailability>();

    return this.serializeVariant(
      updated,
      product.basePrice,
      product.baseCompareAtPrice,
      availabilityMap.get(updated.id),
    );
  }

  async attachImage(productId: string, input: AttachProductImageInput) {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, deletedAt: null },
      include: { images: true },
    });
    if (!product) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy sản phẩm.',
        HttpStatus.NOT_FOUND,
      );
    }
    if (product.images.length >= MAX_IMAGES_PER_PRODUCT) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        `Mỗi sản phẩm tối đa ${MAX_IMAGES_PER_PRODUCT} ảnh.`,
        HttpStatus.BAD_REQUEST,
      );
    }

    this.storage.validatePersistedMedia({
      objectKey: input.object_key,
      imageUrl: input.image_url,
      mimeType: input.mime_type ?? undefined,
      fileSizeBytes: input.file_size_bytes ?? undefined,
      folder: 'products',
    });

    const shouldBePrimary = input.is_primary ?? product.images.length === 0;

    const created = await this.prisma.$transaction(async (tx) => {
      if (shouldBePrimary) {
        await tx.productImage.updateMany({
          where: { productId, isPrimary: true },
          data: { isPrimary: false },
        });
      }
      return tx.productImage.create({
        data: {
          id: uuidv7(),
          productId,
          colorAttributeValueId: input.color_attribute_value_id ?? null,
          objectKey: input.object_key,
          imageUrl: input.image_url,
          altText: input.alt_text ?? null,
          sortOrder: input.sort_order ?? product.images.length,
          isPrimary: shouldBePrimary,
          width: input.width ?? null,
          height: input.height ?? null,
          mimeType: input.mime_type ?? null,
          fileSizeBytes: input.file_size_bytes ?? null,
          isEmbeddingIndexed: false, // Phase 12 Visual Search hook (FR-PRD-14)
        },
      });
    });

    return {
      id: created.id,
      object_key: created.objectKey,
      image_url: created.imageUrl,
      color_attribute_value_id: created.colorAttributeValueId,
      alt_text: created.altText,
      sort_order: created.sortOrder,
      is_primary: created.isPrimary,
      width: created.width,
      height: created.height,
      mime_type: created.mimeType,
      file_size_bytes: created.fileSizeBytes,
      is_embedding_indexed: created.isEmbeddingIndexed,
    };
  }

  async deleteImage(productId: string, mediaId: string) {
    const img = await this.prisma.productImage.findFirst({
      where: { id: mediaId, productId },
    });
    if (!img) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy ảnh sản phẩm.',
        HttpStatus.NOT_FOUND,
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.productImage.delete({ where: { id: mediaId } });
      // Auto-promote next lowest sort_order image if primary was deleted (BR-PRD-06)
      if (img.isPrimary) {
        const nextImg = await tx.productImage.findFirst({
          where: { productId },
          orderBy: { sortOrder: 'asc' },
        });
        if (nextImg) {
          await tx.productImage.update({
            where: { id: nextImg.id },
            data: { isPrimary: true },
          });
        }
      }
    });

    return { deleted: true, id: mediaId };
  }

  async softDeleteProduct(id: string) {
    const existing = await this.prisma.product.findFirst({
      where: { id, deletedAt: null },
      include: { variants: { select: { id: true } } },
    });
    if (!existing) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy sản phẩm.',
        HttpStatus.NOT_FOUND,
      );
    }

    const variantIds = (existing.variants ?? []).map((v) => v.id);

    await this.prisma.$transaction(async (tx) => {
      if (variantIds.length > 0) {
        const [hasInventoryHistory, hasOrderHistory] = await Promise.all([
          this.inventory
            ? this.inventory.hasAnyVariantHistory(variantIds, tx)
            : Promise.resolve(false),
          this.orders
            ? this.orders.hasAnyVariantOrderHistory(variantIds, tx)
            : Promise.resolve(false),
        ]);
        if (hasInventoryHistory || hasOrderHistory) {
          throw new BusinessException(
            'SKU_IMMUTABLE_HAS_HISTORY',
            'Không thể xóa cứng sản phẩm đã phát sinh lịch sử kho hoặc đơn hàng.',
            HttpStatus.CONFLICT,
          );
        }
        if (this.inventory) {
          await this.inventory.deleteInventoryItemsForVariants(tx, variantIds);
        }
      }
      await tx.productVariant.deleteMany({ where: { productId: id } });
      await tx.product.delete({ where: { id } });
    });
    return { deleted: true, id };
  }

  /**
   * Public cross-module lookup for CartModule and CouponModule (tech_spec.md §2.2.A).
   * Enforces soft-delete (deletedAt: null) across Variant, Product, and full 3-level Category materialized_path.
   */
  async findVariantsForCart(
    variantIds: string[],
    tx?: Prisma.TransactionClient,
  ): Promise<Map<string, CatalogVariantForCart>> {
    const uniqueIds = Array.from(new Set(variantIds.filter(Boolean)));
    const result = new Map<string, CatalogVariantForCart>();
    if (uniqueIds.length === 0) return result;

    const client = tx ?? this.prisma;
    const rows = await client.productVariant.findMany({
      where: { id: { in: uniqueIds } },
      include: {
        attributeValues: {
          include: {
            attributeValue: {
              include: { attribute: true },
            },
          },
          orderBy: {
            attributeValue: { attribute: { sortOrder: 'asc' } },
          },
        },
        product: {
          include: {
            category: {
              select: {
                id: true,
                isActive: true,
                deletedAt: true,
                materializedPath: true,
              },
            },
            images: {
              orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }],
              select: {
                imageUrl: true,
                colorAttributeValueId: true,
                isPrimary: true,
                sortOrder: true,
              },
            },
          },
        },
      },
    });

    const ancestorIds = Array.from(
      new Set(
        rows.flatMap((r) =>
          r.product.category
            ? r.product.category.materializedPath.split('/').filter(Boolean)
            : [],
        ),
      ),
    );

    const activeAncestors = ancestorIds.length
      ? await client.category.findMany({
          where: { id: { in: ancestorIds }, deletedAt: null, isActive: true },
          select: { id: true },
        })
      : [];
    const activeCatSet = new Set(activeAncestors.map((c) => c.id));

    for (const row of rows) {
      const cat = row.product.category;
      const rawChain = cat ? cat.materializedPath.split('/').filter(Boolean) : [];
      const allAncestorsActive =
        rawChain.length > 0 && rawChain.every((cid) => activeCatSet.has(cid));
      const isPurchasable =
        row.deletedAt === null &&
        row.isActive &&
        row.product.deletedAt === null &&
        row.product.status === 'ACTIVE' &&
        cat !== null &&
        cat.deletedAt === null &&
        cat.isActive &&
        allAncestorsActive;

      const attrParts = row.attributeValues
        .map((av) => av.attributeValue.value)
        .filter(Boolean);
      const variantLabel =
        attrParts.length > 0 ? attrParts.join(' / ') : row.variantLabel || 'Mặc định';

      const currentPrice = Number(row.priceOverride ?? row.product.basePrice);
      const rawCompare = row.compareAtPriceOverride ?? row.product.baseCompareAtPrice;
      const compareAtPrice =
        rawCompare !== null && Number(rawCompare) > currentPrice
          ? Number(rawCompare)
          : null;

      const colorAttrValId =
        row.attributeValues.find((av) => av.attributeValue.attribute.code === 'color')
          ?.attributeValueId ?? null;
      const colorMatchedImg = colorAttrValId
        ? row.product.images.find((img) => img.colorAttributeValueId === colorAttrValId)
        : undefined;
      const thumbnailUrl =
        colorMatchedImg?.imageUrl ?? row.product.images[0]?.imageUrl ?? null;

      result.set(row.id, {
        variantId: row.id,
        sku: row.sku,
        variantLabel,
        productId: row.productId,
        productName: row.product.name,
        productSlug: row.product.slug,
        categoryId: row.product.categoryId,
        categoryIds: rawChain.filter((cid) => activeCatSet.has(cid)),
        currentPrice,
        compareAtPrice,
        weightGrams: row.weightGrams,
        thumbnailUrl,
        isPurchasable,
      });
    }

    return result;
  }

  /**
   * Public cross-module API (CatalogModule): row-lock a product inside an open
   * transaction before another module aggregates rating stats (Table Ownership).
   */
  async lockProductForUpdate(
    productId: string,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    await tx.$queryRaw`SELECT id FROM products WHERE id = ${productId}::uuid FOR UPDATE`;
  }

  /**
   * Public cross-module API (CatalogModule): persist precomputed avg_rating
   * (DECIMAL(3,2)) and review_count supplied by ReviewsService (Table Ownership).
   * Spec: docs/srs/07-review-and-notification.md (FR-11-05, BR-11-06, EC-11-01, EC-11-04).
   */
  async updateProductRatingStats(
    productId: string,
    stats: { avgRating: number; reviewCount: number },
    tx?: Prisma.TransactionClient,
  ): Promise<{ avgRating: number; reviewCount: number }> {
    const db = tx ?? this.prisma;
    const reviewCount = Math.max(0, Math.trunc(stats.reviewCount));
    const avgRating =
      reviewCount === 0 ? 0 : Math.round(Number(stats.avgRating) * 100) / 100;

    await db.product.update({
      where: { id: productId },
      data: {
        avgRating: avgRating.toFixed(2),
        reviewCount,
      },
    });

    return { avgRating, reviewCount };
  }
}
