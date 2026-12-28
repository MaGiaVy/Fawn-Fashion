import { forwardRef, HttpStatus, Inject, Injectable } from '@nestjs/common';
import type {
  Coupon,
  CouponDiscountType as PrismaCouponDiscountType,
  CouponScope,
  CouponScopeType as PrismaCouponScopeType,
  CouponStatus as PrismaCouponStatus,
  Prisma,
} from '@prisma/client';
import { ProductsService } from '../catalog/products.service';
import {
  buildPaginationMeta,
  BusinessException,
  type PaginationMeta,
} from '../common/api-response';
import { uuidv7 } from '../common/uuidv7';
import { PrismaService } from '../prisma/prisma.service';
import type {
  AppliedCouponResult,
  CouponBeginUsageInput,
  CouponDiscountType,
  CouponLineForPricing,
  CouponPreviewInput,
  CouponPreviewItemInput,
  CouponPreviewResult,
  CouponReleaseResult,
  CouponScopeInput,
  CouponScopeType,
  CouponStatus,
  CreateCouponInput,
  PublicAvailableCouponView,
  UpdateCouponInput,
} from './coupon.types';

interface CouponRecord {
  id: string;
  code: string;
  name: string;
  description: string | null;
  discountType: CouponDiscountType;
  discountValue: bigint;
  maxDiscountAmount: bigint | null;
  minOrderAmount: bigint;
  scopeType: CouponScopeType;
  maxUses: number | null;
  usedCount: number;
  maxUsesPerCustomer: number;
  isPublic: boolean;
  status: CouponStatus;
  startsAt: Date;
  endsAt: Date;
  deletedAt: Date | null;
  scopes: Array<{ targetType: string; targetId: string }>;
}

interface RawLockedCouponRow {
  id: string;
  code: string;
  name: string;
  description: string | null;
  discount_type: CouponDiscountType;
  discount_value: bigint | number | string;
  max_discount_amount: bigint | number | string | null;
  min_order_amount: bigint | number | string;
  scope_type: CouponScopeType;
  max_uses: number | null;
  used_count: number;
  max_uses_per_customer: number;
  is_public: boolean;
  status: CouponStatus;
  starts_at: Date | string;
  ends_at: Date | string;
  deleted_at: Date | string | null;
}

const COUPON_CODE_REGEX = /^[A-Z0-9_-]{4,32}$/;
const MAX_PERCENTAGE_VALUE = 90;
const MIN_MONEY_VND = 1_000;
const MAX_MONEY_VND = 100_000_000;

function toMoneyInt(value: number): number {
  if (!Number.isInteger(value) || value < 0) {
    throw new BusinessException(
      'VALIDATION_ERROR',
      'Giá trị tiền không hợp lệ.',
      HttpStatus.BAD_REQUEST,
    );
  }
  return value;
}

function isDiscountCode(type: CouponDiscountType): boolean {
  return type === 'PERCENTAGE' || type === 'FIXED_AMOUNT';
}

function isFreeshipCode(type: CouponDiscountType): boolean {
  return type === 'FREE_SHIPPING';
}

function extractErrorCode(err: unknown, fallback: string): string {
  if (err instanceof BusinessException) return err.errorCode;
  return fallback;
}

function extractErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof BusinessException) {
    const resp = err.getResponse() as { error?: { message?: string } };
    if (resp?.error?.message) return resp.error.message;
  }
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

