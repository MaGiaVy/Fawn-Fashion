import {
  forwardRef,
  HttpStatus,
  Inject,
  Injectable,
  Optional,
} from '@nestjs/common';
import type {
  Order,
  OrderItem,
  Prisma,
  ReturnRequest,
  ReturnRequestItem,
  ReturnStatus,
} from '@prisma/client';
import {
  buildPaginationMeta,
  BusinessException,
  type PaginationMeta,
} from '../common/api-response';
import { uuidv7 } from '../common/uuidv7';
import { InventoryService } from '../inventory/inventory.service';
import { JOB_QUEUE, type JobQueue } from '../job-queue/job-queue.interface';
import {
  RETURN_APPROVED_JOB_TYPE,
  RETURN_REJECTED_JOB_TYPE,
} from '../notifications/notifications.types';
import { PaymentsService } from '../payments/payments.service';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  STORAGE_PROVIDER,
  type StorageProvider,
} from '../storage/storage-provider.interface';
import { OrdersService } from './orders.service';
import { sanitizePlainText } from './orders.types';
import {
  calculateReturnLineRefundAmount,
  generateReturnCode,
  isWithinReturnWindow,
  RETURN_SHIP_BACK_MS,
  type RefundBankInfo,
  type ReturnEvidenceMediaInput,
  type ReturnReasonCode,
  type ReturnRequestResponse,
} from './returns.types';

export interface CreateReturnRequestInput {
  items: Array<{ order_item_id: string; quantity: number }>;
  reason_code: ReturnReasonCode;
  description: string;
  evidence_urls?: string[];
  evidence_media?: ReturnEvidenceMediaInput[];
  bank_info?: RefundBankInfo;
}

export interface ReceiveInspectItemInput {
  return_item_id?: string;
  order_item_id?: string;
  resellable_qty: number;
  damaged_qty: number;
  inspection_note?: string;
}

type ReturnRequestWithRelations = ReturnRequest & {
  items: Array<ReturnRequestItem & { orderItem?: OrderItem }>;
  order?: Pick<Order, 'id' | 'orderCode' | 'warehouseId' | 'paymentMethod' | 'paymentStatus'>;
};

