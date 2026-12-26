import { randomUUID } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import type { Cart, CartItem, Prisma } from '@prisma/client';
import {
  ProductsService,
  type CatalogVariantForCart,
} from '../catalog/products.service';
import { BusinessException } from '../common/api-response';
import { uuidv7 } from '../common/uuidv7';
import { CouponService } from '../coupon/coupon.service';
import type { CouponLineForPricing } from '../coupon/coupon.types';
import { InventoryService } from '../inventory/inventory.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  getGuestCartTtlDays,
  isValidUuid,
  type CartIdentity,
  type CartLineStatus,
  type CartLineView,
  type CartMergeWarning,
  type CartView,
  type MergeCartResult,
} from './cart.types';

const MAX_LINES_PER_CART = 50;
const MAX_QTY_PER_SKU = 20;

type CartRowWithItems = Cart & { items: CartItem[] };

const cartItemsInclude = {
  items: {
    orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }],
  },
} satisfies Prisma.CartInclude;

function asInt(v: bigint | number | null | undefined): number {
  if (v == null) return 0;
  return typeof v === 'bigint' ? Number(v) : v;
}

function makeEmptyCart(anonId?: string | null): CartView {
  return {
    cart_id: null,
    anonymous_session_id: anonId ?? null,
    items: [],
    applied_coupons: [],
    coupon_messages: [],
    summary: {
      selected_items_count: 0,
      selected_total_qty: 0,
      subtotal: 0,
      product_discount: 0,
      shipping_discount: 0,
      estimated_total: 0,
      has_blocking_issues: false,
      has_price_changes: false,
    },
  };
}

