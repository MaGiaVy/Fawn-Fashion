import {
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ROLE_CODES, type RoleCode } from '../auth/rbac.constants';
import {
  buildPaginationMeta,
  BusinessException,
  type PaginationMeta,
} from '../common/api-response';
import { uuidv7 } from '../common/uuidv7';
import {
  EMAIL_PROVIDER,
  type EmailProvider,
} from '../email/email-provider.interface';
import {
  JOB_QUEUE,
  type JobQueue,
  type JobRecord,
} from '../job-queue/job-queue.interface';
import { redactError } from '../job-queue/postgres-job-queue.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  formatUnreadBadge,
  NOTIFICATION_EVENT_JOB_TYPES,
  type NotificationPreferenceResponse,
  type NotificationPriority,
  type NotificationResponse,
} from './notifications.types';

interface RenderedTemplate {
  title: string;
  body: string;
  actionUrl: string | null;
  emailSubject: string;
  emailHtml: string;
  priority: NotificationPriority;
  sendEmail: boolean;
  sendInApp: boolean;
  notifyCsStaffInApp?: boolean;
  notifyInventoryStaffInApp?: boolean;
  category: 'order' | 'review' | 'inventory';
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatVnd(amount: unknown): string {
  const num = Number(amount ?? 0);
  if (!Number.isFinite(num)) return '0₫';
  return `${new Intl.NumberFormat('vi-VN').format(Math.round(num))}₫`;
}

function str(val: unknown, fallback = ''): string {
  return typeof val === 'string' && val.trim().length > 0 ? val.trim() : fallback;
}

function buildEmailHtml(title: string, body: string, actionUrl: string | null): string {
  const baseUrl = (process.env.FRONTEND_URL ?? 'http://localhost:3000').replace(/\/$/, '');
  const fullUrl = actionUrl ? `${baseUrl}${actionUrl}` : baseUrl;
  return `
    <div style="font-family: Georgia, serif; color: #0e0e0e; max-width: 560px; margin: 0 auto; border: 1px solid #0e0e0e; padding: 24px;">
      <p style="font-size: 11px; letter-spacing: 0.16em; text-transform: uppercase; color: #55534e; margin: 0 0 12px;">FAWN · THÔNG BÁO GIAO DỊCH</p>
      <h2 style="font-size: 20px; margin: 0 0 12px; font-weight: 600;">${escapeHtml(title)}</h2>
      <p style="font-size: 14px; line-height: 1.6; color: #1b1712; margin: 0 0 20px;">${escapeHtml(body)}</p>
      <a href="${escapeHtml(fullUrl)}" style="display: inline-block; background: #0e0e0e; color: #ffffff; text-decoration: none; padding: 10px 18px; font-size: 12px; letter-spacing: 0.12em; text-transform: uppercase;">Xem chi tiết</a>
    </div>
  `.trim();
}

function renderEventTemplate(
  eventCode: string,
  payload: Record<string, unknown>,
): RenderedTemplate {
  const orderCode = str(payload.order_code, 'Đơn hàng');
  const trackingCode = str(payload.tracking_code, '');
  const orderUrl = orderCode !== 'Đơn hàng' ? `/orders/${orderCode}` : '/orders';

  switch (eventCode) {
    case 'order.created': {
      const title = `Đặt hàng thành công ${orderCode}`;
      const body = `Cảm ơn bạn đã đặt hàng tại Fawn. Tổng thanh toán: ${formatVnd(payload.grand_total)} (${str(payload.payment_method, 'COD')}).`;
      return {
        title,
        body,
        actionUrl: orderUrl,
        emailSubject: `[Fawn] Xác nhận đơn hàng ${orderCode}`,
        emailHtml: buildEmailHtml(title, body, orderUrl),
        priority: 'NORMAL',
        sendEmail: true,
        sendInApp: true,
        category: 'order',
      };
    }
    case 'order.cancelled': {
      const reason = str(payload.reason, 'Theo yêu cầu');
      const title = `Đơn hàng ${orderCode} đã được hủy`;
      const body = `Đơn hàng ${orderCode} đã chuyển sang trạng thái đã hủy. Lý do: ${reason}.`;
      return {
        title,
        body,
        actionUrl: orderUrl,
        emailSubject: `[Fawn] Thông báo hủy đơn hàng ${orderCode}`,
        emailHtml: buildEmailHtml(title, body, orderUrl),
        priority: 'NORMAL',
        sendEmail: true,
        sendInApp: true,
        category: 'order',
      };
    }
    case 'payment.succeeded': {
      const title = `Thanh toán thành công ${orderCode}`;
      const body = `Fawn đã nhận thanh toán ${formatVnd(payload.amount)} cho đơn hàng ${orderCode}. Đơn hàng đang được chuẩn bị.`;
      return {
        title,
        body,
        actionUrl: orderUrl,
        emailSubject: `[Fawn] Thanh toán thành công đơn ${orderCode}`,
        emailHtml: buildEmailHtml(title, body, orderUrl),
        priority: 'HIGH',
        sendEmail: true,
        sendInApp: true,
        category: 'order',
      };
    }
    case 'payment.failed': {
      const reason = str(payload.reason, 'Giao dịch không thành công hoặc đã hết hạn 15 phút');
      const title = `Thanh toán chưa hoàn tất cho ${orderCode}`;
      const body = `Giao dịch thanh toán cho đơn ${orderCode} thất bại (${reason}). Bạn có thể thử lại trong mục chi tiết đơn hàng.`;
      return {
        title,
        body,
        actionUrl: orderUrl,
        emailSubject: `[Fawn] Thanh toán chưa thành công — ${orderCode}`,
        emailHtml: buildEmailHtml(title, body, orderUrl),
        priority: 'NORMAL',
        sendEmail: true,
        sendInApp: true,
        category: 'order',
      };
    }
    case 'payment.refunded': {
      const title = `Hoàn tiền thành công cho ${orderCode}`;
      const body = `Fawn đã hoàn ${formatVnd(payload.amount)} qua kênh ${str(payload.channel, 'ZALOPAY')} cho đơn hàng ${orderCode}.`;
      return {
        title,
        body,
        actionUrl: orderUrl,
        emailSubject: `[Fawn] Xác nhận hoàn tiền đơn ${orderCode}`,
        emailHtml: buildEmailHtml(title, body, orderUrl),
        priority: 'HIGH',
        sendEmail: true,
        sendInApp: true,
        category: 'order',
      };
    }
    case 'shipment.picked_up': {
      const title = `Đơn ${orderCode} đã bàn giao vận chuyển`;
      const body = `Đơn hàng ${orderCode} đã được bàn giao cho đơn vị vận chuyển${trackingCode ? ` (mã vận đơn ${trackingCode})` : ''}.`;
      return {
        title,
        body,
        actionUrl: orderUrl,
        emailSubject: `[Fawn] ${title}`,
        emailHtml: buildEmailHtml(title, body, orderUrl),
        priority: 'NORMAL',
        sendEmail: false,
        sendInApp: true,
        category: 'order',
      };
    }
    case 'shipment.out_for_delivery': {
      const title = `Đơn ${orderCode} đang giao hôm nay`;
      const body = `Bưu tá đang trên đường giao đơn hàng ${orderCode}${trackingCode ? ` (${trackingCode})` : ''}. Vui lòng chú ý điện thoại.`;
      return {
        title,
        body,
        actionUrl: orderUrl,
        emailSubject: `[Fawn] ${title}`,
        emailHtml: buildEmailHtml(title, body, orderUrl),
        priority: 'NORMAL',
        sendEmail: false,
        sendInApp: true,
        category: 'order',
      };
    }
    case 'shipment.delivered': {
      const title = `Giao hàng thành công ${orderCode}`;
      const body = `Đơn hàng ${orderCode} đã được giao thành công. Bạn có 7 ngày để yêu cầu đổi trả và 30 ngày để gửi đánh giá sản phẩm.`;
      return {
        title,
        body,
        actionUrl: orderUrl,
        emailSubject: `[Fawn] Đơn hàng ${orderCode} đã giao thành công`,
        emailHtml: buildEmailHtml(title, body, orderUrl),
        priority: 'NORMAL',
        sendEmail: true,
        sendInApp: true,
        category: 'order',
      };
    }
    case 'shipment.delivery_failed': {
      const title = `Giao hàng chưa thành công ${orderCode}`;
      const body = `Đơn hàng ${orderCode} giao không thành công${str(payload.reason) ? ` (${str(payload.reason)})` : ''}. Vui lòng giữ liên lạc với bưu tá.`;
      return {
        title,
        body,
        actionUrl: orderUrl,
        emailSubject: `[Fawn] Giao hàng chưa thành công — ${orderCode}`,
        emailHtml: buildEmailHtml(title, body, orderUrl),
        priority: 'NORMAL',
        sendEmail: true,
        sendInApp: true,
        notifyCsStaffInApp: true,
        category: 'order',
      };
    }
    case 'return.approved': {
      const returnCode = str(payload.return_code, 'Trả hàng');
      const title = `Yêu cầu trả hàng ${returnCode} đã được duyệt`;
      const body = `Yêu cầu trả hàng ${returnCode} cho đơn ${orderCode} đã được phê duyệt. Vui lòng gửi hàng hoàn trong vòng 7 ngày.`;
      return {
        title,
        body,
        actionUrl: orderUrl,
        emailSubject: `[Fawn] Đã duyệt yêu cầu trả hàng ${returnCode}`,
        emailHtml: buildEmailHtml(title, body, orderUrl),
        priority: 'NORMAL',
        sendEmail: true,
        sendInApp: true,
        category: 'order',
      };
    }
    case 'return.rejected': {
      const returnCode = str(payload.return_code, 'Trả hàng');
      const reason = str(payload.reason, 'Không đáp ứng điều kiện trả hàng');
      const title = `Yêu cầu trả hàng ${returnCode} bị từ chối`;
      const body = `Yêu cầu trả hàng ${returnCode} cho đơn ${orderCode} bị từ chối. Lý do: ${reason}.`;
      return {
        title,
        body,
        actionUrl: orderUrl,
        emailSubject: `[Fawn] Kết quả yêu cầu trả hàng ${returnCode}`,
        emailHtml: buildEmailHtml(title, body, orderUrl),
        priority: 'NORMAL',
        sendEmail: true,
        sendInApp: true,
        category: 'order',
      };
    }
    case 'review.shop_replied': {
      const productName = str(payload.product_name, 'sản phẩm bạn đã mua');
      const slug = str(payload.product_slug, '');
      const title = `Fawn đã phản hồi đánh giá của bạn`;
      const body = `Cửa hàng vừa phản hồi đánh giá của bạn về ${productName}: "${str(payload.shop_reply, '')}"`;
      return {
        title,
        body,
        actionUrl: slug ? `/products/${slug}` : '/account',
        emailSubject: `[Fawn] ${title}`,
        emailHtml: buildEmailHtml(title, body, slug ? `/products/${slug}` : '/account'),
        priority: 'LOW',
        sendEmail: false,
        sendInApp: true,
        category: 'review',
      };
    }
    case 'inventory.low_stock_alert': {
      const variantId = str(payload.variant_id, 'SKU');
      const avail = Number(payload.available_qty ?? 0);
      const threshold = Number(payload.low_stock_threshold ?? 5);
      const title = `Cảnh báo tồn kho thấp`;
      const body = `Biến thể ${variantId} chỉ còn ${avail} sản phẩm khả dụng (ngưỡng cảnh báo: ${threshold}).`;
      return {
        title,
        body,
        actionUrl: '/admin/inventory',
        emailSubject: `[Fawn] ${title}`,
        emailHtml: buildEmailHtml(title, body, '/admin/inventory'),
        priority: 'LOW',
        sendEmail: false,
        sendInApp: true,
        notifyInventoryStaffInApp: true,
        category: 'inventory',
      };
    }
    default: {
      const title = `Thông báo từ Fawn (${eventCode})`;
      const body = 'Bạn có một cập nhật mới trên hệ thống Fawn.';
      return {
        title,
        body,
        actionUrl: '/account',
        emailSubject: `[Fawn] ${title}`,
        emailHtml: buildEmailHtml(title, body, '/account'),
        priority: 'NORMAL',
        sendEmail: false,
        sendInApp: true,
        category: 'order',
      };
    }
  }
}

@Injectable()
export class NotificationsService implements OnModuleInit {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() @Inject(JOB_QUEUE) private readonly jobQueue?: JobQueue,
    @Optional() @Inject(EMAIL_PROVIDER) private readonly emailProvider?: EmailProvider,
  ) {}