@Injectable()
export class CouponService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(forwardRef(() => ProductsService))
    private readonly products: ProductsService,
  ) {}

  normalizeCode(code: string): string {
    const normalized = code.trim().toUpperCase();
    if (!COUPON_CODE_REGEX.test(normalized)) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Mã Coupon từ 4–32 ký tự, chỉ chứa chữ, số, dấu gạch ngang hoặc gạch dưới.',
        HttpStatus.BAD_REQUEST,
      );
    }
    return normalized;
  }

  private mapPrismaCoupon(row: Coupon & { scopes?: CouponScope[] }): CouponRecord {
    return {
      id: row.id,
      code: row.code,
      name: row.name,
      description: row.description ?? null,
      discountType: row.discountType as CouponDiscountType,
      discountValue: BigInt(row.discountValue),
      maxDiscountAmount:
        row.maxDiscountAmount == null ? null : BigInt(row.maxDiscountAmount),
      minOrderAmount: BigInt(row.minOrderAmount ?? 0),
      scopeType: row.scopeType as CouponScopeType,
      maxUses: row.maxUses ?? null,
      usedCount: row.usedCount ?? 0,
      maxUsesPerCustomer: row.maxUsesPerCustomer ?? 1,
      isPublic: Boolean(row.isPublic),
      status: row.status as CouponStatus,
      startsAt: new Date(row.startsAt),
      endsAt: new Date(row.endsAt),
      deletedAt: row.deletedAt ? new Date(row.deletedAt) : null,
      scopes: (row.scopes ?? []).map((s) => ({
        targetType: s.targetType,
        targetId: s.targetId,
      })),
    };
  }

  private mapRawCoupon(row: RawLockedCouponRow, scopes: CouponScope[]): CouponRecord {
    return {
      id: row.id,
      code: row.code,
      name: row.name,
      description: row.description ?? null,
      discountType: row.discount_type,
      discountValue: BigInt(row.discount_value),
      maxDiscountAmount:
        row.max_discount_amount == null ? null : BigInt(row.max_discount_amount),
      minOrderAmount: BigInt(row.min_order_amount ?? 0),
      scopeType: row.scope_type,
      maxUses: row.max_uses ?? null,
      usedCount: Number(row.used_count ?? 0),
      maxUsesPerCustomer: Number(row.max_uses_per_customer ?? 1),
      isPublic: Boolean(row.is_public),
      status: row.status,
      startsAt: new Date(row.starts_at),
      endsAt: new Date(row.ends_at),
      deletedAt: row.deleted_at ? new Date(row.deleted_at) : null,
      scopes: scopes.map((s) => ({
        targetType: s.targetType,
        targetId: s.targetId,
      })),
    };
  }

  async getByCode(
    code: string,
    options?: { tx?: Prisma.TransactionClient; forUpdate?: boolean },
  ): Promise<CouponRecord | null> {
    const normalized = this.normalizeCode(code);
    const tx = options?.tx;
    if (tx && options?.forUpdate) {
      const rows = await tx.$queryRaw<RawLockedCouponRow[]>`
        SELECT *
        FROM coupons
        WHERE code = ${normalized} AND deleted_at IS NULL
        FOR UPDATE
      `;
      if (!rows[0]) return null;
      const scopes = await tx.couponScope.findMany({
        where: { couponId: rows[0].id },
      });
      return this.mapRawCoupon(rows[0], scopes);
    }

    const client = tx ?? this.prisma;
    const row = await client.coupon.findFirst({
      where: { code: normalized, deletedAt: null },
      include: { scopes: true },
    });
    return row ? this.mapPrismaCoupon(row) : null;
  }

  private async getUserUsageCount(
    couponId: string,
    userId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<number> {
    const client = tx ?? this.prisma;
    return client.couponUsage.count({
      where: { couponId, userId, status: 'APPLIED' },
    });
  }

  private getEligibleLines(
    coupon: CouponRecord,
    lines: CouponLineForPricing[],
  ): CouponLineForPricing[] {
    if (coupon.scopeType === 'ALL_SHOP') {
      return lines;
    }

    const scopeProductIds = new Set(
      coupon.scopes
        .filter((s) => s.targetType === 'PRODUCT')
        .map((s) => s.targetId),
    );
    const scopeCategoryIds = new Set(
      coupon.scopes
        .filter((s) => s.targetType === 'CATEGORY')
        .map((s) => s.targetId),
    );

    return lines.filter((line) => {
      const productMatch = scopeProductIds.has(line.productId);
      const categoryMatch = line.categoryIds.some((cid) =>
        scopeCategoryIds.has(cid),
      );
      return productMatch || categoryMatch;
    });
  }

  private computeEligibleSubtotal(
    coupon: CouponRecord,
    lines: CouponLineForPricing[],
  ): number {
    return this.getEligibleLines(coupon, lines).reduce(
      (sum, l) => sum + l.unitPrice * l.quantity,
      0,
    );
  }

  private calculateDiscountAmount(
    coupon: CouponRecord,
    eligibleSubtotal: number,
    shippingFee: number,
  ): number {
    if (coupon.discountType === 'PERCENTAGE') {
      const raw = Math.floor(
        (eligibleSubtotal * Number(coupon.discountValue)) / 100,
      );
      const cap =
        coupon.maxDiscountAmount == null
          ? raw
          : Number(coupon.maxDiscountAmount);
      return Math.max(0, Math.min(raw, cap, eligibleSubtotal));
    }
    if (coupon.discountType === 'FIXED_AMOUNT') {
      return Math.max(
        0,
        Math.min(Number(coupon.discountValue), eligibleSubtotal),
      );
    }
    const cap =
      coupon.maxDiscountAmount == null
        ? shippingFee
        : Number(coupon.maxDiscountAmount);
    return Math.max(0, Math.min(shippingFee, cap));
  }

  private assertCouponCommonValid(coupon: CouponRecord, now: Date): void {
    if (coupon.deletedAt) {
      throw new BusinessException(
        'COUPON_NOT_FOUND',
        'Mã giảm giá không tồn tại.',
        HttpStatus.NOT_FOUND,
      );
    }
    if (
      coupon.status === 'DEPLETED' ||
      (coupon.maxUses !== null && coupon.usedCount >= coupon.maxUses)
    ) {
      throw new BusinessException(
        'COUPON_EXHAUSTED',
        'Mã giảm giá đã hết lượt sử dụng.',
        HttpStatus.CONFLICT,
      );
    }
    if (
      coupon.status === 'EXPIRED' ||
      now < coupon.startsAt ||
      now > coupon.endsAt
    ) {
      throw new BusinessException(
        'COUPON_EXPIRED_OR_INACTIVE',
        'Mã giảm giá chưa đến thời gian hiệu lực hoặc đã hết hạn.',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (coupon.status !== 'ACTIVE') {
      throw new BusinessException(
        'COUPON_EXPIRED_OR_INACTIVE',
        'Mã giảm giá chưa đến thời gian hiệu lực, đã hết hạn hoặc đang tạm ngưng.',
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  private async resolvePricingLinesFromItems(
    items: CouponPreviewItemInput[],
    tx?: Prisma.TransactionClient,
    options?: { strictPurchasable?: boolean },
  ): Promise<{ pricingLines: CouponLineForPricing[]; subtotal: number }> {
    const validItems = (items ?? []).filter((i) => i.quantity > 0);
    const skuIds = Array.from(new Set(validItems.map((l) => l.sku_id)));
    const variantsMap = await this.products.findVariantsForCart(skuIds, tx);

    const pricingLines: CouponLineForPricing[] = [];
    let subtotal = 0;

    for (const item of validItems) {
      const meta = variantsMap.get(item.sku_id);
      if (!meta || !meta.isPurchasable) {
        if (options?.strictPurchasable) {
          throw new BusinessException(
            'CART_SKU_UNAVAILABLE',
            'Phiên bản sản phẩm không tồn tại hoặc đã ngừng kinh doanh.',
            HttpStatus.BAD_REQUEST,
          );
        }
        continue;
      }
      pricingLines.push({
        skuId: meta.variantId,
        productId: meta.productId,
        categoryIds: meta.categoryIds,
        quantity: item.quantity,
        unitPrice: meta.currentPrice,
      });
      subtotal += meta.currentPrice * item.quantity;
    }

    return { pricingLines, subtotal };
  }

  async preview(
    input: CouponPreviewInput,
    options?: {
      userId?: string | null;
      tx?: Prisma.TransactionClient;
      precomputedLines?: CouponLineForPricing[];
    },
  ): Promise<CouponPreviewResult> {
    const now = new Date();
    const codes = Array.from(
      new Set((input.codes ?? []).map((c) => this.normalizeCode(c))),
    );
    if (codes.length > 2) {
      throw new BusinessException(
        'COUPON_STACKING_NOT_ALLOWED',
        'Chỉ được áp dụng tối đa 2 mã: 1 mã giảm giá hàng và 1 mã freeship.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const shippingFee = toMoneyInt(input.shipping_fee ?? 0);
    const { pricingLines, subtotal } = options?.precomputedLines
      ? {
          pricingLines: options.precomputedLines,
          subtotal: options.precomputedLines.reduce(
            (sum, l) => sum + l.unitPrice * l.quantity,
            0,
          ),
        }
      : await this.resolvePricingLinesFromItems(input.items ?? [], options?.tx);

    const applied: AppliedCouponResult[] = [];
    const eligibleSubtotalByCode: Record<string, number> = {};
    let discountCouponSeen = false;
    let freeshipCouponSeen = false;

    for (const code of codes) {
      const coupon = await this.getByCode(code, { tx: options?.tx });
      if (!coupon) {
        throw new BusinessException(
          'COUPON_NOT_FOUND',
          `Mã giảm giá ${code} không tồn tại.`,
          HttpStatus.NOT_FOUND,
        );
      }
      this.assertCouponCommonValid(coupon, now);

      if (options?.userId) {
        const used = await this.getUserUsageCount(
          coupon.id,
          options.userId,
          options?.tx,
        );
        if (used >= coupon.maxUsesPerCustomer) {
          throw new BusinessException(
            'COUPON_EXHAUSTED',
            `Bạn đã dùng hết số lượt cho mã ${coupon.code}.`,
            HttpStatus.CONFLICT,
          );
        }
      }

      if (isDiscountCode(coupon.discountType)) {
        if (discountCouponSeen) {
          throw new BusinessException(
            'COUPON_STACKING_NOT_ALLOWED',
            'Chỉ được áp dụng tối đa 1 mã giảm giá cho sản phẩm trong cùng đơn.',
            HttpStatus.BAD_REQUEST,
          );
        }
        discountCouponSeen = true;
      }
      if (isFreeshipCode(coupon.discountType)) {
        if (freeshipCouponSeen) {
          throw new BusinessException(
            'COUPON_STACKING_NOT_ALLOWED',
            'Chỉ được áp dụng tối đa 1 mã freeship trong cùng đơn.',
            HttpStatus.BAD_REQUEST,
          );
        }
        freeshipCouponSeen = true;
      }

      const eligibleLines = this.getEligibleLines(coupon, pricingLines);
    const eligibleSubtotal = eligibleLines.reduce(
      (sum, l) => sum + l.unitPrice * l.quantity,
      0,
    );
      eligibleSubtotalByCode[coupon.code] = eligibleSubtotal;

      if (eligibleSubtotal <= 0) {
        throw new BusinessException(
          'COUPON_SCOPE_NOT_APPLICABLE',
          coupon.scopeType === 'ALL_SHOP'
            ? 'Giỏ hàng chưa có sản phẩm hợp lệ được chọn để áp dụng mã giảm giá.'
            : `Mã ${coupon.code} không áp dụng cho sản phẩm đã chọn.`,
          HttpStatus.BAD_REQUEST,
        );
      }

      const minBase =
        coupon.discountType === 'FREE_SHIPPING' && coupon.scopeType === 'ALL_SHOP'
          ? subtotal
          : eligibleSubtotal;
      if (minBase < Number(coupon.minOrderAmount)) {
        const missing = Number(coupon.minOrderAmount) - minBase;
        throw new BusinessException(
          'COUPON_MIN_ORDER_NOT_MET',
          `Đơn hàng chưa đạt giá trị tối thiểu ${Number(coupon.minOrderAmount).toLocaleString('vi-VN')}₫ cho mã ${coupon.code} (cần thêm ${missing.toLocaleString('vi-VN')}₫).`,
          HttpStatus.BAD_REQUEST,
        );
      }

      const discountAmount = this.calculateDiscountAmount(
        coupon,
        eligibleSubtotal,
        shippingFee,
      );

      applied.push({
        coupon_id: coupon.id,
        code: coupon.code,
        type: coupon.discountType,
        discount_value: Number(coupon.discountValue),
        max_discount_amount:
          coupon.maxDiscountAmount != null
            ? Number(coupon.maxDiscountAmount)
            : null,
        discount_amount: discountAmount,
        min_order_amount: Number(coupon.minOrderAmount),
        scope_type: coupon.scopeType,
        eligible_subtotal: eligibleSubtotal,
        eligible_sku_ids: this.getEligibleLines(coupon, pricingLines).map(
          (l) => l.skuId,
        ),
      });
    }

    const totalProductDiscount = applied
      .filter((c) => c.type === 'PERCENTAGE' || c.type === 'FIXED_AMOUNT')
      .reduce((s, c) => s + c.discount_amount, 0);
    const totalShippingDiscount = applied
      .filter((c) => c.type === 'FREE_SHIPPING')
      .reduce((s, c) => s + c.discount_amount, 0);

    return {
      subtotal,
      eligible_subtotal_by_code: eligibleSubtotalByCode,
      applied_coupons: applied,
      total_product_discount: totalProductDiscount,
      total_shipping_discount: totalShippingDiscount,
      estimated_grand_total: Math.max(
        0,
        subtotal -
          totalProductDiscount +
          Math.max(0, shippingFee - totalShippingDiscount),
      ),
    };
  }

  async validateForCart(
    codes: string[],
    lines: CouponLineForPricing[],
    shippingFee: number,
    userId?: string | null,
  ): Promise<{
    applied: AppliedCouponResult[];
    invalid: Array<{ code: string; error_code: string; message: string }>;
    preview: CouponPreviewResult;
    valid_codes: string[];
  }> {
    const invalid: Array<{ code: string; error_code: string; message: string }> = [];
    const normalized: string[] = [];

    for (const raw of codes ?? []) {
      try {
        const norm = this.normalizeCode(raw);
        if (!normalized.includes(norm)) normalized.push(norm);
      } catch (err) {
        invalid.push({
          code: raw.trim().toUpperCase(),
          error_code: extractErrorCode(err, 'VALIDATION_ERROR'),
          message: extractErrorMessage(err, 'Mã giảm giá không hợp lệ.'),
        });
      }
    }

    const subtotal = lines.reduce((s, l) => s + l.unitPrice * l.quantity, 0);
    const emptyPreview: CouponPreviewResult = {
      subtotal,
      eligible_subtotal_by_code: {},
      applied_coupons: [],
      total_product_discount: 0,
      total_shipping_discount: 0,
      estimated_grand_total: Math.max(0, subtotal + shippingFee),
    };

    if (normalized.length === 0) {
      return { applied: [], invalid, preview: emptyPreview, valid_codes: [] };
    }

    const validCodes: string[] = [];
    for (const code of normalized) {
      try {
        await this.preview(
          { codes: [code], items: [], shipping_fee: shippingFee },
          { userId, precomputedLines: lines },
        );
        validCodes.push(code);
      } catch (err) {
        invalid.push({
          code,
          error_code: extractErrorCode(err, 'COUPON_INVALID'),
          message: extractErrorMessage(err, 'Mã giảm giá không còn hợp lệ.'),
        });
      }
    }

    let previewResult: CouponPreviewResult = emptyPreview;
    let finalCodes = validCodes;
    if (validCodes.length > 0) {
      try {
        previewResult = await this.preview(
          { codes: validCodes, items: [], shipping_fee: shippingFee },
          { userId, precomputedLines: lines },
        );
      } catch (err) {
        const dropped = validCodes[validCodes.length - 1];
        invalid.push({
          code: dropped,
          error_code: extractErrorCode(err, 'COUPON_STACKING_NOT_ALLOWED'),
          message: extractErrorMessage(
            err,
            'Không thể áp dụng tổ hợp mã giảm giá.',
          ),
        });
        finalCodes = validCodes.slice(0, -1);
        previewResult = finalCodes.length
          ? await this.preview(
              { codes: finalCodes, items: [], shipping_fee: shippingFee },
              { userId, precomputedLines: lines },
            )
          : emptyPreview;
      }
    }

    return {
      applied: previewResult.applied_coupons,
      invalid,
      preview: previewResult,
      valid_codes: finalCodes,
    };
  }

  async listAvailable(
    userId?: string | null,
    subtotal = 0,
  ): Promise<PublicAvailableCouponView[]> {
    const now = new Date();
    const safeSubtotal = Number.isFinite(subtotal) && subtotal > 0 ? Math.floor(subtotal) : 0;
    const rows = await this.prisma.coupon.findMany({
      where: {
        deletedAt: null,
        isPublic: true,
        status: 'ACTIVE',
        startsAt: { lte: now },
        endsAt: { gte: now },
      },
      orderBy: [{ endsAt: 'asc' }, { minOrderAmount: 'asc' }, { id: 'desc' }],
      take: 50,
    });

    const result: PublicAvailableCouponView[] = [];
    for (const row of rows) {
      if (row.maxUses !== null && row.usedCount >= row.maxUses) continue;
      if (userId) {
        const used = await this.prisma.couponUsage.count({
          where: { couponId: row.id, userId, status: 'APPLIED' },
        });
        if (used >= row.maxUsesPerCustomer) continue;
      }
      const minOrder = Number(row.minOrderAmount ?? 0);
      const remaining = Math.max(0, minOrder - safeSubtotal);
      result.push({
        id: row.id,
        code: row.code,
        name: row.name,
        description: row.description ?? null,
        discount_type: row.discountType as CouponDiscountType,
        discount_value: Number(row.discountValue),
        max_discount_amount:
          row.maxDiscountAmount == null ? null : Number(row.maxDiscountAmount),
        min_order_amount: minOrder,
        scope_type: row.scopeType as CouponScopeType,
        max_uses_per_customer: row.maxUsesPerCustomer ?? 1,
        is_eligible: safeSubtotal >= minOrder && (safeSubtotal > 0 || minOrder === 0),
        remaining_to_min_order: remaining,
        starts_at: row.startsAt,
        ends_at: row.endsAt,
      });
    }
    return result;
  }

  private serializeAdminCoupon(row: Coupon & { scopes?: CouponScope[] }) {
    return {
      id: row.id,
      code: row.code,
      name: row.name,
      description: row.description ?? null,
      discount_type: row.discountType,
      discount_value: Number(row.discountValue),
      max_discount_amount:
        row.maxDiscountAmount == null ? null : Number(row.maxDiscountAmount),
      min_order_amount: Number(row.minOrderAmount ?? 0),
      scope_type: row.scopeType,
      max_uses: row.maxUses ?? null,
      used_count: row.usedCount ?? 0,
      max_uses_per_customer: row.maxUsesPerCustomer ?? 1,
      is_public: Boolean(row.isPublic),
      status: row.status,
      starts_at: row.startsAt,
      ends_at: row.endsAt,
      created_at: row.createdAt,
      updated_at: row.updatedAt,
      ...(row.scopes
        ? {
            scopes: row.scopes.map((s) => ({
              id: s.id,
              target_type: s.targetType,
              target_id: s.targetId,
            })),
          }
        : {}),
    };
  }

  async adminList(query: {
    page?: number;
    limit?: number;
    status?: string;
    type?: string;
    q?: string;
  }): Promise<{ items: ReturnType<CouponService['serializeAdminCoupon']>[]; meta: PaginationMeta }> {
    const page = Math.max(1, Number.isFinite(query.page) ? Math.floor(query.page!) : 1);
    const limit = Math.min(
      100,
      Math.max(1, Number.isFinite(query.limit) ? Math.floor(query.limit!) : 20),
    );
    const where: Prisma.CouponWhereInput = { deletedAt: null };
    if (query.status) where.status = query.status as PrismaCouponStatus;
    if (query.type) where.discountType = query.type as PrismaCouponDiscountType;
    if (query.q && query.q.trim()) {
      const term = query.q.trim();
      where.OR = [
        { code: { contains: term.toUpperCase(), mode: 'insensitive' } },
        { name: { contains: term, mode: 'insensitive' } },
      ];
    }

    const [total, rows] = await Promise.all([
      this.prisma.coupon.count({ where }),
      this.prisma.coupon.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
        include: { scopes: true },
      }),
    ]);

    return {
      items: rows.map((r) => this.serializeAdminCoupon(r)),
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  async adminGet(id: string) {
    const row = await this.prisma.coupon.findFirst({
      where: { id, deletedAt: null },
      include: { scopes: true },
    });
    if (!row) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy mã giảm giá.',
        HttpStatus.NOT_FOUND,
      );
    }
    return this.serializeAdminCoupon(row);
  }

  private validateCouponPayload(
    input: CreateCouponInput | UpdateCouponInput,
    existing?: Coupon & { scopes: CouponScope[] },
  ) {
    const code =
      input.code !== undefined
        ? this.normalizeCode(String(input.code))
        : existing?.code;
    if (!code) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Mã coupon là bắt buộc.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const name =
      input.name !== undefined
        ? String(input.name).trim()
        : (existing?.name ?? '');
    if (name.length < 3 || name.length > 150) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Tên chương trình khuyến mãi từ 3 đến 150 ký tự.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const discountType = (input.discount_type ??
      existing?.discountType) as CouponDiscountType;
    if (!['PERCENTAGE', 'FIXED_AMOUNT', 'FREE_SHIPPING'].includes(discountType)) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Loại Coupon không hợp lệ.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const discountValue =
      input.discount_value !== undefined
        ? Number(input.discount_value)
        : Number(existing?.discountValue ?? 0);
    const maxDiscountAmount =
      input.max_discount_amount !== undefined
        ? input.max_discount_amount === null
          ? null
          : Number(input.max_discount_amount)
        : existing?.maxDiscountAmount == null
          ? null
          : Number(existing.maxDiscountAmount);
    const minOrderAmount =
      input.min_order_amount !== undefined
        ? Number(input.min_order_amount)
        : Number(existing?.minOrderAmount ?? 0);
    const scopeType = (input.scope_type ??
      existing?.scopeType ??
      'ALL_SHOP') as CouponScopeType;
    const maxUses =
      input.max_uses !== undefined
        ? input.max_uses === null
          ? null
          : Number(input.max_uses)
        : (existing?.maxUses ?? null);
    const maxUsesPerCustomer =
      input.max_uses_per_customer !== undefined
        ? Number(input.max_uses_per_customer)
        : (existing?.maxUsesPerCustomer ?? 1);
    const startsAt = input.starts_at
      ? new Date(input.starts_at)
      : existing?.startsAt
        ? new Date(existing.startsAt)
        : null;
    const endsAt = input.ends_at
      ? new Date(input.ends_at)
      : existing?.endsAt
        ? new Date(existing.endsAt)
        : null;

    if (!Number.isInteger(discountValue) || discountValue < 0) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Giá trị giảm không hợp lệ.',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (discountType === 'PERCENTAGE') {
      if (discountValue < 1 || discountValue > MAX_PERCENTAGE_VALUE) {
        throw new BusinessException(
          'VALIDATION_ERROR',
          'Coupon phần trăm phải nằm trong khoảng 1–90%.',
          HttpStatus.BAD_REQUEST,
        );
      }
      if (
        maxDiscountAmount === null ||
        !Number.isInteger(maxDiscountAmount) ||
        maxDiscountAmount < MIN_MONEY_VND
      ) {
        throw new BusinessException(
          'VALIDATION_ERROR',
          'Coupon phần trăm bắt buộc có mức giảm tối đa từ 1.000đ trở lên.',
          HttpStatus.BAD_REQUEST,
        );
      }
    }

    if (
      discountType === 'FIXED_AMOUNT' &&
      (discountValue < MIN_MONEY_VND || discountValue > MAX_MONEY_VND)
    ) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Coupon giảm tiền cố định phải từ 1.000đ đến 100.000.000đ.',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (
      maxDiscountAmount !== null &&
      (!Number.isInteger(maxDiscountAmount) || maxDiscountAmount < MIN_MONEY_VND)
    ) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Mức giảm tối đa phải lớn hơn hoặc bằng 1.000đ.',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (!Number.isInteger(minOrderAmount) || minOrderAmount < 0) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Giá trị đơn hàng tối thiểu không được âm.',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (
      !['ALL_SHOP', 'SPECIFIC_CATEGORIES', 'SPECIFIC_PRODUCTS'].includes(
        scopeType,
      )
    ) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Phạm vi áp dụng Coupon không hợp lệ.',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (maxUses !== null && (!Number.isInteger(maxUses) || maxUses < 1)) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Tổng lượt sử dụng phải lớn hơn hoặc bằng 1.',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (
      !Number.isInteger(maxUsesPerCustomer) ||
      maxUsesPerCustomer < 1 ||
      (maxUses !== null && maxUsesPerCustomer > maxUses)
    ) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Giới hạn lượt dùng mỗi khách hàng phải tối thiểu là 1 và không vượt tổng lượt dùng.',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (
      !startsAt ||
      !endsAt ||
      Number.isNaN(startsAt.getTime()) ||
      Number.isNaN(endsAt.getTime()) ||
      !(endsAt > startsAt)
    ) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Thời gian kết thúc phải sau thời gian bắt đầu.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const scopes: CouponScopeInput[] =
      input.scopes !== undefined
        ? input.scopes
        : (existing?.scopes ?? []).map((s) => ({
            target_type: s.targetType as 'CATEGORY' | 'PRODUCT',
            target_id: s.targetId,
          }));

    if (scopeType !== 'ALL_SHOP') {
      if (!Array.isArray(scopes) || scopes.length === 0) {
        throw new BusinessException(
          'VALIDATION_ERROR',
          'Vui lòng chọn ít nhất một danh mục hoặc sản phẩm áp dụng.',
          HttpStatus.BAD_REQUEST,
        );
      }
      const expectedTarget =
        scopeType === 'SPECIFIC_CATEGORIES' ? 'CATEGORY' : 'PRODUCT';
      for (const s of scopes) {
        if (s.target_type !== expectedTarget || !s.target_id) {
          throw new BusinessException(
            'VALIDATION_ERROR',
            'Đối tượng phạm vi Coupon không khớp với scope_type.',
            HttpStatus.BAD_REQUEST,
          );
        }
      }
    }

    return {
      code,
      name,
      discountType,
      discountValue,
      maxDiscountAmount,
      minOrderAmount,
      scopeType,
      maxUses,
      maxUsesPerCustomer,
      startsAt,
      endsAt,
      scopes,
    };
  }

  async adminCreate(input: CreateCouponInput, actorId: string) {
    const v = this.validateCouponPayload(input);
    const existing = await this.prisma.coupon.findFirst({
      where: { code: v.code, deletedAt: null },
    });
    if (existing) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Mã Coupon này đã tồn tại trong hệ thống.',
        HttpStatus.CONFLICT,
        [{ code: 'COUPON_CODE_EXISTS' }],
      );
    }

    const id = uuidv7();
    const status: CouponStatus = input.status ?? 'DRAFT';
    if (!['DRAFT', 'SCHEDULED', 'ACTIVE'].includes(status)) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Trạng thái tạo coupon không hợp lệ.',
        HttpStatus.BAD_REQUEST,
      );
    }
    const now = new Date();
    let resolvedStatus: CouponStatus = status;
    if (status === 'ACTIVE' && now < v.startsAt) resolvedStatus = 'SCHEDULED';
    if ((status === 'ACTIVE' || status === 'SCHEDULED') && now >= v.endsAt) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Không thể xuất bản coupon đã hết hạn.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const created = await this.prisma.$transaction(async (tx) => {
      const row = await tx.coupon.create({
        data: {
          id,
          code: v.code,
          name: v.name,
          description: input.description ?? null,
          discountType: v.discountType as PrismaCouponDiscountType,
          discountValue: BigInt(v.discountValue),
          maxDiscountAmount:
            v.maxDiscountAmount == null ? null : BigInt(v.maxDiscountAmount),
          minOrderAmount: BigInt(v.minOrderAmount),
          scopeType: v.scopeType as PrismaCouponScopeType,
          maxUses: v.maxUses,
          usedCount: 0,
          maxUsesPerCustomer: v.maxUsesPerCustomer,
          isPublic: input.is_public ?? true,
          status: resolvedStatus as PrismaCouponStatus,
          startsAt: v.startsAt,
          endsAt: v.endsAt,
          createdBy: actorId,
        },
      });

      if (v.scopeType !== 'ALL_SHOP') {
        const uniqueScopes = new Map<string, CouponScopeInput>();
        for (const s of v.scopes) {
          uniqueScopes.set(`${s.target_type}:${s.target_id}`, s);
        }
        for (const scope of uniqueScopes.values()) {
          await tx.couponScope.create({
            data: {
              id: uuidv7(),
              couponId: row.id,
              targetType: scope.target_type,
              targetId: scope.target_id,
            },
          });
        }
      }
      return row;
    });

    return this.adminGet(created.id);
  }

  async adminUpdate(id: string, input: UpdateCouponInput) {
    const existing = await this.prisma.coupon.findFirst({
      where: { id, deletedAt: null },
      include: { scopes: true },
    });
    if (!existing) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy mã giảm giá.',
        HttpStatus.NOT_FOUND,
      );
    }

    if (existing.status === 'EXPIRED' || existing.status === 'CANCELLED') {
      throw new BusinessException(
        'ORDER_INVALID_TRANSITION',
        'Không thể chỉnh sửa coupon đã hết hạn hoặc đã hủy.',
        HttpStatus.CONFLICT,
      );
    }

    const used = existing.usedCount > 0;
    const now = new Date();
    if (used) {
      const immutableFields: Array<keyof UpdateCouponInput> = [
        'code',
        'discount_type',
        'discount_value',
        'max_discount_amount',
        'min_order_amount',
        'scope_type',
        'scopes',
        'starts_at',
        'max_uses_per_customer',
      ];
      for (const field of immutableFields) {
        if (input[field] !== undefined) {
          throw new BusinessException(
            'VALIDATION_ERROR',
            `Coupon đã phát sinh lượt dùng, không thể sửa trường ${field}.`,
            HttpStatus.BAD_REQUEST,
          );
        }
      }
      if (input.ends_at !== undefined) {
        const nextEnds = new Date(input.ends_at);
        if (Number.isNaN(nextEnds.getTime()) || nextEnds < now) {
          throw new BusinessException(
            'VALIDATION_ERROR',
            'Không thể rút ngắn thời gian kết thúc của coupon đang có lượt dùng về quá khứ.',
            HttpStatus.BAD_REQUEST,
          );
        }
      }
    }

    const v = this.validateCouponPayload(input, existing);
    if (v.maxUses !== null && v.maxUses < existing.usedCount) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Tổng lượt sử dụng không được nhỏ hơn số lượt đã dùng.',
        HttpStatus.BAD_REQUEST,
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.coupon.update({
        where: { id },
        data: {
          code: v.code,
          name: v.name,
          description:
            input.description !== undefined
              ? input.description
              : existing.description,
          discountType: v.discountType as PrismaCouponDiscountType,
          discountValue: BigInt(v.discountValue),
          maxDiscountAmount:
            v.maxDiscountAmount == null ? null : BigInt(v.maxDiscountAmount),
          minOrderAmount: BigInt(v.minOrderAmount),
          scopeType: v.scopeType as PrismaCouponScopeType,
          maxUses: v.maxUses,
          maxUsesPerCustomer: v.maxUsesPerCustomer,
          isPublic:
            input.is_public !== undefined
              ? Boolean(input.is_public)
              : existing.isPublic,
          startsAt: v.startsAt,
          endsAt: v.endsAt,
        },
      });

      if (!used && input.scopes !== undefined) {
        await tx.couponScope.deleteMany({ where: { couponId: id } });
        if (v.scopeType !== 'ALL_SHOP') {
          const uniqueScopes = new Map<string, CouponScopeInput>();
          for (const s of v.scopes) {
            uniqueScopes.set(`${s.target_type}:${s.target_id}`, s);
          }
          for (const scope of uniqueScopes.values()) {
            await tx.couponScope.create({
              data: {
                id: uuidv7(),
                couponId: id,
                targetType: scope.target_type,
                targetId: scope.target_id,
              },
            });
          }
        }
      }
    });

    return this.adminGet(id);
  }

  async adminUpdateStatus(id: string, status: CouponStatus) {
    const existing = await this.prisma.coupon.findFirst({
      where: { id, deletedAt: null },
    });
    if (!existing) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy mã giảm giá.',
        HttpStatus.NOT_FOUND,
      );
    }

    const now = new Date();
    const allowed: Record<string, CouponStatus[]> = {
      DRAFT: ['SCHEDULED', 'ACTIVE', 'CANCELLED'],
      SCHEDULED: ['ACTIVE', 'CANCELLED'],
      ACTIVE: ['PAUSED', 'CANCELLED'],
      PAUSED: ['ACTIVE', 'CANCELLED'],
      DEPLETED: ['ACTIVE', 'CANCELLED'],
      EXPIRED: [],
      CANCELLED: [],
    };

    if (!(allowed[existing.status] ?? []).includes(status)) {
      throw new BusinessException(
        'ORDER_INVALID_TRANSITION',
        'Không thể chuyển trạng thái coupon theo yêu cầu.',
        HttpStatus.CONFLICT,
      );
    }
    if (status === 'ACTIVE' && existing.endsAt <= now) {
      throw new BusinessException(
        'COUPON_EXPIRED_OR_INACTIVE',
        'Coupon đã hết hạn, không thể kích hoạt lại.',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (
      status === 'ACTIVE' &&
      existing.maxUses !== null &&
      existing.usedCount >= existing.maxUses
    ) {
      throw new BusinessException(
        'COUPON_EXHAUSTED',
        'Coupon đã hết lượt dùng, không thể kích hoạt lại.',
        HttpStatus.CONFLICT,
      );
    }

    await this.prisma.coupon.update({
      where: { id },
      data: { status: status as PrismaCouponStatus },
    });
    return this.adminGet(id);
  }

  async adminUsages(
    couponId: string,
    query: { page?: number; limit?: number },
  ): Promise<{
    items: Array<{
      id: string;
      coupon_id: string;
      user_id: string;
      order_id: string;
      discount_amount: number;
      status: string;
      used_at: Date;
      released_at: Date | null;
    }>;
    meta: PaginationMeta;
  }> {
    const coupon = await this.prisma.coupon.findFirst({
      where: { id: couponId, deletedAt: null },
    });
    if (!coupon) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy mã giảm giá.',
        HttpStatus.NOT_FOUND,
      );
    }

    const page = Math.max(1, Number.isFinite(query.page) ? Math.floor(query.page!) : 1);
    const limit = Math.min(
      100,
      Math.max(1, Number.isFinite(query.limit) ? Math.floor(query.limit!) : 20),
    );
    const [total, rows] = await Promise.all([
      this.prisma.couponUsage.count({ where: { couponId } }),
      this.prisma.couponUsage.findMany({
        where: { couponId },
        orderBy: [{ usedAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);

    return {
      items: rows.map((r) => ({
        id: r.id,
        coupon_id: r.couponId,
        user_id: r.userId,
        order_id: r.orderId,
        discount_amount: Number(r.discountAmount),
        status: r.status,
        used_at: r.usedAt,
        released_at: r.releasedAt,
      })),
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  /**
   * UC-PROMO-04 / TC-EDGE-08: Atomically consumes a coupon inside the Order transaction.
   * Re-validates active SKUs, 3-level category scope, min_order_amount, total & per-customer limits,
   * and persists the exact calculated VND discount_amount into coupon_usages.
   */
  async beginUsage(
    tx: Prisma.TransactionClient,
    input: CouponBeginUsageInput,
  ): Promise<AppliedCouponResult & { usage_id: string }> {
    const code = this.normalizeCode(input.couponCode);
    const shippingFee = toMoneyInt(input.shippingFee ?? 0);

    const coupon = await this.getByCode(code, { tx, forUpdate: true });
    if (!coupon) {
      throw new BusinessException(
        'COUPON_NOT_FOUND',
        `Mã giảm giá ${code} không tồn tại.`,
        HttpStatus.NOT_FOUND,
      );
    }

    // BR-PROMO-09 / EC-PROMO-02: Serialize concurrent requests from the same customer for this coupon
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${coupon.id}:${input.userId}`}))`;
    this.assertCouponCommonValid(coupon, new Date());

    const userUsageCount = await tx.couponUsage.count({
      where: { couponId: coupon.id, userId: input.userId, status: 'APPLIED' },
    });
    if (userUsageCount >= coupon.maxUsesPerCustomer) {
      throw new BusinessException(
        'COUPON_EXHAUSTED',
        `Bạn đã dùng hết số lượt cho mã ${coupon.code}.`,
        HttpStatus.CONFLICT,
      );
    }

    const { pricingLines, subtotal } = await this.resolvePricingLinesFromItems(
      input.items,
      tx,
      { strictPurchasable: true },
    );
    const eligibleLines = this.getEligibleLines(coupon, pricingLines);
    const eligibleSubtotal = eligibleLines.reduce(
      (sum, l) => sum + l.unitPrice * l.quantity,
      0,
    );
    if (eligibleSubtotal <= 0) {
      throw new BusinessException(
        'COUPON_SCOPE_NOT_APPLICABLE',
        `Mã ${coupon.code} không áp dụng cho sản phẩm đã chọn.`,
        HttpStatus.BAD_REQUEST,
      );
    }

    const minBase =
      coupon.discountType === 'FREE_SHIPPING' && coupon.scopeType === 'ALL_SHOP'
        ? subtotal
        : eligibleSubtotal;
    if (minBase < Number(coupon.minOrderAmount)) {
      throw new BusinessException(
        'COUPON_MIN_ORDER_NOT_MET',
        `Đơn hàng chưa đạt giá trị tối thiểu để áp dụng mã ${coupon.code}.`,
        HttpStatus.BAD_REQUEST,
      );
    }

    const discountAmount = this.calculateDiscountAmount(
      coupon,
      eligibleSubtotal,
      shippingFee,
    );

    const updated = await tx.$executeRaw`
      UPDATE coupons
      SET used_count = used_count + 1,
          status = CASE
            WHEN max_uses IS NOT NULL AND used_count + 1 >= max_uses THEN 'DEPLETED'::coupon_status_enum
            ELSE status
          END,
          updated_at = NOW()
      WHERE id = ${coupon.id}::uuid
        AND deleted_at IS NULL
        AND status = 'ACTIVE'::coupon_status_enum
        AND starts_at <= NOW()
        AND ends_at >= NOW()
        AND (max_uses IS NULL OR used_count < max_uses)
    `;

    if (Number(updated) !== 1) {
      throw new BusinessException(
        'COUPON_EXHAUSTED',
        `Mã giảm giá ${coupon.code} vừa hết lượt sử dụng.`,
        HttpStatus.CONFLICT,
      );
    }

    const usageId = uuidv7();
    await tx.couponUsage.create({
      data: {
        id: usageId,
        couponId: coupon.id,
        userId: input.userId,
        orderId: input.orderId,
        discountAmount: BigInt(discountAmount),
        status: 'APPLIED',
      },
    });

    return {
      usage_id: usageId,
      coupon_id: coupon.id,
      code: coupon.code,
      type: coupon.discountType,
      discount_value: Number(coupon.discountValue),
      max_discount_amount:
        coupon.maxDiscountAmount != null
          ? Number(coupon.maxDiscountAmount)
          : null,
      discount_amount: discountAmount,
      min_order_amount: Number(coupon.minOrderAmount),
      scope_type: coupon.scopeType,
      eligible_subtotal: eligibleSubtotal,
      eligible_sku_ids: eligibleLines.map((l) => l.skuId),
    };
  }

  /**
   * UC-PROMO-05 / FR-PROMO-11: Atomically releases applied coupon usages when an Order is cancelled
   * before delivery or expires after 15 minutes, restoring DEPLETED -> ACTIVE if still within ends_at.
   */
  async releaseUsage(
    tx: Prisma.TransactionClient,
    orderId: string,
  ): Promise<CouponReleaseResult> {
    const releasedRows = await tx.$queryRaw<Array<{ coupon_id: string; released_cnt: number }>>`
      WITH released AS (
        UPDATE coupon_usages
        SET status = 'RELEASED'::coupon_usage_status_enum,
            released_at = NOW()
        WHERE order_id = ${orderId}::uuid
          AND status = 'APPLIED'::coupon_usage_status_enum
        RETURNING coupon_id
      ),
      released_counts AS (
        SELECT coupon_id, COUNT(*)::int AS cnt
        FROM released
        GROUP BY coupon_id
      )
      UPDATE coupons c
      SET used_count = GREATEST(c.used_count - rc.cnt, 0),
          status = CASE
            WHEN c.status = 'DEPLETED'::coupon_status_enum
                 AND c.ends_at >= NOW()
                 AND (c.max_uses IS NULL OR GREATEST(c.used_count - rc.cnt, 0) < c.max_uses)
            THEN 'ACTIVE'::coupon_status_enum
            ELSE c.status
          END,
          updated_at = NOW()
      FROM released_counts rc
      WHERE c.id = rc.coupon_id
      RETURNING c.id AS coupon_id, rc.cnt AS released_cnt
    `;

    const releasedCount = releasedRows.reduce(
      (sum, r) => sum + Number(r.released_cnt ?? 0),
      0,
    );
    return {
      released_count: releasedCount,
      coupon_ids: releasedRows.map((r) => r.coupon_id),
    };
  }
}