@Injectable()
export class CartService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly coupons: CouponService,
    private readonly products: ProductsService,
  ) {}

  private normalizeIdentity(identity: CartIdentity): {
    userId: string | null;
    anonymousSessionId: string | null;
  } {
    const userId = isValidUuid(identity.userId)
      ? identity.userId.trim().toLowerCase()
      : null;
    const anonymousSessionId = isValidUuid(identity.anonymousSessionId)
      ? identity.anonymousSessionId.trim().toLowerCase()
      : null;
    return { userId, anonymousSessionId };
  }

  private guestExpiry(): Date {
    const d = new Date();
    d.setDate(d.getDate() + getGuestCartTtlDays());
    return d;
  }

  private async expireGuestCartIfNeeded(
    anonymousSessionId: string,
    client: Prisma.TransactionClient | PrismaService,
    now: Date,
  ): Promise<void> {
    await client.cart.updateMany({
      where: {
        userId: null,
        anonymousSessionId,
        status: 'ACTIVE',
        expiresAt: { lte: now },
      },
      data: { status: 'ABANDONED' },
    });
  }

  async getOrCreateCart(
    identity: CartIdentity,
    options?: { createIfMissing?: boolean; tx?: Prisma.TransactionClient },
  ): Promise<CartRowWithItems | null> {
    const id = this.normalizeIdentity(identity);
    const client = options?.tx ?? this.prisma;
    const now = new Date();

    if (id.userId) {
      const existing = await client.cart.findFirst({
        where: { userId: id.userId, status: 'ACTIVE' },
        include: cartItemsInclude,
      });
      if (existing) return existing;
      if (!options?.createIfMissing) return null;
      return client.cart.create({
        data: {
          id: uuidv7(),
          userId: id.userId,
          anonymousSessionId: null,
          status: 'ACTIVE',
          expiresAt: null,
        },
        include: cartItemsInclude,
      });
    }

    if (id.anonymousSessionId) {
      await this.expireGuestCartIfNeeded(id.anonymousSessionId, client, now);
      const existing = await client.cart.findFirst({
        where: {
          anonymousSessionId: id.anonymousSessionId,
          status: 'ACTIVE',
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        },
        include: cartItemsInclude,
      });
      if (existing) return existing;
      if (!options?.createIfMissing) return null;
      return client.cart.create({
        data: {
          id: uuidv7(),
          userId: null,
          anonymousSessionId: id.anonymousSessionId,
          status: 'ACTIVE',
          expiresAt: this.guestExpiry(),
        },
        include: cartItemsInclude,
      });
    }

    return null;
  }

  private async loadCartById(
    cartId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<CartRowWithItems | null> {
    const client = tx ?? this.prisma;
    return client.cart.findUnique({
      where: { id: cartId },
      include: cartItemsInclude,
    });
  }

  private assertVariantPurchasable(
    variant: CatalogVariantForCart | undefined,
  ): asserts variant is CatalogVariantForCart {
    if (!variant) {
      throw new BusinessException(
        'CART_SKU_UNAVAILABLE',
        'Phiên bản sản phẩm không tồn tại hoặc đã ngừng kinh doanh.',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (!variant.isPurchasable) {
      throw new BusinessException(
        'CART_SKU_UNAVAILABLE',
        'Phiên bản sản phẩm hiện không còn kinh doanh.',
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  async getCart(identity: CartIdentity): Promise<CartView> {
    const id = this.normalizeIdentity(identity);
    const cart = await this.getOrCreateCart(id, { createIfMissing: false });
    if (!cart) return makeEmptyCart(id.anonymousSessionId);
    const { cart: refreshed, couponInvalidMessages } = await this.revalidateCart(
      cart.id,
    );
    return this.buildCartView(
      refreshed ?? cart,
      id.anonymousSessionId,
      couponInvalidMessages,
    );
  }

  async addItem(
    identity: CartIdentity,
    input: { sku_id: string; quantity: number },
  ): Promise<{ cart: CartView; anonymous_session_id: string | null }> {
    const normalized = this.normalizeIdentity(identity);
    const isGuest = !normalized.userId;
    const anonymousSessionId =
      normalized.anonymousSessionId ?? (isGuest ? randomUUID() : null);
    const effectiveIdentity: CartIdentity = {
      userId: normalized.userId,
      anonymousSessionId: isGuest ? anonymousSessionId : null,
    };

    const result = await this.prisma.$transaction(async (tx) => {
      const variantsMap = await this.products.findVariantsForCart(
        [input.sku_id],
        tx,
      );
      const variant = variantsMap.get(input.sku_id);
      this.assertVariantPurchasable(variant);

      const availMap = await this.inventory.getAvailabilityMap(
        [input.sku_id],
        undefined,
        tx,
      );
      const availableQty = availMap.get(input.sku_id)?.availableQty ?? 0;

      const cart = await this.getOrCreateCart(effectiveIdentity, {
        createIfMissing: true,
        tx,
      });
      if (!cart) {
        throw new BusinessException(
          'VALIDATION_ERROR',
          'Không thể khởi tạo giỏ hàng.',
          HttpStatus.BAD_REQUEST,
        );
      }

      const existingLine = cart.items.find((l) => l.variantId === input.sku_id);
      const targetQty = (existingLine?.quantity ?? 0) + input.quantity;

      if (!existingLine && cart.items.length >= MAX_LINES_PER_CART) {
        throw new BusinessException(
          'CART_LIMIT_EXCEEDED',
          'Giỏ hàng đã đạt tối đa 50 dòng sản phẩm.',
          HttpStatus.BAD_REQUEST,
        );
      }
      if (targetQty > MAX_QTY_PER_SKU) {
        throw new BusinessException(
          'CART_LIMIT_EXCEEDED',
          'Mỗi SKU chỉ được mua tối đa 20 sản phẩm trong giỏ hàng.',
          HttpStatus.BAD_REQUEST,
        );
      }
      if (targetQty > availableQty) {
        if (existingLine) {
          throw new BusinessException(
            'INVENTORY_INSUFFICIENT_STOCK',
            `Bạn đã có ${existingLine.quantity} sản phẩm này trong giỏ. Kho chỉ còn ${availableQty} sản phẩm.`,
            HttpStatus.CONFLICT,
          );
        }
        throw new BusinessException(
          'INVENTORY_INSUFFICIENT_STOCK',
          availableQty <= 0
            ? 'Sản phẩm này vừa hết hàng.'
            : `Kho chỉ còn ${availableQty} sản phẩm.`,
          HttpStatus.CONFLICT,
        );
      }

      if (existingLine) {
        await tx.cartItem.update({
          where: { id: existingLine.id },
          data: {
            quantity: targetQty,
            unitPriceAtAdded: BigInt(variant.currentPrice),
            isSelected: true,
          },
        });
      } else {
        await tx.cartItem.create({
          data: {
            id: uuidv7(),
            cartId: cart.id,
            variantId: input.sku_id,
            quantity: input.quantity,
            unitPriceAtAdded: BigInt(variant.currentPrice),
            isSelected: true,
          },
        });
      }

      await tx.cart.update({
        where: { id: cart.id },
        data: { expiresAt: isGuest ? this.guestExpiry() : null },
      });

      return { cartId: cart.id, anonymousSessionId };
    });

    const { cart: refreshed, couponInvalidMessages } = await this.revalidateCart(
      result.cartId,
    );
    return {
      cart: await this.buildCartView(
        refreshed!,
        result.anonymousSessionId,
        couponInvalidMessages,
      ),
      anonymous_session_id: result.anonymousSessionId,
    };
  }

  async updateItem(
    identity: CartIdentity,
    itemId: string,
    input: { quantity?: number; is_selected?: boolean },
  ): Promise<CartView> {
    const normalized = this.normalizeIdentity(identity);
    const cart = await this.getOrCreateCart(normalized, {
      createIfMissing: false,
    });
    if (!cart) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy giỏ hàng.',
        HttpStatus.NOT_FOUND,
      );
    }
    const line = cart.items.find((i) => i.id === itemId);
    if (!line) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy sản phẩm trong giỏ hàng.',
        HttpStatus.NOT_FOUND,
      );
    }

    if (input.quantity !== undefined) {
      if (input.quantity <= 0) {
        await this.prisma.cartItem.delete({ where: { id: itemId } });
      } else {
        if (input.quantity > MAX_QTY_PER_SKU) {
          throw new BusinessException(
            'VALIDATION_ERROR',
            'Số lượng phải là số nguyên từ 1 đến 20.',
            HttpStatus.BAD_REQUEST,
          );
        }
        const [variantsMap, availMap] = await Promise.all([
          this.products.findVariantsForCart([line.variantId]),
          this.inventory.getAvailabilityMap([line.variantId]),
        ]);
        const variant = variantsMap.get(line.variantId);
        this.assertVariantPurchasable(variant);
        const availableQty = availMap.get(line.variantId)?.availableQty ?? 0;
        if (input.quantity > availableQty) {
          throw new BusinessException(
            'INVENTORY_INSUFFICIENT_STOCK',
            `Kho chỉ còn ${availableQty} sản phẩm.`,
            HttpStatus.CONFLICT,
          );
        }
        await this.prisma.cartItem.update({
          where: { id: itemId },
          data: {
            quantity: input.quantity,
            isSelected: input.is_selected ?? line.isSelected,
          },
        });
      }
    } else if (input.is_selected !== undefined) {
      await this.prisma.cartItem.update({
        where: { id: itemId },
        data: { isSelected: input.is_selected },
      });
    }

    const { cart: refreshed, couponInvalidMessages } = await this.revalidateCart(
      cart.id,
    );
    return this.buildCartView(
      refreshed!,
      normalized.anonymousSessionId,
      couponInvalidMessages,
    );
  }

  async changeVariant(
    identity: CartIdentity,
    itemId: string,
    targetSkuId: string,
  ): Promise<CartView> {
    const normalized = this.normalizeIdentity(identity);
    const cart = await this.getOrCreateCart(normalized, {
      createIfMissing: false,
    });
    if (!cart) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy giỏ hàng.',
        HttpStatus.NOT_FOUND,
      );
    }
    const source = cart.items.find((i) => i.id === itemId);
    if (!source) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy sản phẩm trong giỏ hàng.',
        HttpStatus.NOT_FOUND,
      );
    }

    const variantsMap = await this.products.findVariantsForCart([
      source.variantId,
      targetSkuId,
    ]);
    const sourceMeta = variantsMap.get(source.variantId);
    const targetMeta = variantsMap.get(targetSkuId);
    this.assertVariantPurchasable(targetMeta);

    if (!sourceMeta || targetMeta.productId !== sourceMeta.productId) {
      throw new BusinessException(
        'CART_INVALID_VARIANT_SWITCH',
        'Phân loại màu sắc/kích thước không hợp lệ cho sản phẩm này.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const availMap = await this.inventory.getAvailabilityMap([targetSkuId]);
    const availableQty = availMap.get(targetSkuId)?.availableQty ?? 0;
    if (availableQty <= 0) {
      throw new BusinessException(
        'INVENTORY_INSUFFICIENT_STOCK',
        'Phân loại màu/size này hiện đã hết hàng.',
        HttpStatus.CONFLICT,
      );
    }

    const nextQty = Math.min(source.quantity, availableQty, MAX_QTY_PER_SKU);
    const existingTarget = cart.items.find(
      (i) => i.variantId === targetSkuId && i.id !== itemId,
    );

    await this.prisma.$transaction(async (tx) => {
      if (existingTarget) {
        const mergedQty = Math.min(
          existingTarget.quantity + nextQty,
          availableQty,
          MAX_QTY_PER_SKU,
        );
        await tx.cartItem.update({
          where: { id: existingTarget.id },
          data: {
            quantity: mergedQty,
            isSelected: true,
            unitPriceAtAdded: BigInt(targetMeta.currentPrice),
          },
        });
        await tx.cartItem.delete({ where: { id: itemId } });
      } else {
        await tx.cartItem.update({
          where: { id: itemId },
          data: {
            variantId: targetSkuId,
            quantity: nextQty,
            unitPriceAtAdded: BigInt(targetMeta.currentPrice),
            isSelected: true,
          },
        });
      }
    });

    const { cart: refreshed, couponInvalidMessages } = await this.revalidateCart(
      cart.id,
    );
    return this.buildCartView(
      refreshed!,
      normalized.anonymousSessionId,
      couponInvalidMessages,
    );
  }

  async removeItem(identity: CartIdentity, itemId: string): Promise<CartView> {
    const normalized = this.normalizeIdentity(identity);
    const cart = await this.getOrCreateCart(normalized, {
      createIfMissing: false,
    });
    if (!cart) return makeEmptyCart(normalized.anonymousSessionId);
    const line = cart.items.find((i) => i.id === itemId);
    if (!line) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy sản phẩm trong giỏ hàng.',
        HttpStatus.NOT_FOUND,
      );
    }
    await this.prisma.cartItem.delete({ where: { id: itemId } });
    const { cart: refreshed, couponInvalidMessages } = await this.revalidateCart(
      cart.id,
    );
    return this.buildCartView(
      refreshed!,
      normalized.anonymousSessionId,
      couponInvalidMessages,
    );
  }

  async bulkRemove(
    identity: CartIdentity,
    options: { ids?: string[]; invalid_only?: boolean },
  ): Promise<CartView> {
    const normalized = this.normalizeIdentity(identity);
    const cart = await this.getOrCreateCart(normalized, {
      createIfMissing: false,
    });
    if (!cart) return makeEmptyCart(normalized.anonymousSessionId);

    const targetIds = new Set<string>();
    if (options.ids?.length) {
      for (const id of options.ids) {
        if (!isValidUuid(id)) {
          throw new BusinessException(
            'VALIDATION_ERROR',
            'Danh sách ID dòng giỏ hàng không hợp lệ.',
            HttpStatus.BAD_REQUEST,
          );
        }
        targetIds.add(id.trim().toLowerCase());
      }
    }
    if (options.invalid_only) {
      const { cart: revalidated } = await this.revalidateCart(cart.id);
      const view = await this.buildCartView(
        revalidated ?? cart,
        normalized.anonymousSessionId,
      );
      view.items
        .filter((i) => i.line_status !== 'AVAILABLE')
        .forEach((i) => targetIds.add(i.id));
    }

    if (targetIds.size > 0) {
      await this.prisma.cartItem.deleteMany({
        where: { cartId: cart.id, id: { in: Array.from(targetIds) } },
      });
    }

    const { cart: refreshed, couponInvalidMessages } = await this.revalidateCart(
      cart.id,
    );
    return this.buildCartView(
      refreshed!,
      normalized.anonymousSessionId,
      couponInvalidMessages,
    );
  }

  async validateForCheckout(identity: CartIdentity): Promise<CartView> {
    const normalized = this.normalizeIdentity(identity);
    const cart = await this.getOrCreateCart(normalized, {
      createIfMissing: false,
    });
    if (!cart) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Giỏ hàng trống hoặc không tồn tại.',
        HttpStatus.BAD_REQUEST,
      );
    }
    const { cart: revalidated, couponInvalidMessages } =
      await this.revalidateCart(cart.id);
    const view = await this.buildCartView(
      revalidated ?? cart,
      normalized.anonymousSessionId,
      couponInvalidMessages,
    );
    const selected = view.items.filter((i) => i.is_selected);
    if (selected.length === 0) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Vui lòng chọn ít nhất 1 sản phẩm để thanh toán.',
        HttpStatus.BAD_REQUEST,
      );
    }
    const blocking = selected.find((i) => i.line_status !== 'AVAILABLE');
    if (blocking) {
      const code =
        blocking.line_status === 'OUT_OF_STOCK' ||
        blocking.line_status === 'INSUFFICIENT_STOCK'
          ? 'INVENTORY_INSUFFICIENT_STOCK'
          : 'CART_SKU_UNAVAILABLE';
      throw new BusinessException(
        code,
        'Một số sản phẩm trong giỏ hàng không đủ điều kiện để đặt hàng.',
        HttpStatus.CONFLICT,
      );
    }
    return view;
  }

  async mergeGuestCartToUser(
    userId: string,
    anonymousSessionId: string | null | undefined,
  ): Promise<MergeCartResult> {
    const validAnonId = isValidUuid(anonymousSessionId)
      ? anonymousSessionId.trim().toLowerCase()
      : null;

    if (!validAnonId) {
      const cart = await this.getOrCreateCart(
        { userId },
        { createIfMissing: false },
      );
      if (!cart) {
        return {
          merged: false,
          merged_items_count: 0,
          cart: makeEmptyCart(null),
          warnings: [],
        };
      }
      const { cart: refreshed, couponInvalidMessages } =
        await this.revalidateCart(cart.id);
      return {
        merged: false,
        merged_items_count: 0,
        cart: await this.buildCartView(
          refreshed ?? cart,
          null,
          couponInvalidMessages,
        ),
        warnings: [],
      };
    }

    const now = new Date();
    const result = await this.prisma.$transaction(async (tx) => {
      await this.expireGuestCartIfNeeded(validAnonId, tx, now);

      const anon = await tx.cart.findFirst({
        where: {
          anonymousSessionId: validAnonId,
          status: 'ACTIVE',
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        },
        include: cartItemsInclude,
      });

      let userCart = await tx.cart.findFirst({
        where: { userId, status: 'ACTIVE' },
        include: cartItemsInclude,
      });

      if (!anon || anon.items.length === 0) {
        if (anon) {
          await tx.cart.update({
            where: { id: anon.id },
            data: { status: 'MERGED', expiresAt: now },
          });
        }
        return {
          merged: false,
          mergedItemsCount: 0,
          userCartId: userCart?.id ?? null,
          warnings: [] as CartMergeWarning[],
        };
      }

      if (!userCart) {
        userCart = await tx.cart.create({
          data: {
            id: uuidv7(),
            userId,
            anonymousSessionId: null,
            status: 'ACTIVE',
            expiresAt: null,
          },
          include: cartItemsInclude,
        });
      }

      const warnings: CartMergeWarning[] = [];
      const variantIds = Array.from(
        new Set([
          ...anon.items.map((i) => i.variantId),
          ...userCart.items.map((i) => i.variantId),
        ]),
      );
      const [variantsMap, availMap] = await Promise.all([
        this.products.findVariantsForCart(variantIds, tx),
        this.inventory.getAvailabilityMap(variantIds, undefined, tx),
      ]);

      const existingByVariant = new Map(
        userCart.items.map((i) => [i.variantId, i]),
      );
      let lineCount = userCart.items.length;
      let mergedItemsCount = 0;
      const anonItems = [...anon.items].sort(
        (a, b) => b.updatedAt.getTime() - a.updatedAt.getTime(),
      );

      for (const anonLine of anonItems) {
        const meta = variantsMap.get(anonLine.variantId);
        const sku = meta?.sku ?? anonLine.variantId;
        const displayTitle = meta
          ? `${meta.productName} (${meta.variantLabel})`
          : sku;
        const availableQty = availMap.get(anonLine.variantId)?.availableQty ?? 0;
        const existing = existingByVariant.get(anonLine.variantId);

        if (!meta || !meta.isPurchasable) {
          warnings.push({
            sku,
            code: 'SKU_UNAVAILABLE',
            message: `${displayTitle} hiện không còn kinh doanh.`,
          });
          if (!existing && lineCount < MAX_LINES_PER_CART) {
            const created = await tx.cartItem.create({
              data: {
                id: uuidv7(),
                cartId: userCart.id,
                variantId: anonLine.variantId,
                quantity: Math.min(anonLine.quantity, MAX_QTY_PER_SKU),
                unitPriceAtAdded: anonLine.unitPriceAtAdded,
                isSelected: false,
              },
            });
            existingByVariant.set(anonLine.variantId, created);
            lineCount += 1;
            mergedItemsCount += 1;
          }
          continue;
        }

        if (existing) {
          if (availableQty <= 0) {
            warnings.push({
              sku,
              code: 'OUT_OF_STOCK',
              message: `${displayTitle} hiện đã hết hàng.`,
            });
            await tx.cartItem.update({
              where: { id: existing.id },
              data: { isSelected: false },
            });
            continue;
          }

          const desired = existing.quantity + anonLine.quantity;
          const capped = Math.min(desired, availableQty, MAX_QTY_PER_SKU);
          if (capped < desired) {
            const byStock = availableQty <= MAX_QTY_PER_SKU && capped === availableQty;
            warnings.push({
              sku,
              code: byStock ? 'QTY_CAPPED_TO_STOCK' : 'QTY_CAPPED_TO_MAX',
              message: byStock
                ? `Số lượng ${displayTitle} đã được điều chỉnh về ${capped} theo tồn kho hiện tại.`
                : `Số lượng ${displayTitle} đã được điều chỉnh về mức tối đa ${MAX_QTY_PER_SKU}/SKU.`,
            });
          }
          // Preserve existing.unitPriceAtAdded so Customer does not lose price-change notice
          await tx.cartItem.update({
            where: { id: existing.id },
            data: {
              quantity: Math.max(1, capped),
              isSelected: true,
            },
          });
          existing.quantity = Math.max(1, capped);
          mergedItemsCount += 1;
          continue;
        }

        if (lineCount >= MAX_LINES_PER_CART) {
          warnings.push({
            sku,
            code: 'CART_LINE_LIMIT_REACHED',
            message: `Không thể gộp ${displayTitle} vì giỏ hàng đã đạt tối đa 50 dòng.`,
          });
          continue;
        }

        if (availableQty <= 0) {
          const keptQty = Math.max(1, Math.min(anonLine.quantity, MAX_QTY_PER_SKU));
          warnings.push({
            sku,
            code: 'OUT_OF_STOCK',
            message: `${displayTitle} hiện đã hết hàng.`,
          });
          const created = await tx.cartItem.create({
            data: {
              id: uuidv7(),
              cartId: userCart.id,
              variantId: anonLine.variantId,
              quantity: keptQty,
              unitPriceAtAdded: anonLine.unitPriceAtAdded,
              isSelected: false,
            },
          });
          existingByVariant.set(anonLine.variantId, created);
          lineCount += 1;
          mergedItemsCount += 1;
          continue;
        }

        const qty = Math.min(anonLine.quantity, availableQty, MAX_QTY_PER_SKU);
        if (qty < anonLine.quantity) {
          const byStock = availableQty <= MAX_QTY_PER_SKU && qty === availableQty;
          warnings.push({
            sku,
            code: byStock ? 'QTY_CAPPED_TO_STOCK' : 'QTY_CAPPED_TO_MAX',
            message: byStock
              ? `Số lượng ${displayTitle} đã được điều chỉnh về ${Math.max(1, qty)} theo tồn kho hiện tại.`
              : `Số lượng ${displayTitle} đã được điều chỉnh về mức tối đa ${MAX_QTY_PER_SKU}/SKU.`,
          });
        }

        const created = await tx.cartItem.create({
          data: {
            id: uuidv7(),
            cartId: userCart.id,
            variantId: anonLine.variantId,
            quantity: Math.max(1, qty),
            unitPriceAtAdded: anonLine.unitPriceAtAdded,
            isSelected: true,
          },
        });
        existingByVariant.set(anonLine.variantId, created);
        lineCount += 1;
        mergedItemsCount += 1;
      }

      if (!userCart.appliedDiscountCode && anon.appliedDiscountCode) {
        await tx.cart.update({
          where: { id: userCart.id },
          data: { appliedDiscountCode: anon.appliedDiscountCode },
        });
      }
      if (!userCart.appliedFreeshipCode && anon.appliedFreeshipCode) {
        await tx.cart.update({
          where: { id: userCart.id },
          data: { appliedFreeshipCode: anon.appliedFreeshipCode },
        });
      }

      await tx.cart.update({
        where: { id: anon.id },
        data: { status: 'MERGED', expiresAt: now },
      });

      return {
        merged: true,
        mergedItemsCount,
        userCartId: userCart.id,
        warnings,
      };
    });

    if (!result.userCartId) {
      return {
        merged: false,
        merged_items_count: 0,
        cart: makeEmptyCart(null),
        warnings: result.warnings,
      };
    }

    const { cart: refreshed, couponInvalidMessages } = await this.revalidateCart(
      result.userCartId,
    );
    return {
      merged: result.merged,
      merged_items_count: result.mergedItemsCount,
      cart: await this.buildCartView(refreshed!, null, couponInvalidMessages),
      warnings: result.warnings,
    };
  }

  async applyCoupon(identity: CartIdentity, code: string): Promise<CartView> {
    const normalized = this.normalizeIdentity(identity);
    if (!normalized.userId) {
      throw new BusinessException(
        'AUTH_TOKEN_INVALID',
        'Vui lòng đăng nhập để áp dụng mã giảm giá.',
        HttpStatus.UNAUTHORIZED,
      );
    }
    const cart = await this.getOrCreateCart(normalized, {
      createIfMissing: true,
    });
    if (!cart) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Không thể tạo giỏ hàng.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const coupon = await this.coupons.getByCode(code);
    if (!coupon) {
      throw new BusinessException(
        'COUPON_NOT_FOUND',
        'Mã giảm giá không tồn tại.',
        HttpStatus.NOT_FOUND,
      );
    }

    const { cart: refreshed } = await this.revalidateCart(cart.id);
    const activeCart = refreshed ?? cart;
    const { lines, variantsMap } = await this.computeLineStates(activeCart);
    const pricingLines = this.buildPricingLines(lines, variantsMap);

    const isFreeShip = coupon.discountType === 'FREE_SHIPPING';
    const nextCodes = isFreeShip
      ? ([activeCart.appliedDiscountCode, coupon.code].filter(Boolean) as string[])
      : ([coupon.code, activeCart.appliedFreeshipCode].filter(Boolean) as string[]);

    await this.coupons.preview(
      {
        codes: nextCodes,
        items: pricingLines.map((l) => ({
          sku_id: l.skuId,
          quantity: l.quantity,
        })),
        shipping_fee: 0,
      },
      { userId: normalized.userId, precomputedLines: pricingLines },
    );

    await this.prisma.cart.update({
      where: { id: cart.id },
      data: {
        appliedDiscountCode: isFreeShip
          ? (activeCart.appliedDiscountCode ?? null)
          : coupon.code,
        appliedFreeshipCode: isFreeShip
          ? coupon.code
          : (activeCart.appliedFreeshipCode ?? null),
      },
    });

    const { cart: finalCart, couponInvalidMessages } = await this.revalidateCart(
      cart.id,
    );
    return this.buildCartView(finalCart!, null, couponInvalidMessages);
  }

  async removeCoupon(identity: CartIdentity, code?: string): Promise<CartView> {
    const normalized = this.normalizeIdentity(identity);
    if (!normalized.userId) {
      throw new BusinessException(
        'AUTH_TOKEN_INVALID',
        'Vui lòng đăng nhập để thao tác mã giảm giá.',
        HttpStatus.UNAUTHORIZED,
      );
    }
    const cart = await this.getOrCreateCart(normalized, {
      createIfMissing: false,
    });
    if (!cart) return makeEmptyCart(null);

    const normalizedCode = code ? code.trim().toUpperCase() : null;
    const data: Prisma.CartUpdateInput = {};
    if (!normalizedCode) {
      data.appliedDiscountCode = null;
      data.appliedFreeshipCode = null;
    } else {
      if (normalizedCode === (cart.appliedDiscountCode ?? '').toUpperCase()) {
        data.appliedDiscountCode = null;
      }
      if (normalizedCode === (cart.appliedFreeshipCode ?? '').toUpperCase()) {
        data.appliedFreeshipCode = null;
      }
    }

    await this.prisma.cart.update({ where: { id: cart.id }, data });
    const { cart: refreshed, couponInvalidMessages } = await this.revalidateCart(
      cart.id,
    );
    return this.buildCartView(refreshed!, null, couponInvalidMessages);
  }

  private async revalidateCart(cartId: string): Promise<{
    cart: CartRowWithItems | null;
    couponInvalidMessages: string[];
  }> {
    const cart = await this.loadCartById(cartId);
    if (!cart) return { cart: null, couponInvalidMessages: [] };

    const variantIds = cart.items.map((i) => i.variantId);
    const [variantsMap, availMap] = await Promise.all([
      this.products.findVariantsForCart(variantIds),
      this.inventory.getAvailabilityMap(variantIds),
    ]);

    for (const item of cart.items) {
      const avail = availMap.get(item.variantId)?.availableQty ?? 0;
      const meta = variantsMap.get(item.variantId);
      const unavailable = !meta || !meta.isPurchasable;
      const shouldDeselect = unavailable || avail <= 0;
      if (shouldDeselect && item.isSelected) {
        await this.prisma.cartItem.update({
          where: { id: item.id },
          data: { isSelected: false },
        });
        item.isSelected = false;
      }
    }

    let couponInvalidMessages: string[] = [];
    const codes = [cart.appliedDiscountCode, cart.appliedFreeshipCode].filter(
      Boolean,
    ) as string[];
    if (codes.length > 0) {
      const { lines } = await this.computeLineStates(
        cart,
        variantsMap,
        availMap,
      );
      const pricingLines = this.buildPricingLines(lines, variantsMap);
      const { valid_codes, invalid } = await this.coupons.validateForCart(
        codes,
        pricingLines,
        0,
        cart.userId,
      );
      const validSet = new Set(valid_codes.map((c) => c.toUpperCase()));
      const nextDiscount =
        cart.appliedDiscountCode &&
        validSet.has(cart.appliedDiscountCode.toUpperCase())
          ? cart.appliedDiscountCode
          : null;
      const nextFreeship =
        cart.appliedFreeshipCode &&
        validSet.has(cart.appliedFreeshipCode.toUpperCase())
          ? cart.appliedFreeshipCode
          : null;
      if (
        nextDiscount !== cart.appliedDiscountCode ||
        nextFreeship !== cart.appliedFreeshipCode
      ) {
        await this.prisma.cart.update({
          where: { id: cart.id },
          data: {
            appliedDiscountCode: nextDiscount,
            appliedFreeshipCode: nextFreeship,
          },
        });
        cart.appliedDiscountCode = nextDiscount;
        cart.appliedFreeshipCode = nextFreeship;
      }
      couponInvalidMessages = invalid.map((m) => `Mã ${m.code}: ${m.message}`);
    }

    const reloaded = await this.loadCartById(cartId);
    return { cart: reloaded, couponInvalidMessages };
  }

  private async computeLineStates(
    cart: CartRowWithItems,
    preloadedVariants?: Map<string, CatalogVariantForCart>,
    preloadedAvail?: Awaited<ReturnType<InventoryService['getAvailabilityMap']>>,
  ): Promise<{
    lines: CartLineView[];
    variantsMap: Map<string, CatalogVariantForCart>;
  }> {
    const variantIds = cart.items.map((i) => i.variantId);
    const [variantsMap, availMap] = await Promise.all([
      preloadedVariants
        ? Promise.resolve(preloadedVariants)
        : this.products.findVariantsForCart(variantIds),
      preloadedAvail
        ? Promise.resolve(preloadedAvail)
        : this.inventory.getAvailabilityMap(variantIds),
    ]);

    const lines = cart.items.map((item) => {
      const meta = variantsMap.get(item.variantId);
      const avail = availMap.get(item.variantId)?.availableQty ?? 0;
      const oldPrice = asInt(item.unitPriceAtAdded);
      const currentPrice = meta ? meta.currentPrice : oldPrice;
      const lineTotal = currentPrice * item.quantity;
      const unavailable = !meta || !meta.isPurchasable;

      let lineStatus: CartLineStatus = 'AVAILABLE';
      if (unavailable) lineStatus = 'UNAVAILABLE';
      else if (avail <= 0) lineStatus = 'OUT_OF_STOCK';
      else if (item.quantity > avail) lineStatus = 'INSUFFICIENT_STOCK';

      const priceChanged = Boolean(meta) && oldPrice !== currentPrice;

      return {
        id: item.id,
        product_id: meta?.productId ?? '',
        product_name: meta?.productName ?? 'Sản phẩm ngừng kinh doanh',
        product_slug: meta?.productSlug ?? '',
        sku_id: item.variantId,
        sku: meta?.sku ?? item.variantId,
        variant_label: meta?.variantLabel ?? 'Mặc định',
        thumbnail_url: meta?.thumbnailUrl ?? null,
        quantity: item.quantity,
        available_qty: avail,
        unit_price_at_added: oldPrice,
        current_price: currentPrice,
        compare_at_price: meta?.compareAtPrice ?? null,
        line_total: lineTotal,
        is_selected: item.isSelected,
        line_status: lineStatus,
        price_changed: priceChanged,
        price_change_note: priceChanged
          ? `Giá đã thay đổi từ ${oldPrice.toLocaleString('vi-VN')}₫ thành ${currentPrice.toLocaleString('vi-VN')}₫.`
          : null,
      };
    });

    return { lines, variantsMap };
  }

  private buildPricingLines(
    lines: CartLineView[],
    variantsMap: Map<string, CatalogVariantForCart>,
  ): CouponLineForPricing[] {
    // UC-CART-02 step 3: ONLY lines that are BOTH is_selected === true AND line_status === 'AVAILABLE'
    return lines
      .filter((l) => l.is_selected && l.line_status === 'AVAILABLE')
      .map((line) => {
        const meta = variantsMap.get(line.sku_id);
        return {
          skuId: line.sku_id,
          productId: meta?.productId ?? line.product_id,
          categoryIds: meta?.categoryIds ?? [],
          quantity: line.quantity,
          unitPrice: line.current_price,
        };
      });
  }

  private async buildCartView(
    cart: CartRowWithItems,
    anonId: string | null | undefined,
    priorCouponMessages: string[] = [],
  ): Promise<CartView> {
    const { lines, variantsMap } = await this.computeLineStates(cart);
    const selectedLines = lines.filter((l) => l.is_selected);
    const validSelectedLines = selectedLines.filter(
      (l) => l.line_status === 'AVAILABLE',
    );
    const pricingLines = this.buildPricingLines(lines, variantsMap);

    const couponCodes = [
      cart.appliedDiscountCode,
      cart.appliedFreeshipCode,
    ].filter(Boolean) as string[];
    const couponValidation =
      couponCodes.length > 0
        ? await this.coupons.validateForCart(
            couponCodes,
            pricingLines,
            0,
            cart.userId,
          )
        : {
            applied: [],
            invalid: [] as Array<{
              code: string;
              error_code: string;
              message: string;
            }>,
            preview: null,
            valid_codes: [] as string[],
          };

    if (couponCodes.length > 0) {
      const validSet = new Set(
        (couponValidation.valid_codes ?? []).map((c) => c.toUpperCase()),
      );
      const nextDiscount =
        cart.appliedDiscountCode &&
        validSet.has(cart.appliedDiscountCode.toUpperCase())
          ? cart.appliedDiscountCode
          : null;
      const nextFreeship =
        cart.appliedFreeshipCode &&
        validSet.has(cart.appliedFreeshipCode.toUpperCase())
          ? cart.appliedFreeshipCode
          : null;
      if (
        nextDiscount !== cart.appliedDiscountCode ||
        nextFreeship !== cart.appliedFreeshipCode
      ) {
        await this.prisma.cart.update({
          where: { id: cart.id },
          data: {
            appliedDiscountCode: nextDiscount,
            appliedFreeshipCode: nextFreeship,
          },
        });
      }
    }

    const subtotal = validSelectedLines.reduce(
      (sum, l) => sum + l.current_price * l.quantity,
      0,
    );
    const productDiscount = (couponValidation.applied ?? [])
      .filter((c) => c.type === 'PERCENTAGE' || c.type === 'FIXED_AMOUNT')
      .reduce((s, c) => s + c.discount_amount, 0);
    const shippingDiscount = (couponValidation.applied ?? [])
      .filter((c) => c.type === 'FREE_SHIPPING')
      .reduce((s, c) => s + c.discount_amount, 0);

    const invalidMessages = (couponValidation.invalid ?? []).map(
      (i) => `Mã ${i.code}: ${i.message}`,
    );
    const mergedCouponMessages = Array.from(
      new Set([...priorCouponMessages, ...invalidMessages]),
    );

    return {
      cart_id: cart.id,
      anonymous_session_id: cart.anonymousSessionId ?? anonId ?? null,
      items: lines,
      applied_coupons: (couponValidation.applied ?? []).map((c) => ({
        code: c.code,
        type: c.type,
        discount_value: c.discount_value,
        max_discount_amount: c.max_discount_amount ?? null,
        discount_amount: c.discount_amount,
        min_order_amount: c.min_order_amount,
        is_valid: true,
      })),
      coupon_messages: mergedCouponMessages,
      summary: {
        selected_items_count: validSelectedLines.length,
        selected_total_qty: validSelectedLines.reduce(
          (s, l) => s + l.quantity,
          0,
        ),
        subtotal,
        product_discount: productDiscount,
        shipping_discount: shippingDiscount,
        estimated_total: Math.max(
          0,
          subtotal - productDiscount - shippingDiscount,
        ),
        has_blocking_issues: selectedLines.some(
          (l) => l.line_status !== 'AVAILABLE',
        ),
        has_price_changes: validSelectedLines.some((l) => l.price_changed),
      },
    };
  }

  /**
   * Public cross-module read for OrdersModule (Table Ownership):
   * returns the user's currently selected cart items & applied coupon codes inside the checkout TX.
   */
  async getSelectedItemsForOrder(
    userId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<{
    cartId: string | null;
    items: Array<{ sku_id: string; quantity: number }>;
    appliedCouponCodes: string[];
  }> {
    const client = tx ?? this.prisma;
    const cart = await client.cart.findFirst({
      where: { userId, status: 'ACTIVE' },
      include: {
        items: {
          where: { isSelected: true },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        },
      },
    });
    if (!cart) {
      return { cartId: null, items: [], appliedCouponCodes: [] };
    }
    return {
      cartId: cart.id,
      items: cart.items.map((i) => ({
        sku_id: i.variantId,
        quantity: i.quantity,
      })),
      appliedCouponCodes: [
        cart.appliedDiscountCode,
        cart.appliedFreeshipCode,
      ].filter((c): c is string => Boolean(c)),
    };
  }

  /**
   * Public cross-module cleanup for OrdersModule (Table Ownership):
   * removes ordered SKUs from the user's active cart inside the checkout TX.
   */
  async removeOrderedVariantsFromCart(
    userId: string,
    variantIds: string[],
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    if (variantIds.length === 0) return;
    const cart = await tx.cart.findFirst({
      where: { userId, status: 'ACTIVE' },
      select: { id: true },
    });
    if (!cart) return;

    await tx.cartItem.deleteMany({
      where: { cartId: cart.id, variantId: { in: variantIds } },
    });

    const remainingSelected = await tx.cartItem.count({
      where: { cartId: cart.id, isSelected: true },
    });
    if (remainingSelected === 0) {
      await tx.cart.update({
        where: { id: cart.id },
        data: { appliedDiscountCode: null, appliedFreeshipCode: null },
      });
    }
  }
}
