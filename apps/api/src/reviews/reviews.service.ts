import { HttpStatus, Inject, Injectable, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ProductsService } from '../catalog/products.service';
import {
  buildPaginationMeta,
  BusinessException,
  type PaginationMeta,
} from '../common/api-response';
import { uuidv7 } from '../common/uuidv7';
import { JOB_QUEUE, type JobQueue } from '../job-queue/job-queue.interface';
import { sanitizePlainText } from '../orders/orders.types';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  STORAGE_PROVIDER,
  type StorageProvider,
} from '../storage/storage-provider.interface';
import {
  computeAnalysisStatus,
  isWithinReviewEditWindow,
  isWithinReviewWindow,
  maskReviewerName,
  MAX_REVIEW_IMAGES,
  REVIEW_SHOP_REPLIED_JOB_TYPE,
  REVIEW_WINDOW_MS,
  type PendingReviewItemResponse,
  type ReviewAnalysisStatus,
  type ReviewMediaInput,
  type ReviewResponse,
  type ReviewStatus,
} from './reviews.types';

export interface CreateReviewInput {
  order_id: string;
  sku_id: string;
  rating: number;
  comment?: string;
  media?: ReviewMediaInput[];
  is_anonymous?: boolean;
}

export interface UpdateReviewInput {
  rating?: number;
  comment?: string;
  media?: ReviewMediaInput[];
  is_anonymous?: boolean;
}

export interface ListProductReviewsQuery {
  page?: number;
  limit?: number;
  rating?: number;
  has_images?: boolean;
  sort?: 'newest' | 'rating_desc' | 'rating_asc';
}

export interface ListAdminReviewsQuery {
  page?: number;
  limit?: number;
  status?: ReviewStatus;
  rating?: number;
  product_id?: string;
  has_reply?: boolean;
}

interface ReviewRowWithRelations {
  id: string;
  productId: string;
  variantId: string;
  orderId: string;
  userId: string;
  variantLabelSnapshot: string;
  rating: number;
  comment: string | null;
  isAnonymous: boolean;
  hasImages: boolean;
  editCount: number;
  editedAt: Date | null;
  status: string;
  moderationReason: string | null;
  shopReply: string | null;
  repliedAt: Date | null;
  analysisStatus: string;
  createdAt: Date;
  updatedAt: Date;
  user?: { fullName: string } | null;
  images?: Array<{
    id: string;
    objectKey: string;
    imageUrl: string;
    sortOrder: number;
  }>;
}

