import { HttpStatus, ValidationPipe, VersioningType } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import { Prisma } from '@prisma/client';
import * as request from 'supertest';
import { JwtAuthGuard } from '../src/auth/jwt-auth.guard';
import { PermissionsGuard } from '../src/auth/permissions.guard';
import {
  ROLE_CODES,
  ROLE_PERMISSION_MATRIX,
  type RoleCode,
} from '../src/auth/rbac.constants';
import { ProductsService } from '../src/catalog/products.service';
import { EMAIL_PROVIDER } from '../src/email/email-provider.interface';
import { MockEmailAdapter } from '../src/email/mock-email.adapter';
import { JOB_QUEUE, type EnqueueJobInput, type JobRecord } from '../src/job-queue/job-queue.interface';
import { AdminNotificationsController } from '../src/notifications/admin-notifications.controller';
import { NotificationsController } from '../src/notifications/notifications.controller';
import { NotificationsService } from '../src/notifications/notifications.service';
import { formatUnreadBadge } from '../src/notifications/notifications.types';
import { PrismaService } from '../src/prisma/prisma.service';
import { AdminReviewsController } from '../src/reviews/admin-reviews.controller';
import {
  PublicProductReviewsController,
  ReviewsController,
} from '../src/reviews/reviews.controller';
import { ReviewsService } from '../src/reviews/reviews.service';
import {
  computeAnalysisStatus,
  isWithinReviewEditWindow,
  isWithinReviewWindow,
  maskReviewerName,
} from '../src/reviews/reviews.types';
import { CloudinaryStorageAdapter } from '../src/storage/cloudinary-storage.adapter';
import { STORAGE_PROVIDER } from '../src/storage/storage-provider.interface';

const CUSTOMER_A = '01950000-0000-7000-9000-0000000000a1';
const CUSTOMER_B = '01950000-0000-7000-9000-0000000000b2';
const STAFF_CS = '01950000-0000-7000-9000-0000000000c1';
const STAFF_ADMIN = '01950000-0000-7000-9000-0000000000c2';

const PRODUCT_ID = '01950000-0000-7000-9000-000000000101';
const PRODUCT_SLUG = 'ao-khoac-blazer-linen-fawn';
const VARIANT_ID_1 = '01950000-0000-7000-9000-000000000201';
const VARIANT_ID_2 = '01950000-0000-7000-9000-000000000202';
const ORDER_DELIVERED = '01950000-0000-7000-9000-000000000301';
const ORDER_PACKING = '01950000-0000-7000-9000-000000000302';
const ORDER_EXPIRED_31D = '01950000-0000-7000-9000-000000000303';
const ORDER_DELIVERED_B = '01950000-0000-7000-9000-000000000304';

const TEST_CLOUD_NAME =
  process.env.CLOUDINARY_CLOUD_NAME?.trim() || 'fawn-local-mock';
const validReviewImageUrl = (key: string, ext = 'webp') =>
  `https://res.cloudinary.com/${TEST_CLOUD_NAME}/image/upload/${key}.${ext}`;

function makeAuthUser(id: string, role: RoleCode) {
  return {
    id,
    email: `${role.toLowerCase()}-${id.slice(-2)}@fawn.vn`,
    fullName: `Nguyễn Văn ${id.slice(-2).toUpperCase()}`,
    avatarUrl: null,
    roles: [role],
    permissions: ROLE_PERMISSION_MATRIX[role],
    sessionId: '01950000-0000-7000-9000-0000000000e1',
    tokenVersion: 1,
  };
}