  onModuleInit(): void {
    if (!this.jobQueue) return;
    for (const jobType of NOTIFICATION_EVENT_JOB_TYPES) {
      this.jobQueue.registerHandler(jobType, async (job) => {
        await this.processEventJob(job);
      });
    }
  }

  private serializeNotification(row: {
    id: string;
    eventCode: string;
    title: string;
    body: string;
    actionUrl: string | null;
    metadata: Prisma.JsonValue | null;
    isRead: boolean;
    readAt: Date | null;
    createdAt: Date;
  }): NotificationResponse {
    return {
      id: row.id,
      event_code: row.eventCode,
      title: row.title,
      body: row.body,
      action_url: row.actionUrl,
      metadata: row.metadata,
      is_read: row.isRead,
      read_at: row.readAt?.toISOString() ?? null,
      created_at: row.createdAt.toISOString(),
    };
  }

  async processEventJob(job: JobRecord): Promise<void> {
    const payload =
      job.payload && typeof job.payload === 'object' && !Array.isArray(job.payload)
        ? (job.payload as Record<string, unknown>)
        : {};
    const dedupKey = job.dedupeKey ?? `${job.jobType}:${job.id}`;
    const tpl = renderEventTemplate(job.jobType, payload);

    // 1. Staff-targeted inventory low-stock alerts (in-app only, 24h cooldown per SKU via dedupKey)
    if (tpl.notifyInventoryStaffInApp) {
      const staff = await this.prisma.user.findMany({
        where: {
          status: 'ACTIVE',
          deletedAt: null,
          userRoles: {
            some: {
              role: {
                code: { in: [ROLE_CODES.WAREHOUSE_MANAGER, ROLE_CODES.ADMIN] },
              },
            },
          },
        },
        select: { id: true },
      });

      for (const s of staff) {
        await this.createInAppNotificationOnce({
          recipientId: s.id,
          eventCode: job.jobType,
          dedupKey: `${dedupKey}:${s.id}`,
          title: tpl.title,
          body: tpl.body,
          actionUrl: tpl.actionUrl,
          metadata: payload,
          priority: tpl.priority,
        });
      }
      return;
    }

    // 2. Customer-targeted events
    const userId = str(payload.user_id, '');
    if (userId) {
      const user = await this.prisma.user.findFirst({
        where: { id: userId, deletedAt: null },
        select: {
          id: true,
          email: true,
          fullName: true,
          notificationPref: true,
        },
      });

      if (user) {
        const isMandatoryTransactional =
          /^(order|payment|shipment|return)\./.test(job.jobType);
        const pref = user.notificationPref;
        const allowInApp =
          tpl.sendInApp &&
          (isMandatoryTransactional ||
            ((pref?.inAppEnabled ?? true) &&
              (tpl.category === 'review'
                ? (pref?.reviewReplies ?? true)
                : (pref?.orderUpdates ?? true))));
        const allowEmail =
          tpl.sendEmail &&
          (isMandatoryTransactional ||
            ((pref?.emailEnabled ?? true) &&
              (tpl.category === 'order' ? (pref?.orderUpdates ?? true) : true)));

        if (allowInApp) {
          await this.createInAppNotificationOnce({
            recipientId: user.id,
            eventCode: job.jobType,
            dedupKey,
            title: tpl.title,
            body: tpl.body,
            actionUrl: tpl.actionUrl,
            metadata: payload,
            priority: tpl.priority,
          });
        }

        if (allowEmail && this.emailProvider) {
          await this.sendEmailWithDeliveryLog({
            recipientId: user.id,
            recipientEmail: user.email,
            recipientName: user.fullName,
            eventCode: job.jobType,
            dedupKey,
            priority: tpl.priority,
            subject: tpl.emailSubject,
            htmlContent: tpl.emailHtml,
            textContent: tpl.body,
            payload,
            attempts: job.attempts,
            maxAttempts: job.maxAttempts,
          });
        }
      }
    }

    // 3. Optional CS_STAFF in-app notification (e.g., shipment.delivery_failed)
    if (tpl.notifyCsStaffInApp) {
      const csStaff = await this.prisma.user.findMany({
        where: {
          status: 'ACTIVE',
          deletedAt: null,
          userRoles: {
            some: { role: { code: ROLE_CODES.CS_STAFF } },
          },
        },
        select: { id: true },
      });

      for (const cs of csStaff) {
        await this.createInAppNotificationOnce({
          recipientId: cs.id,
          eventCode: job.jobType,
          dedupKey: `${dedupKey}:cs:${cs.id}`,
          title: tpl.title,
          body: tpl.body,
          actionUrl: tpl.actionUrl,
          metadata: payload,
          priority: tpl.priority,
        });
      }
    }
  }