@Injectable()
export class ReviewsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly productsService: ProductsService,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
    @Optional() @Inject(JOB_QUEUE) private readonly jobQueue?: JobQueue,
    @Optional() private readonly audit?: AuditService,
  ) {}

  private async syncProductRatingInTx(
    productId: string,
    tx: Prisma.TransactionClient,
  ): Promise<{ avgRating: number; reviewCount: number }> {
    await this.productsService.lockProductForUpdate(productId, tx);

    const agg = await tx.review.aggregate({
      where: {
        productId,
        status: 'VISIBLE',
        deletedAt: null,
      },
      _avg: { rating: true },
      _count: { _all: true },
    });

    const reviewCount = agg._count._all ?? 0;
    const rawAvg = agg._avg.rating ?? 0;
    const avgRating =
      reviewCount === 0 ? 0 : Math.round(Number(rawAvg) * 100) / 100;

    return this.productsService.updateProductRatingStats(
      productId,
      { avgRating, reviewCount },
      tx,
    );
  }

  private normalizeAndValidateMedia(
    media: ReviewMediaInput[] | undefined,
  ): Array<{ objectKey: string; imageUrl: string; sortOrder: number }> {
    if (!media || media.length === 0) return [];
    if (media.length > MAX_REVIEW_IMAGES) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        `Chỉ được tải lên tối đa ${MAX_REVIEW_IMAGES} hình ảnh cho mỗi đánh giá.`,
        HttpStatus.BAD_REQUEST,
      );
    }

    return media.map((item, idx) => {
      const objectKey = (item.object_key ?? item.public_id ?? '').trim();
      const imageUrl = (item.image_url ?? item.secure_url ?? '').trim();
      if (!objectKey || !imageUrl) {
        throw new BusinessException(
          'VALIDATION_ERROR',
          'Thiếu thông tin object_key hoặc image_url của hình ảnh đánh giá.',
          HttpStatus.BAD_REQUEST,
        );
      }

      this.storage.validatePersistedMedia({
        objectKey,
        imageUrl,
        folder: 'reviews',
      });

      return { objectKey, imageUrl, sortOrder: idx };
    });
  }

  private normalizeComment(raw: string | undefined): string | null {
    if (raw === undefined || raw === null) return null;
    const cleaned = sanitizePlainText(raw) ?? '';
    if (cleaned.length === 0) return null;
    if (cleaned.length < 5 || cleaned.length > 1000) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Nội dung nhận xét phải từ 5 đến 1.000 ký tự.',
        HttpStatus.BAD_REQUEST,
      );
    }
    return cleaned;
  }

  private serializeReview(
    row: ReviewRowWithRelations,
    options: { includeOwnerFields?: boolean; includeAdminFields?: boolean } = {},
  ): ReviewResponse {
    const rawName = row.user?.fullName ?? 'Khách hàng Fawn';
    const reviewerName =
      row.isAnonymous && !options.includeAdminFields
        ? maskReviewerName(rawName)
        : rawName;

    const images = (row.images ?? [])
      .slice()
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((img) => ({
        id: img.id,
        object_key: img.objectKey,
        image_url: img.imageUrl,
        sort_order: img.sortOrder,
      }));

    const canEdit =
      row.status === 'VISIBLE' &&
      row.editCount === 0 &&
      isWithinReviewEditWindow(row.createdAt);

    return {
      id: row.id,
      product_id: row.productId,
      variant_id: row.variantId,
      order_id: row.orderId,
      ...(options.includeOwnerFields || options.includeAdminFields
        ? { user_id: row.userId }
        : {}),
      reviewer_name: reviewerName,
      is_anonymous: row.isAnonymous,
      verified_buyer: true,
      variant_snapshot: row.variantLabelSnapshot,
      rating: row.rating,
      comment: row.comment,
      has_images: row.hasImages,
      images,
      edit_count: row.editCount,
      edited_at: row.editedAt?.toISOString() ?? null,
      ...(options.includeOwnerFields ? { can_edit: canEdit } : {}),
      status: row.status as ReviewStatus,
      ...(options.includeAdminFields
        ? { moderation_reason: row.moderationReason }
        : {}),
      shop_reply: row.shopReply,
      replied_at: row.repliedAt?.toISOString() ?? null,
      analysis_status: row.analysisStatus as ReviewAnalysisStatus,
      created_at: row.createdAt.toISOString(),
      updated_at: row.updatedAt.toISOString(),
    };
  }

  async listPublicProductReviews(
    slug: string,
    query: ListProductReviewsQuery,
  ): Promise<{
    summary: {
      avg_rating: number;
      review_count: number;
      distribution: Record<string, number>;
    };
    items: ReviewResponse[];
    meta: PaginationMeta;
  }> {
    const product = await this.prisma.product.findFirst({
      where: { slug, deletedAt: null },
      select: { id: true, avgRating: true, reviewCount: true },
    });
    if (!product) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy sản phẩm.',
        HttpStatus.NOT_FOUND,
      );
    }

    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(50, Math.max(1, query.limit ?? 10));
    const skip = (page - 1) * limit;

    const where: Prisma.ReviewWhereInput = {
      productId: product.id,
      status: 'VISIBLE',
      deletedAt: null,
      ...(query.rating ? { rating: query.rating } : {}),
      ...(query.has_images ? { hasImages: true } : {}),
    };

    const orderBy: Prisma.ReviewOrderByWithRelationInput[] =
      query.sort === 'rating_desc'
        ? [{ rating: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }]
        : query.sort === 'rating_asc'
          ? [{ rating: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }]
          : [{ createdAt: 'desc' }, { id: 'desc' }];

    const [total, rows, grouped] = await Promise.all([
      this.prisma.review.count({ where }),
      this.prisma.review.findMany({
        where,
        include: {
          user: { select: { fullName: true } },
          images: { orderBy: { sortOrder: 'asc' } },
        },
        orderBy,
        skip,
        take: limit,
      }),
      this.prisma.review.groupBy({
        by: ['rating'],
        where: { productId: product.id, status: 'VISIBLE', deletedAt: null },
        _count: { _all: true },
      }),
    ]);

    const distribution: Record<string, number> = {
      '5': 0,
      '4': 0,
      '3': 0,
      '2': 0,
      '1': 0,
    };
    for (const g of grouped) {
      distribution[String(g.rating)] = g._count._all;
    }

    return {
      summary: {
        avg_rating: Number(product.avgRating),
        review_count: product.reviewCount,
        distribution,
      },
      items: rows.map((r) => this.serializeReview(r)),
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  async listPendingReviewsForCustomer(
    userId: string,
  ): Promise<PendingReviewItemResponse[]> {
    const now = new Date();
    const cutoff = new Date(now.getTime() - REVIEW_WINDOW_MS);

    const orders = await this.prisma.order.findMany({
      where: {
        userId,
        orderStatus: { in: ['DELIVERED', 'COMPLETED'] },
        deliveredAt: { gte: cutoff },
      },
      include: {
        items: true,
        reviews: { select: { variantId: true } },
        returnRequest: { include: { items: true } },
      },
      orderBy: { deliveredAt: 'desc' },
    });

    const pending: PendingReviewItemResponse[] = [];
    for (const order of orders) {
      if (!order.deliveredAt) continue;
      const reviewedVariants = new Set(order.reviews.map((r) => r.variantId));
      const daysRemaining = Math.max(
        0,
        Math.ceil(
          (order.deliveredAt.getTime() + REVIEW_WINDOW_MS - now.getTime()) /
            (24 * 60 * 60 * 1000),
        ),
      );

      for (const item of order.items) {
        if (reviewedVariants.has(item.variantId)) continue;
        // Skip items fully refunded via Return Request (BR-11-04)
        if (order.returnStatus === 'REFUNDED' && order.returnRequest) {
          const retItem = order.returnRequest.items.find(
            (ri) => ri.orderItemId === item.id,
          );
          if (retItem && retItem.returnQty >= item.quantity) {
            continue;
          }
        }
        pending.push({
          order_id: order.id,
          order_code: order.orderCode,
          delivered_at: order.deliveredAt.toISOString(),
          days_remaining: daysRemaining,
          product_id: item.productId,
          product_name: item.productNameSnapshot,
          sku_id: item.variantId,
          sku: item.skuSnapshot,
          variant_label: item.variantLabelSnapshot,
          image_url: item.imageUrlSnapshot,
        });
      }
    }

    return pending;
  }

  async listMyReviews(
    userId: string,
    orderId?: string,
  ): Promise<ReviewResponse[]> {
    const rows = await this.prisma.review.findMany({
      where: {
        userId,
        deletedAt: null,
        ...(orderId ? { orderId } : {}),
      },
      include: {
        user: { select: { fullName: true } },
        images: { orderBy: { sortOrder: 'asc' } },
      },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((r) =>
      this.serializeReview(r, { includeOwnerFields: true }),
    );
  }

  async createReview(
    userId: string,
    input: CreateReviewInput,
  ): Promise<ReviewResponse> {
    if (!Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Vui lòng chọn mức đánh giá từ 1 đến 5 sao.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const comment = this.normalizeComment(input.comment);
    const validatedMedia = this.normalizeAndValidateMedia(input.media);

    const order = await this.prisma.order.findFirst({
      where: { id: input.order_id, userId },
      include: {
        items: true,
        returnRequest: { include: { items: true } },
      },
    });

    if (
      !order ||
      (order.orderStatus !== 'DELIVERED' && order.orderStatus !== 'COMPLETED')
    ) {
      throw new BusinessException(
        'REVIEW_NOT_VERIFIED_BUYER',
        'Chỉ khách hàng đã mua và nhận hàng thành công mới được gửi đánh giá.',
        HttpStatus.FORBIDDEN,
      );
    }

    const orderItem = order.items.find((i) => i.variantId === input.sku_id);
    if (!orderItem) {
      throw new BusinessException(
        'REVIEW_NOT_VERIFIED_BUYER',
        'Đơn hàng này không chứa phân loại sản phẩm bạn muốn đánh giá.',
        HttpStatus.FORBIDDEN,
      );
    }

    if (!isWithinReviewWindow(order.deliveredAt)) {
      throw new BusinessException(
        'REVIEW_WINDOW_EXPIRED',
        'Thời hạn gửi đánh giá (30 ngày sau khi giao hàng) đã kết thúc.',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (order.returnStatus === 'REFUNDED' && order.returnRequest) {
      const retItem = order.returnRequest.items.find(
        (ri) => ri.orderItemId === orderItem.id,
      );
      if (retItem && retItem.returnQty >= orderItem.quantity) {
        throw new BusinessException(
          'REVIEW_NOT_VERIFIED_BUYER',
          'Sản phẩm đã được hoàn trả toàn bộ nên không thể gửi đánh giá.',
          HttpStatus.FORBIDDEN,
        );
      }
    }

    const existing = await this.prisma.review.findFirst({
      where: { orderId: order.id, variantId: orderItem.variantId },
      select: { id: true },
    });
    if (existing) {
      throw new BusinessException(
        'REVIEW_ALREADY_EXISTS',
        'Bạn đã đánh giá sản phẩm này cho đơn hàng này rồi.',
        HttpStatus.CONFLICT,
      );
    }

    const analysisStatus = computeAnalysisStatus(comment);
    const reviewId = uuidv7();

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const review = await tx.review.create({
          data: {
            id: reviewId,
            productId: orderItem.productId,
            variantId: orderItem.variantId,
            orderId: order.id,
            userId,
            variantLabelSnapshot: orderItem.variantLabelSnapshot,
            rating: input.rating,
            comment,
            isAnonymous: Boolean(input.is_anonymous),
            hasImages: validatedMedia.length > 0,
            editCount: 0,
            status: 'VISIBLE',
            analysisStatus,
            images:
              validatedMedia.length > 0
                ? {
                    create: validatedMedia.map((m) => ({
                      id: uuidv7(),
                      objectKey: m.objectKey,
                      imageUrl: m.imageUrl,
                      sortOrder: m.sortOrder,
                    })),
                  }
                : undefined,
          },
          include: {
            user: { select: { fullName: true } },
            images: { orderBy: { sortOrder: 'asc' } },
          },
        });

        await this.syncProductRatingInTx(orderItem.productId, tx);
        return review;
      });

      return this.serializeReview(created, { includeOwnerFields: true });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        throw new BusinessException(
          'REVIEW_ALREADY_EXISTS',
          'Bạn đã đánh giá sản phẩm này cho đơn hàng này rồi.',
          HttpStatus.CONFLICT,
        );
      }
      throw err;
    }
  }

  async updateReview(
    userId: string,
    reviewId: string,
    input: UpdateReviewInput,
  ): Promise<ReviewResponse> {
    const existing = await this.prisma.review.findFirst({
      where: { id: reviewId, userId, deletedAt: null },
      include: { images: { orderBy: { sortOrder: 'asc' } } },
    });

    if (!existing) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy đánh giá.',
        HttpStatus.NOT_FOUND,
      );
    }

    if (existing.status !== 'VISIBLE') {
      throw new BusinessException(
        'REVIEW_EDIT_NOT_ALLOWED',
        'Đánh giá đang bị ẩn do vi phạm chính sách nên không thể chỉnh sửa.',
        HttpStatus.FORBIDDEN,
      );
    }

    if (existing.editCount >= 1 || !isWithinReviewEditWindow(existing.createdAt)) {
      throw new BusinessException(
        'REVIEW_EDIT_NOT_ALLOWED',
        'Đánh giá này đã hết quyền chỉnh sửa (chỉ được sửa 1 lần trong vòng 24 giờ).',
        HttpStatus.FORBIDDEN,
      );
    }

    const nextRating = input.rating ?? existing.rating;
    if (!Number.isInteger(nextRating) || nextRating < 1 || nextRating > 5) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Vui lòng chọn mức đánh giá từ 1 đến 5 sao.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const nextComment =
      input.comment !== undefined
        ? this.normalizeComment(input.comment)
        : existing.comment;
    const validatedMedia =
      input.media !== undefined
        ? this.normalizeAndValidateMedia(input.media)
        : undefined;
    const nextHasImages =
      validatedMedia !== undefined
        ? validatedMedia.length > 0
        : existing.hasImages;
    const nextAnalysisStatus = computeAnalysisStatus(nextComment);
    const now = new Date();

    const updated = await this.prisma.$transaction(async (tx) => {
      if (validatedMedia !== undefined) {
        await tx.reviewImage.deleteMany({ where: { reviewId: existing.id } });
        if (validatedMedia.length > 0) {
          await tx.reviewImage.createMany({
            data: validatedMedia.map((m) => ({
              id: uuidv7(),
              reviewId: existing.id,
              objectKey: m.objectKey,
              imageUrl: m.imageUrl,
              sortOrder: m.sortOrder,
            })),
          });
        }
      }

      const row = await tx.review.update({
        where: { id: existing.id },
        data: {
          rating: nextRating,
          comment: nextComment,
          isAnonymous: input.is_anonymous ?? existing.isAnonymous,
          hasImages: nextHasImages,
          editCount: 1,
          editedAt: now,
          analysisStatus: nextAnalysisStatus,
        },
        include: {
          user: { select: { fullName: true } },
          images: { orderBy: { sortOrder: 'asc' } },
        },
      });

      await this.syncProductRatingInTx(existing.productId, tx);
      return row;
    });

    return this.serializeReview(updated, { includeOwnerFields: true });
  }

  async listAdminReviews(query: ListAdminReviewsQuery): Promise<{
    items: ReviewResponse[];
    meta: PaginationMeta;
  }> {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 20));
    const skip = (page - 1) * limit;

    const where: Prisma.ReviewWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.rating ? { rating: query.rating } : {}),
      ...(query.product_id ? { productId: query.product_id } : {}),
      ...(query.has_reply === true
        ? { shopReply: { not: null } }
        : query.has_reply === false
          ? { shopReply: null }
          : {}),
    };

    const [total, rows] = await Promise.all([
      this.prisma.review.count({ where }),
      this.prisma.review.findMany({
        where,
        include: {
          user: { select: { fullName: true } },
          images: { orderBy: { sortOrder: 'asc' } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: limit,
      }),
    ]);

    return {
      items: rows.map((r) =>
        this.serializeReview(r, { includeAdminFields: true }),
      ),
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  async moderateReview(
    actorId: string,
    reviewId: string,
    status: 'VISIBLE' | 'HIDDEN',
    moderationReason?: string,
    actorRole = 'STAFF',
  ): Promise<ReviewResponse> {
    const existing = await this.prisma.review.findFirst({
      where: { id: reviewId, deletedAt: null },
    });
    if (!existing) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy đánh giá.',
        HttpStatus.NOT_FOUND,
      );
    }

    const cleanedReason = moderationReason
      ? (sanitizePlainText(moderationReason) ?? '')
      : '';
    if (status === 'HIDDEN' && (cleanedReason.length < 10 || cleanedReason.length > 500)) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Vui lòng nhập lý do ẩn đánh giá từ 10 đến 500 ký tự.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.review.update({
        where: { id: existing.id },
        data: {
          status,
          moderationReason: status === 'HIDDEN' ? cleanedReason : null,
          moderatedBy: actorId,
          moderatedAt: new Date(),
        },
        include: {
          user: { select: { fullName: true } },
          images: { orderBy: { sortOrder: 'asc' } },
        },
      });

      await this.syncProductRatingInTx(existing.productId, tx);
      return row;
    });

    await this.audit?.recordBestEffort({
      actorId,
      actorRole,
      action: status === 'HIDDEN' ? 'REVIEW_HIDDEN' : 'REVIEW_RESTORED',
      entityType: 'REVIEW',
      entityId: existing.id,
      oldValues: {
        status: existing.status,
        moderation_reason: existing.moderationReason,
      },
      newValues: {
        status: updated.status,
        moderation_reason: updated.moderationReason,
      },
    });

    return this.serializeReview(updated, { includeAdminFields: true });
  }

  async replyToReview(
    actorId: string,
    reviewId: string,
    replyContent: string,
    actorRole = 'STAFF',
  ): Promise<ReviewResponse> {
    const existing = await this.prisma.review.findFirst({
      where: { id: reviewId, deletedAt: null },
      include: { product: { select: { id: true, name: true, slug: true } } },
    });
    if (!existing) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy đánh giá.',
        HttpStatus.NOT_FOUND,
      );
    }

    const cleaned = sanitizePlainText(replyContent) ?? '';
    if (cleaned.length < 5 || cleaned.length > 1000) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Nội dung phản hồi cửa hàng phải từ 5 đến 1.000 ký tự.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const repliedAt = new Date();
    const updated = await this.prisma.review.update({
      where: { id: existing.id },
      data: {
        shopReply: cleaned,
        repliedBy: actorId,
        repliedAt,
      },
      include: {
        user: { select: { fullName: true } },
        images: { orderBy: { sortOrder: 'asc' } },
      },
    });

    // Post-commit in-app notification for customer (FR-11-08)
    await this.jobQueue
      ?.enqueue({
        jobType: REVIEW_SHOP_REPLIED_JOB_TYPE,
        dedupeKey: `review.shop_replied:${existing.id}:${repliedAt.getTime()}`,
        priority: 8,
        payload: {
          review_id: existing.id,
          product_id: existing.productId,
          product_name: existing.product?.name ?? 'Sản phẩm Fawn',
          product_slug: existing.product?.slug ?? '',
          user_id: existing.userId,
          shop_reply: cleaned.slice(0, 200),
        },
      })
      .catch(() => undefined);

    await this.audit?.recordBestEffort({
      actorId,
      actorRole,
      action: 'REVIEW_SHOP_REPLIED',
      entityType: 'REVIEW',
      entityId: existing.id,
      oldValues: { shop_reply: existing.shopReply },
      newValues: { shop_reply: cleaned },
    });

    return this.serializeReview(updated, { includeAdminFields: true });
  }

  async softDeleteReview(
    actorId: string,
    reviewId: string,
    moderationReason: string,
    actorRole = 'STAFF',
  ): Promise<ReviewResponse> {
    const existing = await this.prisma.review.findFirst({
      where: { id: reviewId, deletedAt: null },
    });
    if (!existing) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy đánh giá.',
        HttpStatus.NOT_FOUND,
      );
    }

    const cleanedReason = sanitizePlainText(moderationReason) ?? '';
    if (cleanedReason.length < 10 || cleanedReason.length > 500) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Vui lòng nhập lý do xóa đánh giá từ 10 đến 500 ký tự.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const now = new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.review.update({
        where: { id: existing.id },
        data: {
          status: 'DELETED',
          moderationReason: cleanedReason,
          moderatedBy: actorId,
          moderatedAt: now,
          deletedAt: now,
        },
        include: {
          user: { select: { fullName: true } },
          images: { orderBy: { sortOrder: 'asc' } },
        },
      });

      await this.syncProductRatingInTx(existing.productId, tx);
      return row;
    });

    await this.audit?.recordBestEffort({
      actorId,
      actorRole,
      action: 'REVIEW_DELETED',
      entityType: 'REVIEW',
      entityId: existing.id,
      oldValues: { status: existing.status },
      newValues: { status: 'DELETED', moderation_reason: cleanedReason },
    });

    return this.serializeReview(updated, { includeAdminFields: true });
  }
}