interface StoredReview {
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
  moderatedBy: string | null;
  moderatedAt: Date | null;
  shopReply: string | null;
  repliedBy: string | null;
  repliedAt: Date | null;
  analysisStatus: string;
  analyzedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

interface StoredReviewImage {
  id: string;
  reviewId: string;
  objectKey: string;
  imageUrl: string;
  sortOrder: number;
  createdAt: Date;
}

interface StoredNotification {
  id: string;
  recipientId: string;
  eventCode: string;
  dedupKey: string | null;
  title: string;
  body: string;
  actionUrl: string | null;
  metadata: unknown;
  isRead: boolean;
  readAt: Date | null;
  createdAt: Date;
}

interface StoredDeliveryLog {
  id: bigint;
  recipientId: string | null;
  recipientEmail: string | null;
  channel: string;
  eventCode: string;
  dedupKey: string | null;
  priority: string;
  status: string;
  attemptCount: number;
  providerMessageId: string | null;
  errorMessage: string | null;
  payload: unknown;
  sentAt: Date | null;
  createdAt: Date;
}

describe('Issue #12 — Unit helpers (Review & Notification)', () => {
  it('computes analysis_status accurately for Phase 12 ABSA', () => {
    expect(computeAnalysisStatus(null)).toBe('SKIPPED');
    expect(computeAnalysisStatus('Đẹp lắm')).toBe('SKIPPED');
    expect(computeAnalysisStatus('Vải linen rất mát và đứng phom')).toBe('PENDING_AI');
  });

  it('masks anonymous reviewer names cleanly', () => {
    expect(maskReviewerName('Nguyễn Văn An')).toBe('N***n V***n A*');
  });

  it('validates 30-day review window and 24-hour edit window', () => {
    const now = new Date();
    expect(isWithinReviewWindow(new Date(now.getTime() - 5 * 86400_000), now)).toBe(true);
    expect(isWithinReviewWindow(new Date(now.getTime() - 31 * 86400_000), now)).toBe(false);
    expect(isWithinReviewEditWindow(new Date(now.getTime() - 2 * 3600_000), now)).toBe(true);
    expect(isWithinReviewEditWindow(new Date(now.getTime() - 25 * 3600_000), now)).toBe(false);
  });

  it('formats unread badge with 99+ cap', () => {
    expect(formatUnreadBadge(0)).toBe('0');
    expect(formatUnreadBadge(12)).toBe('12');
    expect(formatUnreadBadge(99)).toBe('99');
    expect(formatUnreadBadge(120)).toBe('99+');
  });
});

describe('Issue #12 — Verified Buyer Reviews & Notification Center (HTTP + Queue)', () => {
  let app: NestExpressApplication;
  let currentAuthUser = makeAuthUser(CUSTOMER_A, ROLE_CODES.CUSTOMER);
  let notificationsService: NotificationsService;
  let mockEmail: MockEmailAdapter;
  let enqueuedJobs: EnqueueJobInput[];
  let mockPrismaRef: ReturnType<typeof createMockPrisma>;
  let productsServiceStub: {
    lockProductForUpdate: jest.Mock;
    updateProductRatingStats: jest.Mock;
  };
  let userPrefsMap: Map<
    string,
    {
      emailEnabled: boolean;
      inAppEnabled: boolean;
      orderUpdates: boolean;
      reviewReplies: boolean;
    }
  >;

  let productState: { id: string; slug: string; name: string; avgRating: string; reviewCount: number };
  let reviewsStore: StoredReview[];
  let reviewImagesStore: StoredReviewImage[];
  let notificationsStore: StoredNotification[];
  let deliveryLogsStore: StoredDeliveryLog[];
  let nextLogId = 1n;

  const usersMap = new Map<string, { id: string; email: string; fullName: string; role: RoleCode }>([
    [CUSTOMER_A, { id: CUSTOMER_A, email: 'cust-a@fawn.vn', fullName: 'Nguyễn Minh Anh', role: ROLE_CODES.CUSTOMER }],
    [CUSTOMER_B, { id: CUSTOMER_B, email: 'cust-b@fawn.vn', fullName: 'Trần Quốc Bảo', role: ROLE_CODES.CUSTOMER }],
    [STAFF_CS, { id: STAFF_CS, email: 'cs@fawn.vn', fullName: 'CS Staff', role: ROLE_CODES.CS_STAFF }],
    [STAFF_ADMIN, { id: STAFF_ADMIN, email: 'admin@fawn.vn', fullName: 'Admin Fawn', role: ROLE_CODES.ADMIN }],
  ]);

  const now = new Date();
  const ordersStore = [
    {
      id: ORDER_DELIVERED,
      orderCode: 'ORD-20261220-AAA111',
      userId: CUSTOMER_A,
      orderStatus: 'DELIVERED',
      returnStatus: 'NONE',
      deliveredAt: new Date(now.getTime() - 3 * 86400_000),
      returnRequest: null,
      items: [
        {
          id: '01950000-0000-7000-9000-000000000401',
          productId: PRODUCT_ID,
          variantId: VARIANT_ID_1,
          productNameSnapshot: 'Áo Khoác Blazer Linen',
          variantLabelSnapshot: 'Cát / M',
          skuSnapshot: 'BLZ01-CAT-M',
          imageUrlSnapshot: '/images/look_blazer_sand.jpg',
          quantity: 1,
        },
      ],
    },
    {
      id: ORDER_PACKING,
      orderCode: 'ORD-20261226-AAA222',
      userId: CUSTOMER_A,
      orderStatus: 'PACKING',
      returnStatus: 'NONE',
      deliveredAt: null,
      returnRequest: null,
      items: [
        {
          id: '01950000-0000-7000-9000-000000000402',
          productId: PRODUCT_ID,
          variantId: VARIANT_ID_2,
          productNameSnapshot: 'Áo Khoác Blazer Linen',
          variantLabelSnapshot: 'Ngà / L',
          skuSnapshot: 'BLZ01-NGA-L',
          imageUrlSnapshot: '/images/look_blazer_sand.jpg',
          quantity: 1,
        },
      ],
    },
    {
      id: ORDER_EXPIRED_31D,
      orderCode: 'ORD-20261120-AAA333',
      userId: CUSTOMER_A,
      orderStatus: 'DELIVERED',
      returnStatus: 'NONE',
      deliveredAt: new Date(now.getTime() - 31 * 86400_000),
      returnRequest: null,
      items: [
        {
          id: '01950000-0000-7000-9000-000000000403',
          productId: PRODUCT_ID,
          variantId: VARIANT_ID_2,
          productNameSnapshot: 'Áo Khoác Blazer Linen',
          variantLabelSnapshot: 'Ngà / L',
          skuSnapshot: 'BLZ01-NGA-L',
          imageUrlSnapshot: '/images/look_blazer_sand.jpg',
          quantity: 1,
        },
      ],
    },
    {
      id: ORDER_DELIVERED_B,
      orderCode: 'ORD-20261221-BBB111',
      userId: CUSTOMER_B,
      orderStatus: 'DELIVERED',
      returnStatus: 'NONE',
      deliveredAt: new Date(now.getTime() - 2 * 86400_000),
      returnRequest: null,
      items: [
        {
          id: '01950000-0000-7000-9000-000000000404',
          productId: PRODUCT_ID,
          variantId: VARIANT_ID_1,
          productNameSnapshot: 'Áo Khoác Blazer Linen',
          variantLabelSnapshot: 'Cát / M',
          skuSnapshot: 'BLZ01-CAT-M',
          imageUrlSnapshot: '/images/look_blazer_sand.jpg',
          quantity: 1,
        },
      ],
    },
  ];

  function createMockPrisma() {
    const db: Record<string, unknown> = {
      product: {
        findFirst: jest.fn(async ({ where }: { where: { slug?: string } }) => {
          if (where.slug && where.slug !== productState.slug) return null;
          return {
            id: productState.id,
            slug: productState.slug,
            name: productState.name,
            avgRating: productState.avgRating,
            reviewCount: productState.reviewCount,
          };
        }),
        update: jest.fn(
          async ({
            data,
          }: {
            where: { id: string };
            data: { avgRating: string; reviewCount: number };
          }) => {
            productState.avgRating = data.avgRating;
            productState.reviewCount = data.reviewCount;
            return productState;
          },
        ),
      },
      order: {
        findFirst: jest.fn(async ({ where }: { where: { id?: string; userId?: string } }) => {
          return (
            ordersStore.find(
              (o) =>
                (!where.id || o.id === where.id) &&
                (!where.userId || o.userId === where.userId),
            ) ?? null
          );
        }),
        findMany: jest.fn(
          async ({
            where,
          }: {
            where: {
              userId?: string;
              deliveredAt?: { gte?: Date };
            };
          }) => {
            return ordersStore
              .filter(
                (o) =>
                  (!where.userId || o.userId === where.userId) &&
                  (o.orderStatus === 'DELIVERED' || o.orderStatus === 'COMPLETED') &&
                  (!where.deliveredAt?.gte ||
                    (o.deliveredAt !== null &&
                      o.deliveredAt.getTime() >= where.deliveredAt.gte.getTime())),
              )
              .map((o) => ({
                ...o,
                reviews: reviewsStore
                  .filter((r) => r.orderId === o.id)
                  .map((r) => ({ variantId: r.variantId })),
              }));
          },
        ),
      },
      review: {
        findFirst: jest.fn(
          async ({
            where,
          }: {
            where: {
              id?: string;
              userId?: string;
              orderId?: string;
              variantId?: string;
              deletedAt?: null;
            };
          }) => {
            const found = reviewsStore.find(
              (r) =>
                (!where.id || r.id === where.id) &&
                (!where.userId || r.userId === where.userId) &&
                (!where.orderId || r.orderId === where.orderId) &&
                (!where.variantId || r.variantId === where.variantId) &&
                (where.deletedAt === undefined || r.deletedAt === null),
            );
            if (!found) return null;
            return {
              ...found,
              product: { id: productState.id, name: productState.name, slug: productState.slug },
              images: reviewImagesStore.filter((i) => i.reviewId === found.id),
            };
          },
        ),
        findMany: jest.fn(
          async ({
            where,
          }: {
            where: { productId?: string; userId?: string; orderId?: string; status?: string };
          }) => {
            return reviewsStore
              .filter(
                (r) =>
                  (!where.productId || r.productId === where.productId) &&
                  (!where.userId || r.userId === where.userId) &&
                  (!where.orderId || r.orderId === where.orderId) &&
                  (!where.status || r.status === where.status) &&
                  r.deletedAt === null,
              )
              .map((r) => ({
                ...r,
                user: { fullName: usersMap.get(r.userId)?.fullName ?? 'Khách' },
                images: reviewImagesStore.filter((i) => i.reviewId === r.id),
              }));
          },
        ),
        count: jest.fn(async ({ where }: { where: { productId?: string; status?: string } }) => {
          return reviewsStore.filter(
            (r) =>
              (!where.productId || r.productId === where.productId) &&
              (!where.status || r.status === where.status) &&
              r.deletedAt === null,
          ).length;
        }),
        groupBy: jest.fn(async ({ where }: { where: { productId?: string } }) => {
          const map = new Map<number, number>();
          for (const r of reviewsStore) {
            if (r.productId === where.productId && r.status === 'VISIBLE' && r.deletedAt === null) {
              map.set(r.rating, (map.get(r.rating) ?? 0) + 1);
            }
          }
          return Array.from(map.entries()).map(([rating, count]) => ({
            rating,
            _count: { _all: count },
          }));
        }),
        aggregate: jest.fn(
          async ({ where }: { where: { productId: string; status: string; deletedAt: null } }) => {
            const visible = reviewsStore.filter(
              (r) =>
                r.productId === where.productId &&
                r.status === where.status &&
                r.deletedAt === null,
            );
            const count = visible.length;
            const avg =
              count === 0
                ? null
                : visible.reduce((s, r) => s + r.rating, 0) / count;
            return { _avg: { rating: avg }, _count: { _all: count } };
          },
        ),
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          const row: StoredReview = {
            id: data.id as string,
            productId: data.productId as string,
            variantId: data.variantId as string,
            orderId: data.orderId as string,
            userId: data.userId as string,
            variantLabelSnapshot: data.variantLabelSnapshot as string,
            rating: data.rating as number,
            comment: (data.comment as string | null) ?? null,
            isAnonymous: Boolean(data.isAnonymous),
            hasImages: Boolean(data.hasImages),
            editCount: (data.editCount as number) ?? 0,
            editedAt: null,
            status: (data.status as string) ?? 'VISIBLE',
            moderationReason: null,
            moderatedBy: null,
            moderatedAt: null,
            shopReply: null,
            repliedBy: null,
            repliedAt: null,
            analysisStatus: (data.analysisStatus as string) ?? 'PENDING_AI',
            analyzedAt: null,
            createdAt: new Date(),
            updatedAt: new Date(),
            deletedAt: null,
          };
          reviewsStore.push(row);
          const nestedImages = data.images as
            | { create: Array<{ id: string; objectKey: string; imageUrl: string; sortOrder: number }> }
            | undefined;
          if (nestedImages?.create) {
            for (const img of nestedImages.create) {
              reviewImagesStore.push({
                ...img,
                reviewId: row.id,
                createdAt: new Date(),
              });
            }
          }
          return {
            ...row,
            user: { fullName: usersMap.get(row.userId)?.fullName ?? 'Khách' },
            images: reviewImagesStore.filter((i) => i.reviewId === row.id),
          };
        }),
        update: jest.fn(
          async ({
            where,
            data,
          }: {
            where: { id: string };
            data: Partial<StoredReview>;
          }) => {
            const idx = reviewsStore.findIndex((r) => r.id === where.id);
            const updated: StoredReview = {
              ...reviewsStore[idx],
              ...data,
              updatedAt: new Date(),
            };
            reviewsStore[idx] = updated;
            return {
              ...updated,
              user: { fullName: usersMap.get(updated.userId)?.fullName ?? 'Khách' },
              images: reviewImagesStore.filter((i) => i.reviewId === updated.id),
            };
          },
        ),
      },
      reviewImage: {
        deleteMany: jest.fn(async ({ where }: { where: { reviewId: string } }) => {
          reviewImagesStore = reviewImagesStore.filter((i) => i.reviewId !== where.reviewId);
          return { count: 1 };
        }),
        createMany: jest.fn(
          async ({
            data,
          }: {
            data: Array<{ id: string; reviewId: string; objectKey: string; imageUrl: string; sortOrder: number }>;
          }) => {
            for (const item of data) {
              reviewImagesStore.push({ ...item, createdAt: new Date() });
            }
            return { count: data.length };
          },
        ),
      },
      user: {
        findFirst: jest.fn(async ({ where }: { where: { id?: string } }) => {
          const u = where.id ? usersMap.get(where.id) : undefined;
          if (!u) return null;
          return { ...u, notificationPref: userPrefsMap.get(u.id) ?? null };
        }),
        findMany: jest.fn(
          async ({
            where,
          }: {
            where: {
              userRoles?: { some?: { role?: { code?: string | { in: string[] } } } };
            };
          }) => {
            const codeFilter = where.userRoles?.some?.role?.code;
            const codes = Array.isArray((codeFilter as { in?: string[] })?.in)
              ? (codeFilter as { in: string[] }).in
              : typeof codeFilter === 'string'
                ? [codeFilter]
                : [];
            return Array.from(usersMap.values())
              .filter((u) => codes.includes(u.role))
              .map((u) => ({ id: u.id }));
          },
        ),
      },
      notification: {
        findFirst: jest.fn(
          async ({
            where,
          }: {
            where: { id?: string; recipientId?: string; dedupKey?: string };
          }) => {
            return (
              notificationsStore.find(
                (n) =>
                  (!where.id || n.id === where.id) &&
                  (!where.recipientId || n.recipientId === where.recipientId) &&
                  (!where.dedupKey || n.dedupKey === where.dedupKey),
              ) ?? null
            );
          },
        ),
        findMany: jest.fn(
          async ({
            where,
          }: {
            where: { recipientId?: string; isRead?: boolean };
          }) => {
            return notificationsStore.filter(
              (n) =>
                (!where.recipientId || n.recipientId === where.recipientId) &&
                (where.isRead === undefined || n.isRead === where.isRead),
            );
          },
        ),
        count: jest.fn(
          async ({
            where,
          }: {
            where: { recipientId?: string; isRead?: boolean };
          }) => {
            return notificationsStore.filter(
              (n) =>
                (!where.recipientId || n.recipientId === where.recipientId) &&
                (where.isRead === undefined || n.isRead === where.isRead),
            ).length;
          },
        ),
        create: jest.fn(async ({ data }: { data: Partial<StoredNotification> }) => {
          const row: StoredNotification = {
            id: data.id as string,
            recipientId: data.recipientId as string,
            eventCode: data.eventCode as string,
            dedupKey: data.dedupKey ?? null,
            title: data.title as string,
            body: data.body as string,
            actionUrl: data.actionUrl ?? null,
            metadata: data.metadata ?? null,
            isRead: false,
            readAt: null,
            createdAt: new Date(),
          };
          notificationsStore.push(row);
          return row;
        }),
        update: jest.fn(
          async ({
            where,
            data,
          }: {
            where: { id: string };
            data: Partial<StoredNotification>;
          }) => {
            const idx = notificationsStore.findIndex((n) => n.id === where.id);
            notificationsStore[idx] = { ...notificationsStore[idx], ...data };
            return notificationsStore[idx];
          },
        ),
        updateMany: jest.fn(
          async ({
            where,
            data,
          }: {
            where: { recipientId: string; isRead: boolean };
            data: Partial<StoredNotification>;
          }) => {
            let count = 0;
            for (const n of notificationsStore) {
              if (n.recipientId === where.recipientId && n.isRead === where.isRead) {
                Object.assign(n, data);
                count += 1;
              }
            }
            return { count };
          },
        ),
      },
      notificationDeliveryLog: {
        findUnique: jest.fn(async ({ where }: { where: { id: bigint } }) => {
          return deliveryLogsStore.find((l) => l.id === where.id) ?? null;
        }),
        findFirst: jest.fn(
          async ({ where }: { where: { channel?: string; dedupKey?: string } }) => {
            return (
              deliveryLogsStore.find(
                (l) =>
                  (!where.channel || l.channel === where.channel) &&
                  (!where.dedupKey || l.dedupKey === where.dedupKey),
              ) ?? null
            );
          },
        ),
        findMany: jest.fn(
          async ({
            where,
          }: {
            where?: {
              status?: string;
              eventCode?: string;
              recipientEmail?: { contains?: string };
              recipient?: { userRoles?: { some?: { role?: { code?: string } } } };
            };
          }) => {
            const roleCode = where?.recipient?.userRoles?.some?.role?.code;
            return deliveryLogsStore.filter((l) => {
              if (where?.status && l.status !== where.status) return false;
              if (where?.eventCode && l.eventCode !== where.eventCode) return false;
              if (
                where?.recipientEmail?.contains &&
                !(l.recipientEmail ?? '')
                  .toLowerCase()
                  .includes(where.recipientEmail.contains.toLowerCase())
              ) {
                return false;
              }
              if (roleCode) {
                const u = l.recipientId ? usersMap.get(l.recipientId) : undefined;
                if (!u || u.role !== roleCode) return false;
              }
              return true;
            });
          },
        ),
        count: jest.fn(
          async ({
            where,
          }: {
            where?: {
              status?: string;
              eventCode?: string;
              recipientEmail?: { contains?: string };
              recipient?: { userRoles?: { some?: { role?: { code?: string } } } };
            };
          }) => {
            const roleCode = where?.recipient?.userRoles?.some?.role?.code;
            return deliveryLogsStore.filter((l) => {
              if (where?.status && l.status !== where.status) return false;
              if (where?.eventCode && l.eventCode !== where.eventCode) return false;
              if (
                where?.recipientEmail?.contains &&
                !(l.recipientEmail ?? '')
                  .toLowerCase()
                  .includes(where.recipientEmail.contains.toLowerCase())
              ) {
                return false;
              }
              if (roleCode) {
                const u = l.recipientId ? usersMap.get(l.recipientId) : undefined;
                if (!u || u.role !== roleCode) return false;
              }
              return true;
            }).length;
          },
        ),
        create: jest.fn(async ({ data }: { data: Partial<StoredDeliveryLog> }) => {
          const row: StoredDeliveryLog = {
            id: nextLogId++,
            recipientId: data.recipientId ?? null,
            recipientEmail: data.recipientEmail ?? null,
            channel: data.channel as string,
            eventCode: data.eventCode as string,
            dedupKey: data.dedupKey ?? null,
            priority: (data.priority as string) ?? 'NORMAL',
            status: (data.status as string) ?? 'QUEUED',
            attemptCount: data.attemptCount ?? 0,
            providerMessageId: data.providerMessageId ?? null,
            errorMessage: data.errorMessage ?? null,
            payload: data.payload ?? null,
            sentAt: data.sentAt ?? null,
            createdAt: new Date(),
          };
          deliveryLogsStore.push(row);
          return row;
        }),
        update: jest.fn(
          async ({
            where,
            data,
          }: {
            where: { id: bigint };
            data: Partial<StoredDeliveryLog>;
          }) => {
            const idx = deliveryLogsStore.findIndex((l) => l.id === where.id);
            deliveryLogsStore[idx] = { ...deliveryLogsStore[idx], ...data };
            return deliveryLogsStore[idx];
          },
        ),
      },
      notificationPreference: {
        findUnique: jest.fn(async () => null),
        upsert: jest.fn(async ({ create }: { create: Record<string, unknown> }) => ({
          ...create,
          updatedAt: new Date(),
        })),
      },
      $transaction: jest.fn(async <T>(fn: (tx: unknown) => Promise<T>) => fn(db)),
    };
    return db;
  }