  private async createInAppNotificationOnce(params: {
    recipientId: string;
    eventCode: string;
    dedupKey: string;
    title: string;
    body: string;
    actionUrl: string | null;
    metadata: Record<string, unknown>;
    priority: NotificationPriority;
  }): Promise<void> {
    const existing = await this.prisma.notification.findFirst({
      where: { recipientId: params.recipientId, dedupKey: params.dedupKey },
      select: { id: true },
    });
    if (existing) return;

    try {
      await this.prisma.notification.create({
        data: {
          id: uuidv7(),
          recipientId: params.recipientId,
          eventCode: params.eventCode,
          dedupKey: params.dedupKey,
          title: params.title,
          body: params.body,
          actionUrl: params.actionUrl,
          metadata: params.metadata as Prisma.InputJsonValue,
          isRead: false,
        },
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        return;
      }
      throw err;
    }

    await this.prisma.notificationDeliveryLog
      .create({
        data: {
          recipientId: params.recipientId,
          channel: 'IN_APP',
          eventCode: params.eventCode,
          dedupKey: `${params.dedupKey}:inapp`,
          priority: params.priority,
          status: 'SENT',
          attemptCount: 1,
          sentAt: new Date(),
        },
      })
      .catch(() => undefined);
  }

  private async sendEmailWithDeliveryLog(params: {
    recipientId: string;
    recipientEmail: string;
    recipientName: string;
    eventCode: string;
    dedupKey: string;
    priority: NotificationPriority;
    subject: string;
    htmlContent: string;
    textContent: string;
    payload: Record<string, unknown>;
    attempts: number;
    maxAttempts: number;
  }): Promise<void> {
    const existingLog = await this.prisma.notificationDeliveryLog.findFirst({
      where: { channel: 'EMAIL', dedupKey: params.dedupKey },
    });
    if (existingLog && existingLog.status === 'SENT') {
      return;
    }

    const attemptCount = Math.max(1, params.attempts || 1);
    const logRow =
      existingLog ??
      (await this.prisma.notificationDeliveryLog.create({
        data: {
          recipientId: params.recipientId,
          recipientEmail: params.recipientEmail,
          channel: 'EMAIL',
          eventCode: params.eventCode,
          dedupKey: params.dedupKey,
          priority: params.priority,
          status: 'PROCESSING',
          attemptCount,
          payload: params.payload as Prisma.InputJsonValue,
        },
      }));

    try {
      const res = await this.emailProvider!.sendEmail({
        to: [{ email: params.recipientEmail, name: params.recipientName }],
        subject: params.subject,
        htmlContent: params.htmlContent,
        textContent: params.textContent,
      });

      await this.prisma.notificationDeliveryLog.update({
        where: { id: logRow.id },
        data: {
          status: 'SENT',
          attemptCount,
          providerMessageId: res.messageId,
          errorMessage: null,
          sentAt: new Date(),
        },
      });
    } catch (err) {
      const redactedMsg = redactError(err);
      const isPermanent = /invalid email|hard bounce|400|422/i.test(redactedMsg);
      const isDeadLetter = !isPermanent && attemptCount >= params.maxAttempts;
      const nextStatus = isPermanent
        ? 'FAILED_PERMANENT'
        : isDeadLetter
          ? 'DEAD_LETTER'
          : 'RETRYING';

      await this.prisma.notificationDeliveryLog.update({
        where: { id: logRow.id },
        data: {
          status: nextStatus,
          attemptCount,
          errorMessage: redactedMsg,
        },
      });

      this.logger.warn(
        `Notification email failed (${params.eventCode}, status=${nextStatus}): ${redactedMsg.slice(0, 200)}`,
      );

      if (!isPermanent) {
        throw err;
      }
    }
  }

  async listForUser(
    userId: string,
    query: { page?: number; limit?: number; is_read?: boolean },
  ): Promise<{ items: NotificationResponse[]; meta: PaginationMeta }> {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(50, Math.max(1, query.limit ?? 20));
    const skip = (page - 1) * limit;

    const where: Prisma.NotificationWhereInput = {
      recipientId: userId,
      ...(query.is_read !== undefined ? { isRead: query.is_read } : {}),
    };

    const [total, rows] = await Promise.all([
      this.prisma.notification.count({ where }),
      this.prisma.notification.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: limit,
      }),
    ]);