@Injectable()
export class ReturnsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: OrdersService,
    private readonly inventory: InventoryService,
    @Optional()
    @Inject(forwardRef(() => PaymentsService))
    private readonly payments?: PaymentsService,
    @Optional()
    @Inject(STORAGE_PROVIDER)
    private readonly storage?: StorageProvider,
    @Optional()
    @Inject(JOB_QUEUE)
    private readonly jobQueue?: JobQueue,
    @Optional() private readonly audit?: AuditService,
  ) {}

  private serializeReturn(row: ReturnRequestWithRelations): ReturnRequestResponse {
    return {
      id: row.id,
      return_code: row.returnCode,
      order_id: row.orderId,
      ...(row.order ? { order_code: row.order.orderCode } : {}),
      user_id: row.userId,
      status: row.status,
      reason_code: row.reasonCode,
      description: row.description,
      evidence_urls: (row.evidenceUrls ?? []) as unknown as string[],
      refund_bank_info: (row.refundBankInfo ?? null) as unknown as RefundBankInfo | null,
      calculated_refund_amount: Number(row.calculatedRefundAmount),
      carrier_name: row.carrierName,
      tracking_code: row.trackingCode,
      rejection_reason: row.rejectionReason,
      reviewed_by: row.reviewedBy,
      reviewed_at: row.reviewedAt?.toISOString() ?? null,
      return_ship_deadline: row.returnShipDeadline?.toISOString() ?? null,
      received_by: row.receivedBy,
      received_at: row.receivedAt?.toISOString() ?? null,
      created_at: row.createdAt.toISOString(),
      updated_at: row.updatedAt.toISOString(),
      items: row.items.map((item) => ({
        id: item.id,
        order_item_id: item.orderItemId,
        ...(item.orderItem
          ? {
              product_name_snapshot: item.orderItem.productNameSnapshot,
              variant_label_snapshot: item.orderItem.variantLabelSnapshot,
              sku_snapshot: item.orderItem.skuSnapshot,
              image_url_snapshot: item.orderItem.imageUrlSnapshot,
              ordered_qty: item.orderItem.quantity,
            }
          : {}),
        return_qty: item.returnQty,
        refund_amount: Number(item.refundAmount),
        inspection_result: item.inspectionResult,
        restocked_qty: item.restockedQty,
        damaged_qty: item.damagedQty,
        inspection_note: item.inspectionNote,
      })),
    };
  }

  private validateAndNormalizeEvidence(
    input: CreateReturnRequestInput,
  ): string[] {
    const urls: string[] = [];

    if (input.evidence_media && input.evidence_media.length > 0) {
      for (const media of input.evidence_media) {
        const url = (media.secure_url ?? media.url ?? '').trim();
        const objectKey = (media.object_key ?? media.public_id ?? '').trim();
        if (!url) {
          throw new BusinessException(
            'VALIDATION_ERROR',
            'URL ảnh minh chứng không hợp lệ.',
            HttpStatus.BAD_REQUEST,
          );
        }
        const effectiveKey = this.assertAllowedEvidenceUrl(
          url,
          objectKey || undefined,
        );
        if (this.storage) {
          this.storage.validatePersistedMedia({
            objectKey: effectiveKey,
            imageUrl: url,
            mimeType: media.mime_type,
            fileSizeBytes: media.file_size_bytes,
            folder: 'returns',
          });
        }
        urls.push(url);
      }
    } else if (input.evidence_urls && input.evidence_urls.length > 0) {
      for (const raw of input.evidence_urls) {
        const url = raw.trim();
        const effectiveKey = this.assertAllowedEvidenceUrl(url);
        if (this.storage) {
          this.storage.validatePersistedMedia({
            objectKey: effectiveKey,
            imageUrl: url,
            folder: 'returns',
          });
        }
        urls.push(url);
      }
    }

    if (urls.length < 1 || urls.length > 5) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Vui lòng tải lên từ 1 đến 5 hình ảnh minh chứng.',
        HttpStatus.BAD_REQUEST,
      );
    }

    return urls;
  }

  private assertAllowedEvidenceUrl(
    url: string,
    explicitObjectKey?: string,
  ): string {
    const env = process.env.NODE_ENV ?? 'development';
    const configuredCloud = process.env.CLOUDINARY_CLOUD_NAME?.trim() || '';
    if (!configuredCloud && env !== 'test' && env !== 'development') {
      throw new BusinessException(
        'INTERNAL_SERVER_ERROR',
        'Thiếu cấu hình Cloudinary (CLOUDINARY_CLOUD_NAME).',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
    const cloudName = configuredCloud || 'fawn-local-mock';
    const expectedPrefix = `https://res.cloudinary.com/${cloudName}/image/upload/`;
    if (!url.startsWith(expectedPrefix)) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Ảnh minh chứng phải thuộc đúng tài khoản Cloudinary của hệ thống và thư mục fawn/returns/.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const suffix = url.slice(expectedPrefix.length);
    if (!suffix || /[?#\\]/.test(suffix) || suffix.includes('..')) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'URL ảnh minh chứng chứa ký tự hoặc đường dẫn không hợp lệ.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const normalizedPath = suffix.replace(/^v\d+\//, '');
    if (
      !normalizedPath.startsWith('fawn/returns/') ||
      normalizedPath.length <= 'fawn/returns/'.length
    ) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Ảnh minh chứng phải thuộc thư mục fawn/returns/ trên Cloudinary.',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (explicitObjectKey) {
      const matchesKey =
        normalizedPath === explicitObjectKey ||
        (normalizedPath.startsWith(`${explicitObjectKey}.`) &&
          /^(jpg|jpeg|png|webp)$/i.test(
            normalizedPath.slice(explicitObjectKey.length + 1),
          ));
      if (!matchesKey) {
        throw new BusinessException(
          'VALIDATION_ERROR',
          'URL ảnh minh chứng không khớp với object_key đã ký.',
          HttpStatus.BAD_REQUEST,
        );
      }
      return explicitObjectKey;
    }

    return normalizedPath.replace(/\.(jpg|jpeg|png|webp)$/i, '');
  }

  /**
   * Customer creates a 7-day Return Request on a DELIVERED order (UC-ORD-06, FR-ORD-15).
   * - Anti-IDOR: order lookup strictly scoped by userId (404 if not owned)
   * - Enforces order_status == DELIVERED and now <= delivered_at + 7 days
   * - Enforces max 1 Return Request per order (V1.0) + return_qty <= ordered_qty - already_requested
   * - Computes pure BigInt pro-rata refund per line using allocated_discount (never exceeds line_total)
   * - Updates Order return_status independently via OrdersService.syncOrderReturnInTx
   */
  async createReturnRequest(
    userId: string,
    orderCode: string,
    input: CreateReturnRequestInput,
  ): Promise<ReturnRequestResponse> {
    const evidenceUrls = this.validateAndNormalizeEvidence(input);
    const description = sanitizePlainText(input.description);
    if (!description || description.length < 10) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Vui lòng mô tả chi tiết tình trạng sản phẩm (10–1000 ký tự).',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (!input.items || input.items.length === 0) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Vui lòng chọn ít nhất 1 sản phẩm để yêu cầu trả hàng.',
        HttpStatus.BAD_REQUEST,
      );
    }

    // Deduplicate check
    const seenOrderItemIds = new Set<string>();
    for (const item of input.items) {
      if (seenOrderItemIds.has(item.order_item_id)) {
        throw new BusinessException(
          'VALIDATION_ERROR',
          'Không được lặp lại cùng một dòng sản phẩm trong yêu cầu trả hàng.',
          HttpStatus.BAD_REQUEST,
        );
      }
      seenOrderItemIds.add(item.order_item_id);
    }

    return this.prisma.$transaction(async (tx) => {
      // Row-lock the order inside TX on PostgreSQL to serialize concurrent return requests
      if (typeof tx.$queryRaw === 'function') {
        await tx.$queryRaw`
          SELECT id
          FROM orders
          WHERE order_code = ${orderCode}
            AND user_id = ${userId}::uuid
          FOR UPDATE
        `;
      }

      const order = await tx.order.findFirst({
        where: { orderCode, userId },
        include: {
          items: true,
          returnRequest: true,
        },
      });
      if (!order) {
        throw new BusinessException(
          'RESOURCE_NOT_FOUND',
          'Không tìm thấy đơn hàng.',
          HttpStatus.NOT_FOUND,
        );
      }

      if (order.orderStatus !== 'DELIVERED') {
        throw new BusinessException(
          'ORDER_INVALID_TRANSITION',
          'Chỉ có thể gửi yêu cầu trả hàng cho đơn hàng đã giao thành công (DELIVERED).',
          HttpStatus.CONFLICT,
        );
      }

      if (order.returnRequest || order.returnStatus !== 'NONE') {
        throw new BusinessException(
          'RETURN_ALREADY_EXISTS',
          'Đơn hàng này đã có yêu cầu trả hàng trước đó (V1.0 tối đa 1 yêu cầu/đơn).',
          HttpStatus.CONFLICT,
        );
      }

      if (!isWithinReturnWindow(order.deliveredAt, new Date())) {
        throw new BusinessException(
          'RETURN_WINDOW_EXPIRED',
          'Đã quá thời hạn 7 ngày kể từ khi giao hàng thành công nên không thể gửi yêu cầu trả hàng.',
          HttpStatus.BAD_REQUEST,
        );
      }

      let normalizedBankInfo: RefundBankInfo | null = null;
      if (order.paymentMethod === 'COD') {
        if (
          !input.bank_info ||
          !input.bank_info.bank_name?.trim() ||
          !input.bank_info.account_number?.trim() ||
          !input.bank_info.account_holder?.trim()
        ) {
          throw new BusinessException(
            'VALIDATION_ERROR',
            'Đơn hàng COD bắt buộc cung cấp đầy đủ thông tin tài khoản ngân hàng để nhận hoàn tiền.',
            HttpStatus.BAD_REQUEST,
          );
        }
        normalizedBankInfo = {
          bank_name: sanitizePlainText(input.bank_info.bank_name) ?? '',
          account_number: input.bank_info.account_number.trim(),
          account_holder: sanitizePlainText(input.bank_info.account_holder) ?? '',
        };
      } else if (input.bank_info?.bank_name?.trim()) {
        normalizedBankInfo = {
          bank_name: sanitizePlainText(input.bank_info.bank_name) ?? '',
          account_number: input.bank_info.account_number?.trim() ?? '',
          account_holder: sanitizePlainText(input.bank_info.account_holder) ?? '',
        };
      }

      const orderItemById = new Map(order.items.map((i) => [i.id, i]));

      // Defense-in-depth: also aggregate any previously requested quantities for these order_items
      const existingReturnItems = await tx.returnRequestItem.findMany({
        where: {
          orderItemId: { in: Array.from(seenOrderItemIds) },
          returnRequest: {
            status: { notIn: ['REJECTED', 'CANCELLED_BY_CUSTOMER'] },
          },
        },
        select: { orderItemId: true, returnQty: true },
      });
      const alreadyRequestedByItem = new Map<string, number>();
      for (const prev of existingReturnItems) {
        alreadyRequestedByItem.set(
          prev.orderItemId,
          (alreadyRequestedByItem.get(prev.orderItemId) ?? 0) + prev.returnQty,
        );
      }

      let totalCalculatedRefund = 0n;
      const itemsToCreate: Array<{
        id: string;
        orderItemId: string;
        returnQty: number;
        refundAmount: bigint;
      }> = [];

      for (const reqItem of input.items) {
        const orderItem = orderItemById.get(reqItem.order_item_id);
        if (!orderItem) {
          throw new BusinessException(
            'VALIDATION_ERROR',
            'Sản phẩm yêu cầu trả không thuộc đơn hàng này.',
            HttpStatus.BAD_REQUEST,
            [{ order_item_id: reqItem.order_item_id }],
          );
        }

        const alreadyRequested = alreadyRequestedByItem.get(orderItem.id) ?? 0;
        const maxReturnable = orderItem.quantity - alreadyRequested;
        if (reqItem.quantity < 1 || reqItem.quantity > maxReturnable) {
          throw new BusinessException(
            'VALIDATION_ERROR',
            `Số lượng trả vượt quá số lượng có thể trả của sản phẩm (${orderItem.skuSnapshot}: tối đa ${maxReturnable}).`,
            HttpStatus.BAD_REQUEST,
            [
              {
                order_item_id: orderItem.id,
                requested_qty: reqItem.quantity,
                max_returnable_qty: maxReturnable,
              },
            ],
          );
        }

        const lineRefund = calculateReturnLineRefundAmount({
          lineTotal: orderItem.lineTotal,
          orderedQty: orderItem.quantity,
          returnQty: reqItem.quantity,
        });
        totalCalculatedRefund += lineRefund;

        itemsToCreate.push({
          id: uuidv7(),
          orderItemId: orderItem.id,
          returnQty: reqItem.quantity,
          refundAmount: lineRefund,
        });
      }

      // Hard ceiling: never exceed order grandTotal (shipping not refunded by default in V1.0)
      const itemsPaidTotal = order.items.reduce((acc, i) => acc + i.lineTotal, 0n);
      const hardCeiling =
        itemsPaidTotal < order.grandTotal ? itemsPaidTotal : order.grandTotal;
      if (totalCalculatedRefund > hardCeiling) {
        totalCalculatedRefund = hardCeiling;
      }

      const returnId = uuidv7();
      const returnCode = generateReturnCode();

      let created: ReturnRequestWithRelations;
      try {
        created = await tx.returnRequest.create({
          data: {
            id: returnId,
            returnCode,
            orderId: order.id,
            userId,
            status: 'REQUESTED',
            reasonCode: input.reason_code,
            description,
            evidenceUrls: evidenceUrls as unknown as Prisma.InputJsonValue,
            refundBankInfo: normalizedBankInfo
              ? (normalizedBankInfo as unknown as Prisma.InputJsonValue)
              : undefined,
            calculatedRefundAmount: totalCalculatedRefund,
            items: {
              create: itemsToCreate,
            },
          },
          include: {
            items: { include: { orderItem: true } },
            order: {
              select: {
                id: true,
                orderCode: true,
                warehouseId: true,
                paymentMethod: true,
                paymentStatus: true,
              },
            },
          },
        });
      } catch (err) {
        if ((err as { code?: string })?.code === 'P2002') {
          throw new BusinessException(
            'RETURN_ALREADY_EXISTS',
            'Đơn hàng này đã có yêu cầu trả hàng trước đó (V1.0 tối đa 1 yêu cầu/đơn).',
            HttpStatus.CONFLICT,
          );
        }
        throw err;
      }

      await this.orders.syncOrderReturnInTx(tx, {
        orderId: order.id,
        returnStatus: 'REQUESTED',
        actorType: 'CUSTOMER',
        actorId: userId,
        reason: `Khách hàng gửi yêu cầu trả hàng ${returnCode} (${input.reason_code})`,
        fromReturnStatus: order.returnStatus,
      });

      return this.serializeReturn(created);
    });
  }

  /** Customer: list own return requests (anti-IDOR). */
  async listForCustomer(
    userId: string,
    query: { page?: number; limit?: number },
  ): Promise<{ items: ReturnRequestResponse[]; meta: PaginationMeta }> {
    const page = Math.max(1, Number.isFinite(query.page) ? Math.floor(query.page!) : 1);
    const limit = Math.min(
      50,
      Math.max(1, Number.isFinite(query.limit) ? Math.floor(query.limit!) : 10),
    );
    const where: Prisma.ReturnRequestWhereInput = { userId };

    const [total, rows] = await Promise.all([
      this.prisma.returnRequest.count({ where }),
      this.prisma.returnRequest.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
        include: {
          items: { include: { orderItem: true } },
          order: {
            select: {
              id: true,
              orderCode: true,
              warehouseId: true,
              paymentMethod: true,
              paymentStatus: true,
            },
          },
        },
      }),
    ]);

    return {
      items: rows.map((r) => this.serializeReturn(r)),
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  /** Customer: get single return request detail (anti-IDOR 404). */
  async getForCustomer(
    userId: string,
    returnRequestId: string,
  ): Promise<ReturnRequestResponse> {
    const row = await this.prisma.returnRequest.findFirst({
      where: { id: returnRequestId, userId },
      include: {
        items: { include: { orderItem: true } },
        order: {
          select: {
            id: true,
            orderCode: true,
            warehouseId: true,
            paymentMethod: true,
            paymentStatus: true,
          },
        },
      },
    });
    if (!row) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy yêu cầu trả hàng.',
        HttpStatus.NOT_FOUND,
      );
    }
    return this.serializeReturn(row);
  }

  /** Customer: submit return shipping tracking code when APPROVED -> RETURN_SHIPPING. */
  async updateTrackingByCustomer(
    userId: string,
    returnRequestId: string,
    input: { carrier_name: string; tracking_code: string },
  ): Promise<ReturnRequestResponse> {
    const carrierName = sanitizePlainText(input.carrier_name) ?? '';
    const trackingCode = sanitizePlainText(input.tracking_code) ?? '';
    if (!carrierName || trackingCode.length < 3) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Vui lòng nhập tên đơn vị vận chuyển và mã vận đơn gửi hoàn hợp lệ.',
        HttpStatus.BAD_REQUEST,
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.returnRequest.findFirst({
        where: { id: returnRequestId, userId },
      });
      if (!existing) {
        throw new BusinessException(
          'RESOURCE_NOT_FOUND',
          'Không tìm thấy yêu cầu trả hàng.',
          HttpStatus.NOT_FOUND,
        );
      }

      if (existing.status !== 'APPROVED' && existing.status !== 'RETURN_SHIPPING') {
        throw new BusinessException(
          'ORDER_INVALID_TRANSITION',
          'Chỉ có thể cập nhật mã vận đơn gửi hoàn khi yêu cầu đã được duyệt (APPROVED).',
          HttpStatus.CONFLICT,
        );
      }

      const updated = await tx.returnRequest.update({
        where: { id: existing.id },
        data: {
          carrierName,
          trackingCode,
          status: 'RETURN_SHIPPING',
        },
        include: {
          items: { include: { orderItem: true } },
          order: {
            select: {
              id: true,
              orderCode: true,
              warehouseId: true,
              paymentMethod: true,
              paymentStatus: true,
            },
          },
        },
      });

      if (existing.status !== 'RETURN_SHIPPING') {
        await this.orders.syncOrderReturnInTx(tx, {
          orderId: existing.orderId,
          returnStatus: 'RETURN_SHIPPING',
          actorType: 'CUSTOMER',
          actorId: userId,
          reason: `Khách gửi hàng hoàn qua ${carrierName} (${trackingCode})`,
          fromReturnStatus: existing.status,
        });
      }

      return this.serializeReturn(updated);
    });
  }

  /** Customer: cancel a REQUESTED return before staff reviews it. */
  async cancelByCustomer(
    userId: string,
    returnRequestId: string,
  ): Promise<ReturnRequestResponse> {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.returnRequest.findFirst({
        where: { id: returnRequestId, userId },
      });
      if (!existing) {
        throw new BusinessException(
          'RESOURCE_NOT_FOUND',
          'Không tìm thấy yêu cầu trả hàng.',
          HttpStatus.NOT_FOUND,
        );
      }
      if (existing.status !== 'REQUESTED') {
        throw new BusinessException(
          'ORDER_INVALID_TRANSITION',
          'Chỉ có thể hủy yêu cầu trả hàng khi chưa được duyệt (REQUESTED).',
          HttpStatus.CONFLICT,
        );
      }

      const updated = await tx.returnRequest.update({
        where: { id: existing.id },
        data: { status: 'CANCELLED_BY_CUSTOMER' },
        include: {
          items: { include: { orderItem: true } },
          order: {
            select: {
              id: true,
              orderCode: true,
              warehouseId: true,
              paymentMethod: true,
              paymentStatus: true,
            },
          },
        },
      });

      await this.orders.syncOrderReturnInTx(tx, {
        orderId: existing.orderId,
        returnStatus: 'CANCELLED_BY_CUSTOMER',
        actorType: 'CUSTOMER',
        actorId: userId,
        reason: 'Khách hàng tự hủy yêu cầu trả hàng',
        fromReturnStatus: existing.status,
      });

      return this.serializeReturn(updated);
    });
  }

  /** Admin/CS/Warehouse: list return requests. */
  async listForAdmin(query: {
    page?: number;
    limit?: number;
    status?: ReturnStatus;
  }): Promise<{ items: ReturnRequestResponse[]; meta: PaginationMeta }> {
    const page = Math.max(1, Number.isFinite(query.page) ? Math.floor(query.page!) : 1);
    const limit = Math.min(
      100,
      Math.max(1, Number.isFinite(query.limit) ? Math.floor(query.limit!) : 20),
    );
    const where: Prisma.ReturnRequestWhereInput = {
      ...(query.status ? { status: query.status } : {}),
    };

    const [total, rows] = await Promise.all([
      this.prisma.returnRequest.count({ where }),
      this.prisma.returnRequest.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
        include: {
          items: { include: { orderItem: true } },
          order: {
            select: {
              id: true,
              orderCode: true,
              warehouseId: true,
              paymentMethod: true,
              paymentStatus: true,
            },
          },
        },
      }),
    ]);

    return {
      items: rows.map((r) => this.serializeReturn(r)),
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  /** Admin/CS/Warehouse: get single return request. */
  async getForAdmin(returnRequestId: string): Promise<ReturnRequestResponse> {
    const row = await this.prisma.returnRequest.findUnique({
      where: { id: returnRequestId },
      include: {
        items: { include: { orderItem: true } },
        order: {
          select: {
            id: true,
            orderCode: true,
            warehouseId: true,
            paymentMethod: true,
            paymentStatus: true,
          },
        },
      },
    });
    if (!row) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy yêu cầu trả hàng.',
        HttpStatus.NOT_FOUND,
      );
    }
    return this.serializeReturn(row);
  }

  /** CS_STAFF / ADMIN: approve return request (REQUESTED -> APPROVED, +7d ship-back deadline). */
  async approveByAdmin(
    actorId: string,
    returnRequestId: string,
    actorRole = 'STAFF',
  ): Promise<ReturnRequestResponse> {
    const result = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.returnRequest.findUnique({
        where: { id: returnRequestId },
      });
      if (!existing) {
        throw new BusinessException(
          'RESOURCE_NOT_FOUND',
          'Không tìm thấy yêu cầu trả hàng.',
          HttpStatus.NOT_FOUND,
        );
      }
      if (existing.status !== 'REQUESTED') {
        throw new BusinessException(
          'ORDER_INVALID_TRANSITION',
          'Chỉ có thể duyệt yêu cầu trả hàng đang ở trạng thái REQUESTED.',
          HttpStatus.CONFLICT,
        );
      }

      const now = new Date();
      const updated = await tx.returnRequest.update({
        where: { id: existing.id },
        data: {
          status: 'APPROVED',
          reviewedBy: actorId,
          reviewedAt: now,
          returnShipDeadline: new Date(now.getTime() + RETURN_SHIP_BACK_MS),
        },
        include: {
          items: { include: { orderItem: true } },
          order: {
            select: {
              id: true,
              orderCode: true,
              warehouseId: true,
              paymentMethod: true,
              paymentStatus: true,
            },
          },
        },
      });

      await this.orders.syncOrderReturnInTx(tx, {
        orderId: existing.orderId,
        returnStatus: 'APPROVED',
        actorType: 'STAFF',
        actorId,
        reason: `Nhân viên duyệt yêu cầu trả hàng ${existing.returnCode}`,
        fromReturnStatus: existing.status,
      });

      return this.serializeReturn(updated);
    });

    await this.jobQueue
      ?.enqueue({
        jobType: RETURN_APPROVED_JOB_TYPE,
        dedupeKey: `return.approved:${result.id}`,
        payload: {
          return_request_id: result.id,
          return_code: result.return_code,
          order_id: result.order_id,
          order_code: result.order_code ?? '',
          user_id: result.user_id,
        },
      })
      .catch(() => undefined);

    await this.audit?.recordBestEffort({
      actorId,
      actorRole,
      action: 'RETURN_APPROVED',
      entityType: 'RETURN_REQUEST',
      entityId: result.id,
      oldValues: { status: 'REQUESTED' },
      newValues: { status: result.status, return_code: result.return_code },
    });

    return result;
  }

  /** CS_STAFF / ADMIN: reject return request (REQUESTED | APPROVED -> REJECTED). */
  async rejectByAdmin(
    actorId: string,
    returnRequestId: string,
    rawReason: string,
    actorRole = 'STAFF',
  ): Promise<ReturnRequestResponse> {
    const rejectionReason = sanitizePlainText(rawReason);
    if (!rejectionReason || rejectionReason.length < 10) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Vui lòng nhập lý do từ chối (10–500 ký tự).',
        HttpStatus.BAD_REQUEST,
      );
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.returnRequest.findUnique({
        where: { id: returnRequestId },
      });
      if (!existing) {
        throw new BusinessException(
          'RESOURCE_NOT_FOUND',
          'Không tìm thấy yêu cầu trả hàng.',
          HttpStatus.NOT_FOUND,
        );
      }
      if (existing.status !== 'REQUESTED' && existing.status !== 'APPROVED') {
        throw new BusinessException(
          'ORDER_INVALID_TRANSITION',
          'Chỉ có thể từ chối yêu cầu đang ở trạng thái REQUESTED hoặc APPROVED.',
          HttpStatus.CONFLICT,
        );
      }

      const updated = await tx.returnRequest.update({
        where: { id: existing.id },
        data: {
          status: 'REJECTED',
          rejectionReason,
          reviewedBy: actorId,
          reviewedAt: new Date(),
        },
        include: {
          items: { include: { orderItem: true } },
          order: {
            select: {
              id: true,
              orderCode: true,
              warehouseId: true,
              paymentMethod: true,
              paymentStatus: true,
            },
          },
        },
      });

      await this.orders.syncOrderReturnInTx(tx, {
        orderId: existing.orderId,
        returnStatus: 'REJECTED',
        actorType: 'STAFF',
        actorId,
        reason: rejectionReason,
        fromReturnStatus: existing.status,
      });

      return this.serializeReturn(updated);
    });

    await this.jobQueue
      ?.enqueue({
        jobType: RETURN_REJECTED_JOB_TYPE,
        dedupeKey: `return.rejected:${result.id}`,
        payload: {
          return_request_id: result.id,
          return_code: result.return_code,
          order_id: result.order_id,
          order_code: result.order_code ?? '',
          user_id: result.user_id,
          reason: rejectionReason,
        },
      })
      .catch(() => undefined);

    await this.audit?.recordBestEffort({
      actorId,
      actorRole,
      action: 'RETURN_REJECTED',
      entityType: 'RETURN_REQUEST',
      entityId: result.id,
      newValues: {
        status: result.status,
        return_code: result.return_code,
        rejection_reason: rejectionReason,
      },
    });

    return result;
  }

  /**
   * WAREHOUSE_MANAGER / ADMIN: Receive & inspect returned items (UC-ORD-07 step 3, FR-ORD-17, BR-ORD-13).
   * - Validates every return item has `resellable_qty + damaged_qty === return_qty`
   * - RESELLABLE qty -> restocks into `on_hand_qty` via `InventoryService.restockReturnRequestInTx`
   *   and writes `RETURN_RESTOCK` rows in `inventory_transactions`
   * - DAMAGED qty -> recorded on `return_request_items`, NEVER added back to sellable stock
   * - Marks `return_requests.status = REFUND_PENDING`, `orders.return_status = REFUND_PENDING`,
   *   and `orders.payment_status = REFUND_PENDING` (+ `payments.status = REFUND_PENDING`)
   */
  async receiveAndInspectByAdmin(
    actorId: string,
    returnRequestId: string,
    input: { items: ReceiveInspectItemInput[]; note?: string },
    actorRole = 'STAFF',
  ): Promise<ReturnRequestResponse> {
    if (!input.items || input.items.length === 0) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Vui lòng nhập kết quả kiểm định cho từng dòng sản phẩm hoàn.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const { serialized, previousStatus, returnCode, restockedItems } =
      await this.prisma.$transaction(async (tx) => {
      const existing = await tx.returnRequest.findUnique({
        where: { id: returnRequestId },
        include: {
          items: { include: { orderItem: true } },
          order: {
            select: {
              id: true,
              orderCode: true,
              warehouseId: true,
              paymentMethod: true,
              paymentStatus: true,
            },
          },
        },
      });
      if (!existing || !existing.order) {
        throw new BusinessException(
          'RESOURCE_NOT_FOUND',
          'Không tìm thấy yêu cầu trả hàng.',
          HttpStatus.NOT_FOUND,
        );
      }

      if (
        existing.status !== 'APPROVED' &&
        existing.status !== 'RETURN_SHIPPING'
      ) {
        throw new BusinessException(
          'ORDER_INVALID_TRANSITION',
          'Chỉ có thể tiếp nhận & kiểm định khi yêu cầu ở trạng thái APPROVED hoặc RETURN_SHIPPING.',
          HttpStatus.CONFLICT,
        );
      }

      const restockItems: Array<{ variantId: string; restockQty: number }> = [];
      const itemUpdates: Array<{
        id: string;
        inspectionResult: 'RESELLABLE' | 'DAMAGED';
        restockedQty: number;
        damagedQty: number;
        inspectionNote: string | null;
      }> = [];

      for (const retItem of existing.items) {
        const match = input.items.find(
          (i) =>
            (i.return_item_id && i.return_item_id === retItem.id) ||
            (i.order_item_id && i.order_item_id === retItem.orderItemId),
        );
        if (!match) {
          throw new BusinessException(
            'VALIDATION_ERROR',
            'Thiếu kết quả kiểm định cho một dòng sản phẩm trong yêu cầu trả hàng.',
            HttpStatus.BAD_REQUEST,
            [{ return_item_id: retItem.id, order_item_id: retItem.orderItemId }],
          );
        }

        if (
          match.resellable_qty < 0 ||
          match.damaged_qty < 0 ||
          match.resellable_qty + match.damaged_qty !== retItem.returnQty
        ) {
          throw new BusinessException(
            'VALIDATION_ERROR',
            `Tổng số lượng kiểm định (RESELLABLE + DAMAGED) phải bằng số lượng trả (${retItem.returnQty}).`,
            HttpStatus.BAD_REQUEST,
            [
              {
                return_item_id: retItem.id,
                expected_qty: retItem.returnQty,
                resellable_qty: match.resellable_qty,
                damaged_qty: match.damaged_qty,
              },
            ],
          );
        }

        const inspectionResult =
          match.resellable_qty > 0 ? 'RESELLABLE' : 'DAMAGED';

        itemUpdates.push({
          id: retItem.id,
          inspectionResult,
          restockedQty: match.resellable_qty,
          damagedQty: match.damaged_qty,
          inspectionNote: sanitizePlainText(match.inspection_note),
        });

        if (match.resellable_qty > 0 && retItem.orderItem) {
          restockItems.push({
            variantId: retItem.orderItem.variantId,
            restockQty: match.resellable_qty,
          });
        }
      }

      // Atomic conditional claim BEFORE restocking to prevent concurrent double-restock
      const now = new Date();
      const claimed = await tx.returnRequest.updateMany({
        where: {
          id: existing.id,
          status: { in: ['APPROVED', 'RETURN_SHIPPING'] },
        },
        data: {
          status: 'REFUND_PENDING',
          receivedBy: actorId,
          receivedAt: now,
        },
      });
      if (claimed.count === 0) {
        throw new BusinessException(
          'ORDER_INVALID_TRANSITION',
          'Chỉ có thể tiếp nhận & kiểm định khi yêu cầu ở trạng thái APPROVED hoặc RETURN_SHIPPING.',
          HttpStatus.CONFLICT,
        );
      }

      for (const upd of itemUpdates) {
        await tx.returnRequestItem.update({
          where: { id: upd.id },
          data: {
            inspectionResult: upd.inspectionResult,
            restockedQty: upd.restockedQty,
            damagedQty: upd.damagedQty,
            inspectionNote: upd.inspectionNote,
          },
        });
      }

      if (restockItems.length > 0) {
        await this.inventory.restockReturnRequestInTx(tx, {
          warehouseId: existing.order.warehouseId,
          returnRequestId: existing.id,
          returnCode: existing.returnCode,
          actorId,
          note: sanitizePlainText(input.note),
          items: restockItems,
        });
      }

      const paymentFlagged = this.payments
        ? await this.payments.markRefundPendingForReturnedOrderInTx(
            tx,
            existing.orderId,
          )
        : existing.order.paymentStatus === 'PAID';

      // Log ITEM_RECEIVED -> REFUND_PENDING audit trail on RETURN axis; sync PAYMENT axis only when payments.status updated
      await this.orders.syncOrderReturnInTx(tx, {
        orderId: existing.orderId,
        returnStatus: 'ITEM_RECEIVED',
        actorType: 'STAFF',
        actorId,
        reason: `Kho đã tiếp nhận & kiểm định hàng hoàn ${existing.returnCode}`,
        fromReturnStatus: existing.status,
      });

      await this.orders.syncOrderReturnInTx(tx, {
        orderId: existing.orderId,
        returnStatus: 'REFUND_PENDING',
        ...(paymentFlagged ? { nextPaymentStatus: 'REFUND_PENDING' as const } : {}),
        actorType: 'STAFF',
        actorId,
        reason: `Chốt hoàn tiền ${Number(existing.calculatedRefundAmount)}₫ cho ${existing.returnCode}`,
        fromReturnStatus: 'ITEM_RECEIVED',
        fromPaymentStatus: existing.order.paymentStatus,
      });

      const updated = await tx.returnRequest.findUnique({
        where: { id: existing.id },
        include: {
          items: { include: { orderItem: true } },
          order: {
            select: {
              id: true,
              orderCode: true,
              warehouseId: true,
              paymentMethod: true,
              paymentStatus: true,
            },
          },
        },
      });

      return {
        serialized: this.serializeReturn(updated!),
        previousStatus: existing.status,
        returnCode: existing.returnCode,
        restockedItems: restockItems.length,
      };
    });

    await this.audit?.recordBestEffort({
      actorId,
      actorRole,
      action: 'RETURN_RECEIVED_INSPECTED',
      entityType: 'RETURN_REQUEST',
      entityId: serialized.id,
      oldValues: { status: previousStatus },
      newValues: {
        status: serialized.status,
        return_code: returnCode,
        restocked_items: restockedItems,
      },
    });
    return serialized;
  }
}
