import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import {
  buildPaginationMeta,
  BusinessException,
  type PaginationMeta,
} from '../common/api-response';
import { InventoryService } from '../inventory/inventory.service';
import type { VariantAvailability } from '../inventory/inventory.types';
import { PrismaService } from '../prisma/prisma.service';

const MAX_WISHLIST_ITEMS = 200; // BR-01-11

@Injectable()
export class WishlistService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly inventory?: InventoryService,
  ) {}

  async list(
    userId: string,
    page = 1,
    limit = 24,
  ): Promise<{ items: unknown[]; meta: PaginationMeta }> {
    const safePage = Math.max(1, page);
    const safeLimit = Math.min(50, Math.max(1, limit));

    const [total, rows] = await Promise.all([
      this.prisma.wishlistItem.count({ where: { userId } }),
      this.prisma.wishlistItem.findMany({
        where: { userId },
        orderBy: [{ createdAt: 'desc' }, { productId: 'desc' }],
        skip: (safePage - 1) * safeLimit,
        take: safeLimit,
        include: {
          product: {
            include: {
              images: {
                orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }],
                take: 1,
              },
              variants: {
                where: { deletedAt: null, isActive: true },
                select: { id: true },
              },
            },
          },
        },
      }),
    ]);

    const allVariantIds = rows.flatMap((row) => row.product.variants.map((v) => v.id));
    const availabilityMap = this.inventory
      ? await this.inventory.getAvailabilityMap(allVariantIds)
      : new Map<string, VariantAvailability>();

    const items = rows.map((row) => ({
      product_id: row.productId,
      added_at: row.createdAt.toISOString(),
      product: {
        id: row.product.id,
        name: row.product.name,
        slug: row.product.slug,
        style_code: row.product.styleCode,
        min_price: Number(row.product.minPrice),
        max_price: Number(row.product.maxPrice),
        compare_at_price: row.product.baseCompareAtPrice
          ? Number(row.product.baseCompareAtPrice)
          : null,
        primary_image_url: row.product.images[0]?.imageUrl ?? null,
        in_stock:
          row.product.status === 'ACTIVE' &&
          row.product.variants.some((v) => (availabilityMap.get(v.id)?.availableQty ?? 0) > 0),
      },
    }));

    return { items, meta: buildPaginationMeta(safePage, safeLimit, total) };
  }

  async add(userId: string, productId: string) {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, status: 'ACTIVE', deletedAt: null },
      select: { id: true },
    });
    if (!product) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy sản phẩm đang mở bán.',
        HttpStatus.NOT_FOUND,
      );
    }

    const existing = await this.prisma.wishlistItem.findUnique({
      where: { userId_productId: { userId, productId } },
    });
    if (existing) {
      return { product_id: productId, added_at: existing.createdAt.toISOString() };
    }

    const count = await this.prisma.wishlistItem.count({ where: { userId } });
    if (count >= MAX_WISHLIST_ITEMS) {
      throw new BusinessException(
        'WISHLIST_LIMIT_EXCEEDED',
        `Danh sách yêu thích đã đạt tối đa ${MAX_WISHLIST_ITEMS} sản phẩm.`,
        HttpStatus.BAD_REQUEST,
      );
    }

    const created = await this.prisma.wishlistItem.create({
      data: { userId, productId },
    });
    return { product_id: created.productId, added_at: created.createdAt.toISOString() };
  }

  async remove(userId: string, productId: string) {
    const existing = await this.prisma.wishlistItem.findUnique({
      where: { userId_productId: { userId, productId } },
    });
    if (!existing) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Sản phẩm không có trong danh sách yêu thích.',
        HttpStatus.NOT_FOUND,
      );
    }
    await this.prisma.wishlistItem.delete({
      where: { userId_productId: { userId, productId } },
    });
    return { removed: true, product_id: productId };
  }
}