    return {
      items: rows.map((r) => this.serializeNotification(r)),
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  async getUnreadCount(
    userId: string,
  ): Promise<{ unread_count: number; display_badge: string }> {
    const unreadCount = await this.prisma.notification.count({
      where: { recipientId: userId, isRead: false },
    });
    return {
      unread_count: unreadCount,
      display_badge: formatUnreadBadge(unreadCount),
    };
  }

  async markRead(
    userId: string,
    notificationId: string,
  ): Promise<NotificationResponse> {
    // Anti-IDOR: strictly scope by recipientId = userId (NFR-SEC-03)
    const existing = await this.prisma.notification.findFirst({
      where: { id: notificationId, recipientId: userId },
    });
    if (!existing) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy thông báo.',
        HttpStatus.NOT_FOUND,
      );
    }

    if (existing.isRead) {
      return this.serializeNotification(existing);
    }

    const updated = await this.prisma.notification.update({
      where: { id: existing.id },
      data: { isRead: true, readAt: new Date() },
    });
    return this.serializeNotification(updated);
  }

  async markAllRead(userId: string): Promise<{ updated_count: number }> {
    const res = await this.prisma.notification.updateMany({
      where: { recipientId: userId, isRead: false },
      data: { isRead: true, readAt: new Date() },
    });
    return { updated_count: res.count };
  }

  async getPreferences(userId: string): Promise<NotificationPreferenceResponse> {
    const pref = await this.prisma.notificationPreference.findUnique({
      where: { userId },
    });
    if (!pref) {
      return {
        email_enabled: true,
        in_app_enabled: true,
        order_updates: true,
        review_replies: true,
        updated_at: new Date().toISOString(),
      };
    }
    return {
      email_enabled: pref.emailEnabled,
      in_app_enabled: pref.inAppEnabled,
      order_updates: pref.orderUpdates,
      review_replies: pref.reviewReplies,
      updated_at: pref.updatedAt.toISOString(),
    };
  }

  async updatePreferences(
    userId: string,
    input: {
      email_enabled?: boolean;
      in_app_enabled?: boolean;
      order_updates?: boolean;
      review_replies?: boolean;
    },
  ): Promise<NotificationPreferenceResponse> {
    const updated = await this.prisma.notificationPreference.upsert({
      where: { userId },
      create: {
        userId,
        emailEnabled: input.email_enabled ?? true,
        inAppEnabled: input.in_app_enabled ?? true,
        orderUpdates: input.order_updates ?? true,
        reviewReplies: input.review_replies ?? true,
      },
      update: {
        ...(input.email_enabled !== undefined
          ? { emailEnabled: input.email_enabled }
          : {}),
        ...(input.in_app_enabled !== undefined
          ? { inAppEnabled: input.in_app_enabled }
          : {}),
        ...(input.order_updates !== undefined
          ? { orderUpdates: input.order_updates }
          : {}),
        ...(input.review_replies !== undefined
          ? { reviewReplies: input.review_replies }
          : {}),
      },
    });
    return {
      email_enabled: updated.emailEnabled,
      in_app_enabled: updated.inAppEnabled,
      order_updates: updated.orderUpdates,
      review_replies: updated.reviewReplies,
      updated_at: updated.updatedAt.toISOString(),
    };
  }

  async listDeliveryLogs(
    query: {
      page?: number;
      limit?: number;
      delivery_status?: string;
      event_type?: string;
      recipient_email?: string;
    },
    actorRoles?: RoleCode[],
  ) {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 20));
    const skip = (page - 1) * limit;

    const isPrivilegedAdmin =
      !actorRoles ||
      actorRoles.includes(ROLE_CODES.ADMIN) ||
      actorRoles.includes(ROLE_CODES.SUPER_ADMIN);
    const restrictToCustomerOnly =
      !isPrivilegedAdmin && actorRoles.includes(ROLE_CODES.CS_STAFF);

    const where: Prisma.NotificationDeliveryLogWhereInput = {
      ...(query.delivery_status
        ? { status: query.delivery_status as Prisma.EnumNotificationDeliveryStatusFilter<'NotificationDeliveryLog'> }
        : {}),
      ...(query.event_type ? { eventCode: query.event_type } : {}),
      ...(query.recipient_email
        ? {
            recipientEmail: {
              contains: query.recipient_email.trim(),
              mode: 'insensitive',
            },
          }
        : {}),
      ...(restrictToCustomerOnly
        ? {
            recipient: {
              userRoles: {
                some: {
                  role: { code: ROLE_CODES.CUSTOMER },
                },
              },
            },
          }
        : {}),
    };

    const [total, rows] = await Promise.all([
      this.prisma.notificationDeliveryLog.count({ where }),
      this.prisma.notificationDeliveryLog.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: limit,
      }),
    ]);

    return {
      items: rows.map((r) => ({
        id: r.id.toString(),
        recipient_id: r.recipientId,
        recipient_email: r.recipientEmail,
        channel: r.channel,
        event_code: r.eventCode,
        dedup_key: r.dedupKey,
        priority: r.priority,
        status: r.status,
        attempt_count: r.attemptCount,
        provider_message_id: r.providerMessageId,
        error_message: r.errorMessage,
        sent_at: r.sentAt?.toISOString() ?? null,
        created_at: r.createdAt.toISOString(),
      })),
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  async retryDeadLetterLog(logId: bigint) {
    const log = await this.prisma.notificationDeliveryLog.findUnique({
      where: { id: logId },
    });
    if (!log) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy bản ghi nhật ký thông báo.',
        HttpStatus.NOT_FOUND,
      );
    }
    if (log.status !== 'DEAD_LETTER') {
      throw new BusinessException(
        'ORDER_INVALID_TRANSITION',
        'Chỉ có thể thử gửi lại bản ghi đang ở trạng thái DEAD_LETTER.',
        HttpStatus.CONFLICT,
      );
    }

    const updated = await this.prisma.notificationDeliveryLog.update({
      where: { id: log.id },
      data: {
        status: 'QUEUED',
        attemptCount: 0,
        errorMessage: null,
      },
    });

    await this.jobQueue?.enqueue({
      jobType: log.eventCode,
      dedupeKey: log.dedupKey ?? `dlq-retry:${log.id.toString()}:${Date.now()}`,
      payload: (log.payload ?? {}) as Prisma.InputJsonValue,
    });

    return {
      id: updated.id.toString(),
      status: updated.status,
      event_code: updated.eventCode,
    };
  }
}