  beforeEach(async () => {
    productState = {
      id: PRODUCT_ID,
      slug: PRODUCT_SLUG,
      name: 'Áo Khoác Blazer Linen',
      avgRating: '0.00',
      reviewCount: 0,
    };
    reviewsStore = [];
    reviewImagesStore = [];
    notificationsStore = [];
    deliveryLogsStore = [];
    enqueuedJobs = [];
    userPrefsMap = new Map();
    nextLogId = 1n;
    currentAuthUser = makeAuthUser(CUSTOMER_A, ROLE_CODES.CUSTOMER);
    mockEmail = new MockEmailAdapter();

    const mockPrisma = createMockPrisma();
    mockPrismaRef = mockPrisma;
    productsServiceStub = {
      lockProductForUpdate: jest.fn(async () => undefined),
      updateProductRatingStats: jest.fn(
        async (
          productId: string,
          stats: { avgRating: number; reviewCount: number },
          tx?: unknown,
        ) => {
          const client = (tx ?? mockPrisma) as ReturnType<typeof createMockPrisma>;
          const reviewCount = Math.max(0, Math.trunc(stats.reviewCount));
          const avgRating =
            reviewCount === 0
              ? 0
              : Math.round(Number(stats.avgRating) * 100) / 100;
          await (
            client.product as {
              update: (args: {
                where: { id: string };
                data: { avgRating: string; reviewCount: number };
              }) => Promise<unknown>;
            }
          ).update({
            where: { id: productId },
            data: { avgRating: avgRating.toFixed(2), reviewCount },
          });
          return { avgRating, reviewCount };
        },
      ),
    };

    const mockQueue = {
      enqueue: jest.fn(async (input: EnqueueJobInput) => {
        enqueuedJobs.push(input);
        return {
          id: '01950000-0000-7000-9000-000000000999',
          jobType: input.jobType,
          dedupeKey: input.dedupeKey ?? null,
          payload: input.payload ?? {},
          status: 'QUEUED',
          priority: input.priority ?? 5,
          attempts: 0,
          maxAttempts: input.maxAttempts ?? 5,
          runAt: new Date(),
          lockedAt: null,
          lockedBy: null,
          lastError: null,
          completedAt: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        } as JobRecord;
      }),
      registerHandler: jest.fn(),
      reclaimStaleJobs: jest.fn(async () => 0),
      runOnce: jest.fn(async () => 0),
    };

    const moduleRef = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 1000 }])],
      controllers: [
        PublicProductReviewsController,
        ReviewsController,
        AdminReviewsController,
        NotificationsController,
        AdminNotificationsController,
      ],
      providers: [
        ReviewsService,
        NotificationsService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: ProductsService, useValue: productsServiceStub },
        { provide: STORAGE_PROVIDER, useClass: CloudinaryStorageAdapter },
        { provide: JOB_QUEUE, useValue: mockQueue },
        { provide: EMAIL_PROVIDER, useValue: mockEmail },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (ctx: {
          switchToHttp: () => { getRequest: () => { user?: unknown } };
        }) => {
          ctx.switchToHttp().getRequest().user = currentAuthUser;
          return true;
        },
      })
      .overrideGuard(PermissionsGuard)
      .useClass(PermissionsGuard)
      .compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    app.setGlobalPrefix('api');
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();

    notificationsService = moduleRef.get(NotificationsService);
  });

  afterEach(async () => {
    await app.close();
  });

  it('blocks non-buyer or non-DELIVERED order with 403 REVIEW_NOT_VERIFIED_BUYER', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/reviews')
      .send({
        order_id: ORDER_PACKING,
        sku_id: VARIANT_ID_2,
        rating: 5,
        comment: 'Chưa nhận hàng mà vẫn thử đánh giá',
      })
      .expect(HttpStatus.FORBIDDEN);

    expect(res.body.error.code).toBe('REVIEW_NOT_VERIFIED_BUYER');

    // Customer B cannot review Customer A's delivered order
    currentAuthUser = makeAuthUser(CUSTOMER_B, ROLE_CODES.CUSTOMER);
    const resB = await request(app.getHttpServer())
      .post('/api/v1/reviews')
      .send({
        order_id: ORDER_DELIVERED,
        sku_id: VARIANT_ID_1,
        rating: 5,
      })
      .expect(HttpStatus.FORBIDDEN);
    expect(resB.body.error.code).toBe('REVIEW_NOT_VERIFIED_BUYER');
  });

  it('blocks review after 30-day delivery window with 400 REVIEW_WINDOW_EXPIRED', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/reviews')
      .send({
        order_id: ORDER_EXPIRED_31D,
        sku_id: VARIANT_ID_2,
        rating: 4,
      })
      .expect(HttpStatus.BAD_REQUEST);

    expect(res.body.error.code).toBe('REVIEW_WINDOW_EXPIRED');
  });

  it('rejects .svg or foreign-cloud image URLs on review creation', async () => {
    const badSvg = await request(app.getHttpServer())
      .post('/api/v1/reviews')
      .send({
        order_id: ORDER_DELIVERED,
        sku_id: VARIANT_ID_1,
        rating: 5,
        media: [
          {
            object_key: 'fawn/reviews/evil',
            image_url: `https://res.cloudinary.com/${TEST_CLOUD_NAME}/image/upload/fawn/reviews/evil.svg`,
          },
        ],
      })
      .expect(HttpStatus.BAD_REQUEST);
    expect(badSvg.body.error.code).toBe('VALIDATION_ERROR');

    const badCloud = await request(app.getHttpServer())
      .post('/api/v1/reviews')
      .send({
        order_id: ORDER_DELIVERED,
        sku_id: VARIANT_ID_1,
        rating: 5,
        media: [
          {
            object_key: 'fawn/reviews/pic1',
            image_url: 'https://res.cloudinary.com/attacker-cloud/image/upload/fawn/reviews/pic1.webp',
          },
        ],
      })
      .expect(HttpStatus.BAD_REQUEST);
    expect(badCloud.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('creates verified review, blocks duplicate 1/SKU/order, allows 1 edit in 24h, blocks 2nd edit & >24h edit, and syncs rating on moderation', async () => {
    const objKey = 'fawn/reviews/img-01';
    const createdRes = await request(app.getHttpServer())
      .post('/api/v1/reviews')
      .send({
        order_id: ORDER_DELIVERED,
        sku_id: VARIANT_ID_1,
        rating: 4,
        comment: 'Vải linen rất mát, đường may tinh tế, mặc chuẩn phom.',
        media: [{ object_key: objKey, image_url: validReviewImageUrl(objKey, 'webp') }],
      })
      .expect(HttpStatus.CREATED);

    const reviewId = createdRes.body.data.id as string;
    expect(createdRes.body.data.analysis_status).toBe('PENDING_AI');
    expect(createdRes.body.data.verified_buyer).toBe(true);
    expect(productState.reviewCount).toBe(1);
    expect(productState.avgRating).toBe('4.00');

    // Duplicate 1/SKU/Order blocked with 409
    const dupRes = await request(app.getHttpServer())
      .post('/api/v1/reviews')
      .send({
        order_id: ORDER_DELIVERED,
        sku_id: VARIANT_ID_1,
        rating: 5,
      })
      .expect(HttpStatus.CONFLICT);
    expect(dupRes.body.error.code).toBe('REVIEW_ALREADY_EXISTS');

    // 1st edit within 24h succeeds & recalculates avg_rating
    const edit1 = await request(app.getHttpServer())
      .patch(`/api/v1/reviews/${reviewId}`)
      .send({
        rating: 5,
        comment: 'Cập nhật lại: mặc giặt xong vẫn giữ phom cực kỳ đẹp.',
      })
      .expect(HttpStatus.OK);
    expect(edit1.body.data.edit_count).toBe(1);
    expect(edit1.body.data.edited_at).toBeTruthy();
    expect(productState.avgRating).toBe('5.00');

    // 2nd edit blocked with 403
    const edit2 = await request(app.getHttpServer())
      .patch(`/api/v1/reviews/${reviewId}`)
      .send({ rating: 3 })
      .expect(HttpStatus.FORBIDDEN);
    expect(edit2.body.error.code).toBe('REVIEW_EDIT_NOT_ALLOWED');

    // Customer B creates 1-star review -> avg_rating becomes 3.00
    currentAuthUser = makeAuthUser(CUSTOMER_B, ROLE_CODES.CUSTOMER);
    const revBRes = await request(app.getHttpServer())
      .post('/api/v1/reviews')
      .send({
        order_id: ORDER_DELIVERED_B,
        sku_id: VARIANT_ID_1,
        rating: 1,
        comment: 'Nội dung test quá 24 giờ và kiểm duyệt.',
      })
      .expect(HttpStatus.CREATED);
    const revBId = revBRes.body.data.id as string;
    expect(productState.reviewCount).toBe(2);
    expect(productState.avgRating).toBe('3.00');

    // Age Customer B's review past 24h -> edit blocked
    const storedB = reviewsStore.find((r) => r.id === revBId)!;
    storedB.createdAt = new Date(Date.now() - 25 * 3600_000);
    await request(app.getHttpServer())
      .patch(`/api/v1/reviews/${revBId}`)
      .send({ rating: 5 })
      .expect(HttpStatus.FORBIDDEN);

    // CS_STAFF hides Customer B's 1-star review -> avg_rating returns to 5.00 atomically
    currentAuthUser = makeAuthUser(STAFF_CS, ROLE_CODES.CS_STAFF);
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/reviews/${revBId}/moderate`)
      .send({
        status: 'HIDDEN',
        moderation_reason: 'Đánh giá chứa nội dung spam không liên quan sản phẩm.',
      })
      .expect(HttpStatus.OK);
    expect(productState.reviewCount).toBe(1);
    expect(productState.avgRating).toBe('5.00');

    // CS_STAFF replies to Customer A's review -> enqueues review.shop_replied
    await request(app.getHttpServer())
      .post(`/api/v1/admin/reviews/${reviewId}/reply`)
      .send({ reply_content: 'Fawn chân thành cảm ơn đánh giá của quý khách.' })
      .expect(HttpStatus.CREATED);
    expect(enqueuedJobs.some((j) => j.jobType === 'review.shop_replied')).toBe(true);
  });

  it('processes notification jobs with dedup_key and enforces anti-IDOR + ParseUUIDPipe on notification endpoints', async () => {
    const job: JobRecord = {
      id: '01950000-0000-7000-9000-000000000701',
      jobType: 'order.created',
      dedupeKey: 'order_created:ord-1',
      payload: {
        order_id: ORDER_DELIVERED,
        order_code: 'ORD-20261220-AAA111',
        user_id: CUSTOMER_A,
        payment_method: 'COD',
        grand_total: 1250000,
      },
      status: 'PROCESSING',
      priority: 5,
      attempts: 1,
      maxAttempts: 5,
      runAt: new Date(),
      lockedAt: new Date(),
      lockedBy: 'test-worker',
      lastError: null,
      completedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    // Process twice with same dedupeKey -> must send only 1 email & create 1 in-app notification
    await notificationsService.processEventJob(job);
    await notificationsService.processEventJob(job);

    expect(notificationsStore.filter((n) => n.recipientId === CUSTOMER_A)).toHaveLength(1);
    expect(mockEmail.getSentMessages()).toHaveLength(1);

    const notifId = notificationsStore[0].id;

    // Customer A sees unread_count = 1
    currentAuthUser = makeAuthUser(CUSTOMER_A, ROLE_CODES.CUSTOMER);
    const countRes = await request(app.getHttpServer())
      .get('/api/v1/notifications/unread-count')
      .expect(HttpStatus.OK);
    expect(countRes.body.data.unread_count).toBe(1);

    // Anti-IDOR: Customer B cannot read/mark Customer A's notification (404)
    currentAuthUser = makeAuthUser(CUSTOMER_B, ROLE_CODES.CUSTOMER);
    await request(app.getHttpServer())
      .patch(`/api/v1/notifications/${notifId}/read`)
      .expect(HttpStatus.NOT_FOUND);
    expect(notificationsStore[0].isRead).toBe(false);

    // ParseUUIDPipe rejects invalid UUID with 400
    await request(app.getHttpServer())
      .patch('/api/v1/notifications/not-a-uuid/read')
      .expect(HttpStatus.BAD_REQUEST);

    // Customer A marks as read -> unread_count becomes 0
    currentAuthUser = makeAuthUser(CUSTOMER_A, ROLE_CODES.CUSTOMER);
    await request(app.getHttpServer())
      .patch(`/api/v1/notifications/${notifId}/read`)
      .expect(HttpStatus.OK);

    const afterCount = await request(app.getHttpServer())
      .get('/api/v1/notifications/unread-count')
      .expect(HttpStatus.OK);
    expect(afterCount.body.data.unread_count).toBe(0);

    // Low-stock alert notifies ADMIN/WAREHOUSE_MANAGER in-app only (no email)
    await notificationsService.processEventJob({
      ...job,
      id: '01950000-0000-7000-9000-000000000702',
      jobType: 'inventory.low_stock_alert',
      dedupeKey: 'low-stock:wh1:var1:2026-12-27',
      payload: {
        warehouse_id: 'wh1',
        variant_id: VARIANT_ID_1,
        available_qty: 2,
        low_stock_threshold: 5,
      },
    });
    expect(notificationsStore.some((n) => n.recipientId === STAFF_ADMIN)).toBe(true);
    expect(mockEmail.getSentMessages()).toHaveLength(1); // still 1 (low stock is in-app only)
  });

  it('delivers both In-app and Email for shipment.delivered & shipment.delivery_failed even if customer disables preferences', async () => {
    // Customer A disables all preferences — mandatory transactional events must still be delivered
    userPrefsMap.set(CUSTOMER_A, {
      emailEnabled: false,
      inAppEnabled: false,
      orderUpdates: false,
      reviewReplies: false,
    });

    const baseJob: Omit<JobRecord, 'id' | 'jobType' | 'dedupeKey' | 'payload'> = {
      status: 'PROCESSING',
      priority: 5,
      attempts: 1,
      maxAttempts: 5,
      runAt: new Date(),
      lockedAt: new Date(),
      lockedBy: 'test-worker',
      lastError: null,
      completedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    await notificationsService.processEventJob({
      ...baseJob,
      id: '01950000-0000-7000-9000-000000000711',
      jobType: 'shipment.delivered',
      dedupeKey: 'shipment.delivered:ord-del-1',
      payload: {
        order_id: ORDER_DELIVERED,
        order_code: 'ORD-20261220-AAA111',
        user_id: CUSTOMER_A,
        tracking_code: 'GHN-TRACK-001',
      },
    });

    expect(
      notificationsStore.some(
        (n) => n.recipientId === CUSTOMER_A && n.eventCode === 'shipment.delivered',
      ),
    ).toBe(true);
    expect(
      mockEmail
        .getSentMessages()
        .some((m) => m.subject.includes('ORD-20261220-AAA111') && m.to[0]?.email === 'cust-a@fawn.vn'),
    ).toBe(true);

    await notificationsService.processEventJob({
      ...baseJob,
      id: '01950000-0000-7000-9000-000000000712',
      jobType: 'shipment.delivery_failed',
      dedupeKey: 'shipment.delivery_failed:ord-del-1',
      payload: {
        order_id: ORDER_DELIVERED,
        order_code: 'ORD-20261220-AAA111',
        user_id: CUSTOMER_A,
        tracking_code: 'GHN-TRACK-001',
        carrier_incident: false,
      },
    });

    expect(
      notificationsStore.some(
        (n) =>
          n.recipientId === CUSTOMER_A &&
          n.eventCode === 'shipment.delivery_failed',
      ),
    ).toBe(true);
    expect(
      notificationsStore.some(
        (n) =>
          n.recipientId === STAFF_CS &&
          n.eventCode === 'shipment.delivery_failed',
      ),
    ).toBe(true);
    expect(mockEmail.getSentMessages()).toHaveLength(2);
  });

  it('scopes CS_STAFF delivery logs to CUSTOMER only, blocks CS_STAFF DLQ retry with 403, and resets attemptCount on ADMIN retry', async () => {
    deliveryLogsStore.push(
      {
        id: nextLogId++,
        recipientId: CUSTOMER_A,
        recipientEmail: 'cust-a@fawn.vn',
        channel: 'EMAIL',
        eventCode: 'order.created',
        dedupKey: 'order.created:1',
        priority: 'NORMAL',
        status: 'DEAD_LETTER',
        attemptCount: 5,
        providerMessageId: null,
        errorMessage: 'SMTP 503',
        payload: { order_code: 'ORD-20261220-AAA111', user_id: CUSTOMER_A },
        sentAt: null,
        createdAt: new Date(),
      },
      {
        id: nextLogId++,
        recipientId: STAFF_ADMIN,
        recipientEmail: 'admin@fawn.vn',
        channel: 'IN_APP',
        eventCode: 'inventory.low_stock_alert',
        dedupKey: 'low-stock:1',
        priority: 'LOW',
        status: 'SENT',
        attemptCount: 1,
        providerMessageId: null,
        errorMessage: null,
        payload: null,
        sentAt: new Date(),
        createdAt: new Date(),
      },
    );

    const dlqId = deliveryLogsStore[0].id.toString();

    // CS_STAFF sees only CUSTOMER logs
    currentAuthUser = makeAuthUser(STAFF_CS, ROLE_CODES.CS_STAFF);
    const csLogsRes = await request(app.getHttpServer())
      .get('/api/v1/admin/notifications/delivery-logs')
      .expect(HttpStatus.OK);
    expect(csLogsRes.body.data).toHaveLength(1);
    expect(csLogsRes.body.data[0].recipient_id).toBe(CUSTOMER_A);

    // CS_STAFF is forbidden (403) from retrying DLQ
    await request(app.getHttpServer())
      .post(`/api/v1/admin/notifications/dlq/${dlqId}/retry`)
      .expect(HttpStatus.FORBIDDEN);

    // ADMIN sees all logs (both customer and staff)
    currentAuthUser = makeAuthUser(STAFF_ADMIN, ROLE_CODES.ADMIN);
    const adminLogsRes = await request(app.getHttpServer())
      .get('/api/v1/admin/notifications/delivery-logs')
      .expect(HttpStatus.OK);
    expect(adminLogsRes.body.data).toHaveLength(2);

    // ADMIN retries DLQ -> status=QUEUED, attemptCount reset to 0, job re-enqueued
    const retryRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/notifications/dlq/${dlqId}/retry`)
      .expect(HttpStatus.CREATED);
    expect(retryRes.body.data.status).toBe('QUEUED');
    expect(deliveryLogsStore[0].attemptCount).toBe(0);
    expect(deliveryLogsStore[0].errorMessage).toBeNull();
    expect(enqueuedJobs.some((j) => j.jobType === 'order.created')).toBe(true);
  });

  it('enforces RBAC on DELETE /admin/reviews/:id (CS_STAFF 403) and resets avg_rating to 0.00 when deleting last review', async () => {
    currentAuthUser = makeAuthUser(CUSTOMER_A, ROLE_CODES.CUSTOMER);
    const createdRes = await request(app.getHttpServer())
      .post('/api/v1/reviews')
      .send({
        order_id: ORDER_DELIVERED,
        sku_id: VARIANT_ID_1,
        rating: 5,
        comment: 'Sản phẩm đẹp, đường may sắc nét.',
      })
      .expect(HttpStatus.CREATED);

    const reviewId = createdRes.body.data.id as string;
    expect(productState.reviewCount).toBe(1);
    expect(productState.avgRating).toBe('5.00');
    expect(productsServiceStub.lockProductForUpdate).toHaveBeenCalledWith(
      PRODUCT_ID,
      expect.anything(),
    );

    // CS_STAFF cannot delete reviews (403)
    currentAuthUser = makeAuthUser(STAFF_CS, ROLE_CODES.CS_STAFF);
    await request(app.getHttpServer())
      .delete(`/api/v1/admin/reviews/${reviewId}`)
      .send({ moderation_reason: 'Xóa đánh giá thử nghiệm bởi CS staff.' })
      .expect(HttpStatus.FORBIDDEN);

    // ADMIN soft-deletes the last review -> avg_rating resets to 0.00 & review_count = 0
    currentAuthUser = makeAuthUser(STAFF_ADMIN, ROLE_CODES.ADMIN);
    const delRes = await request(app.getHttpServer())
      .delete(`/api/v1/admin/reviews/${reviewId}`)
      .send({
        moderation_reason: 'Đánh giá vi phạm nghiêm trọng điều khoản cộng đồng.',
      })
      .expect(HttpStatus.OK);
    expect(delRes.body.data.status).toBe('DELETED');
    expect(productState.reviewCount).toBe(0);
    expect(productState.avgRating).toBe('0.00');
  });

  it('maps Prisma P2002 race condition on duplicate review creation to 409 REVIEW_ALREADY_EXISTS', async () => {
    currentAuthUser = makeAuthUser(CUSTOMER_A, ROLE_CODES.CUSTOMER);
    (
      mockPrismaRef.review as { create: jest.Mock }
    ).create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: '5.0.0',
      }),
    );

    const res = await request(app.getHttpServer())
      .post('/api/v1/reviews')
      .send({
        order_id: ORDER_DELIVERED,
        sku_id: VARIANT_ID_1,
        rating: 5,
        comment: 'Race condition duplicate review test.',
      })
      .expect(HttpStatus.CONFLICT);

    expect(res.body.error.code).toBe('REVIEW_ALREADY_EXISTS');
  });

  it('returns only eligible unreviewed items within 30 days on GET /reviews/pending and removes item after review', async () => {
    currentAuthUser = makeAuthUser(CUSTOMER_A, ROLE_CODES.CUSTOMER);
    const beforeRes = await request(app.getHttpServer())
      .get('/api/v1/reviews/pending')
      .expect(HttpStatus.OK);

    expect(beforeRes.body.data).toHaveLength(1);
    expect(beforeRes.body.data[0].order_id).toBe(ORDER_DELIVERED);
    expect(beforeRes.body.data[0].sku_id).toBe(VARIANT_ID_1);
    expect(beforeRes.body.data[0].days_remaining).toBeGreaterThan(0);

    await request(app.getHttpServer())
      .post('/api/v1/reviews')
      .send({
        order_id: ORDER_DELIVERED,
        sku_id: VARIANT_ID_1,
        rating: 5,
        comment: 'Đánh giá xong thì không còn trong danh sách chờ.',
      })
      .expect(HttpStatus.CREATED);

    const afterRes = await request(app.getHttpServer())
      .get('/api/v1/reviews/pending')
      .expect(HttpStatus.OK);
    expect(afterRes.body.data).toHaveLength(0);
  });
});
