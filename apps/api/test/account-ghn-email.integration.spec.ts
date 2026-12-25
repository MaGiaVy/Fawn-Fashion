import { HttpStatus, ValidationPipe, VersioningType } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import * as cookieParser from 'cookie-parser';
import * as request from 'supertest';
import { AuthController } from '../src/auth/auth.controller';
import { AuthService, hashAuthToken } from '../src/auth/auth.service';
import { CartService } from '../src/cart/cart.service';
import { JwtAuthGuard } from '../src/auth/jwt-auth.guard';
import { hashPassword } from '../src/auth/password-policy';
import { PermissionsGuard } from '../src/auth/permissions.guard';
import {
  ROLE_CODES,
  ROLE_PERMISSION_MATRIX,
  type RoleCode,
} from '../src/auth/rbac.constants';
import { MockEmailAdapter } from '../src/email/mock-email.adapter';
import {
  JOB_QUEUE,
  type EnqueueJobInput,
  type JobQueue,
  type JobRecord,
} from '../src/job-queue/job-queue.interface';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  GHN_LOCATION_CLIENT,
  ShippingLocationsService,
  type GhnLocationClient,
} from '../src/shipping/ghn-locations.service';
import {
  AdminShippingLocationsController,
  ShippingLocationsController,
} from '../src/shipping/shipping-locations.controller';
import { CloudinaryStorageAdapter } from '../src/storage/cloudinary-storage.adapter';
import { STORAGE_PROVIDER } from '../src/storage/storage-provider.interface';
import { AddressesController } from '../src/users/addresses.controller';
import { AddressesService } from '../src/users/addresses.service';
import { UsersController } from '../src/users/users.controller';
import { UsersService } from '../src/users/users.service';

interface StoredUser {
  id: string;
  email: string;
  passwordHash: string | null;
  googleId: string | null;
  fullName: string;
  phone: string | null;
  avatarUrl: string | null;
  dateOfBirth: Date | null;
  gender: string | null;
  status: string;
  emailVerifiedAt: Date | null;
  tokenVersion: number;
  failedLoginCount: number;
  lockedUntil: Date | null;
  lastLoginAt: Date | null;
  createdAt: Date;
  deletedAt: Date | null;
  roleCodes: RoleCode[];
}

interface StoredSession {
  id: string;
  userId: string;
  familyId: string;
  refreshTokenHash: string;
  status: string;
  rotatedAt: Date | null;
  ipAddress: string | null;
  userAgent: string | null;
  expiresAt: Date;
  createdAt: Date;
}

interface StoredAuthToken {
  id: string;
  userId: string;
  tokenType: string;
  tokenHash: string;
  expiresAt: Date;
  usedAt: Date | null;
  createdAt: Date;
}

interface StoredProvince {
  id: number;
  name: string;
  code: string | null;
  isActive: boolean;
  syncedAt: Date;
}

interface StoredDistrict {
  id: number;
  provinceId: number;
  name: string;
  isActive: boolean;
  syncedAt: Date;
}

interface StoredWard {
  code: string;
  provinceId: number;
  districtId: number | null;
  name: string;
  isActive: boolean;
  syncedAt: Date;
}

interface StoredAddress {
  id: string;
  userId: string;
  recipientName: string;
  recipientPhone: string;
  provinceId: number;
  districtId: number | null;
  wardCode: string;
  streetAddress: string;
  addressType: string;
  isDefault: boolean;
  createdAt: Date;
  updatedAt: Date;
}

function createInMemoryIssue4Prisma() {
  const users = new Map<string, StoredUser>();
  const sessions = new Map<string, StoredSession>();
  const authTokens = new Map<string, StoredAuthToken>();
  const provinces = new Map<number, StoredProvince>([
    [202, { id: 202, name: 'TP. Hồ Chí Minh', code: 'HCM', isActive: true, syncedAt: new Date() }],
    [201, { id: 201, name: 'Hà Nội', code: 'HN', isActive: true, syncedAt: new Date() }],
  ]);
  const districts = new Map<number, StoredDistrict>([
    [1442, { id: 1442, provinceId: 202, name: 'Quận 1', isActive: true, syncedAt: new Date() }],
    [1444, { id: 1444, provinceId: 202, name: 'Quận 3', isActive: true, syncedAt: new Date() }],
    [1482, { id: 1482, provinceId: 201, name: 'Quận Hoàn Kiếm', isActive: true, syncedAt: new Date() }],
  ]);
  const wards = new Map<string, StoredWard>([
    ['20101', { code: '20101', provinceId: 202, districtId: 1442, name: 'Phường Bến Nghé', isActive: true, syncedAt: new Date() }],
    ['20102', { code: '20102', provinceId: 202, districtId: 1442, name: 'Phường Bến Thành', isActive: true, syncedAt: new Date() }],
    ['20301', { code: '20301', provinceId: 202, districtId: 1444, name: 'Phường Võ Thị Sáu', isActive: true, syncedAt: new Date() }],
    ['1A0101', { code: '1A0101', provinceId: 201, districtId: 1482, name: 'Phường Hàng Trống', isActive: true, syncedAt: new Date() }],
  ]);
  const addresses = new Map<string, StoredAddress>();

  const buildUserWithRoles = (u: StoredUser) => ({
    ...u,
    userRoles: u.roleCodes.map((code) => ({
      role: {
        code,
        rolePermissions: ROLE_PERMISSION_MATRIX[code].map((key) => ({
          permission: { key },
        })),
      },
    })),
  });

  const enrichAddress = (a: StoredAddress) => ({
    ...a,
    province: provinces.get(a.provinceId)!,
    district: a.districtId ? (districts.get(a.districtId) ?? null) : null,
    ward: wards.get(a.wardCode)!,
  });

  const prisma = {
    role: {
      findUnique: jest.fn(({ where }: { where: { code: RoleCode } }) => {
        const perms = ROLE_PERMISSION_MATRIX[where.code];
        if (!perms) return Promise.resolve(null);
        return Promise.resolve({
          id: `role-${where.code}`,
          code: where.code,
          rolePermissions: perms.map((key) => ({ permission: { key } })),
        });
      }),
    },
    user: {
      findFirst: jest.fn(({ where }: { where: { email?: string; id?: string } }) => {
        for (const u of users.values()) {
          if (u.deletedAt) continue;
          if (where.email && u.email === where.email) return Promise.resolve(buildUserWithRoles(u));
          if (where.id && u.id === where.id) return Promise.resolve(buildUserWithRoles(u));
        }
        return Promise.resolve(null);
      }),
      create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
        const user: StoredUser = {
          id: data.id as string,
          email: data.email as string,
          passwordHash: (data.passwordHash as string) ?? null,
          googleId: null,
          fullName: data.fullName as string,
          phone: null,
          avatarUrl: null,
          dateOfBirth: null,
          gender: null,
          status: (data.status as string) ?? 'PENDING_VERIFICATION',
          emailVerifiedAt: null,
          tokenVersion: (data.tokenVersion as number) ?? 1,
          failedLoginCount: 0,
          lockedUntil: null,
          lastLoginAt: null,
          createdAt: new Date(),
          deletedAt: null,
          roleCodes: [ROLE_CODES.CUSTOMER],
        };
        users.set(user.id, user);
        return Promise.resolve(user);
      }),
      update: jest.fn(({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const u = users.get(where.id);
        if (!u) throw new Error('User not found');
        if (typeof data.fullName === 'string') u.fullName = data.fullName;
        if ('phone' in data) u.phone = (data.phone as string | null) ?? null;
        if ('avatarUrl' in data) u.avatarUrl = (data.avatarUrl as string | null) ?? null;
        if ('dateOfBirth' in data) u.dateOfBirth = (data.dateOfBirth as Date | null) ?? null;
        if ('gender' in data) u.gender = (data.gender as string | null) ?? null;
        if (typeof data.status === 'string') u.status = data.status;
        if ('emailVerifiedAt' in data) u.emailVerifiedAt = (data.emailVerifiedAt as Date | null) ?? null;
        if (typeof data.passwordHash === 'string') u.passwordHash = data.passwordHash;
        if (typeof data.failedLoginCount === 'number') u.failedLoginCount = data.failedLoginCount;
        if ('lockedUntil' in data) u.lockedUntil = (data.lockedUntil as Date | null) ?? null;
        if ('lastLoginAt' in data) u.lastLoginAt = (data.lastLoginAt as Date | null) ?? null;
        if (
          data.tokenVersion &&
          typeof data.tokenVersion === 'object' &&
          'increment' in data.tokenVersion
        ) {
          u.tokenVersion += (data.tokenVersion as { increment: number }).increment;
        }
        return Promise.resolve(u);
      }),
    },
    authToken: {
      create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
        const tok: StoredAuthToken = {
          id: data.id as string,
          userId: data.userId as string,
          tokenType: data.tokenType as string,
          tokenHash: data.tokenHash as string,
          expiresAt: data.expiresAt as Date,
          usedAt: null,
          createdAt: new Date(),
        };
        authTokens.set(tok.id, tok);
        return Promise.resolve(tok);
      }),
      findUnique: jest.fn(({ where }: { where: { tokenHash?: string } }) => {
        for (const t of authTokens.values()) {
          if (where.tokenHash && t.tokenHash === where.tokenHash) {
            return Promise.resolve({ ...t, user: users.get(t.userId) ?? null });
          }
        }
        return Promise.resolve(null);
      }),
      findMany: jest.fn(
        ({
          where,
        }: {
          where: { userId?: string; tokenType?: string; createdAt?: { gte: Date } };
        }) => {
          const rows = Array.from(authTokens.values())
            .filter((t) => {
              if (where.userId && t.userId !== where.userId) return false;
              if (where.tokenType && t.tokenType !== where.tokenType) return false;
              if (where.createdAt?.gte && t.createdAt < where.createdAt.gte) return false;
              return true;
            })
            .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
          return Promise.resolve(rows);
        },
      ),
      updateMany: jest.fn(
        ({
          where,
          data,
        }: {
          where: {
            id?: string;
            userId?: string;
            tokenType?: string;
            usedAt?: null;
            expiresAt?: { gt: Date };
          };
          data: { usedAt: Date };
        }) => {
          let count = 0;
          for (const t of authTokens.values()) {
            if (where.id && t.id !== where.id) continue;
            if (where.userId && t.userId !== where.userId) continue;
            if (where.tokenType && t.tokenType !== where.tokenType) continue;
            if ('usedAt' in where && where.usedAt === null && t.usedAt !== null) continue;
            if (where.expiresAt?.gt && t.expiresAt <= where.expiresAt.gt) continue;
            t.usedAt = data.usedAt;
            count++;
          }
          return Promise.resolve({ count });
        },
      ),
    },
    userSession: {
      create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
        const s: StoredSession = {
          id: data.id as string,
          userId: data.userId as string,
          familyId: data.familyId as string,
          refreshTokenHash: data.refreshTokenHash as string,
          status: (data.status as string) ?? 'ACTIVE',
          rotatedAt: null,
          ipAddress: (data.ipAddress as string | null) ?? null,
          userAgent: (data.userAgent as string | null) ?? null,
          expiresAt: data.expiresAt as Date,
          createdAt: new Date(),
        };
        sessions.set(s.id, s);
        return Promise.resolve(s);
      }),
      findUnique: jest.fn(({ where }: { where: { id?: string; refreshTokenHash?: string } }) => {
        if (where.id) return Promise.resolve(sessions.get(where.id) ?? null);
        if (where.refreshTokenHash) {
          for (const s of sessions.values()) {
            if (s.refreshTokenHash === where.refreshTokenHash) return Promise.resolve(s);
          }
        }
        return Promise.resolve(null);
      }),
      findFirst: jest.fn(({ where }: { where: { id?: string; userId?: string } }) => {
        for (const s of sessions.values()) {
          if (where.id && s.id !== where.id) continue;
          if (where.userId && s.userId !== where.userId) continue;
          return Promise.resolve(s);
        }
        return Promise.resolve(null);
      }),
      findMany: jest.fn(
        ({
          where,
        }: {
          where: { userId?: string; status?: string; expiresAt?: { gt: Date } };
        }) => {
          const rows = Array.from(sessions.values())
            .filter((s) => {
              if (where.userId && s.userId !== where.userId) return false;
              if (where.status && s.status !== where.status) return false;
              if (where.expiresAt?.gt && s.expiresAt <= where.expiresAt.gt) return false;
              return true;
            })
            .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
          return Promise.resolve(rows);
        },
      ),
      updateMany: jest.fn(
        ({
          where,
          data,
        }: {
          where: {
            id?: string | { not: string };
            userId?: string;
            status?: { in: string[] };
          };
          data: { status: string };
        }) => {
          let count = 0;
          for (const s of sessions.values()) {
            if (typeof where.id === 'string' && s.id !== where.id) continue;
            if (
              where.id &&
              typeof where.id === 'object' &&
              'not' in where.id &&
              s.id === where.id.not
            )
              continue;
            if (where.userId && s.userId !== where.userId) continue;
            if (where.status?.in && !where.status.in.includes(s.status)) continue;
            s.status = data.status;
            count++;
          }
          return Promise.resolve({ count });
        },
      ),
    },
    shippingProvince: {
      findMany: jest.fn(({ where }: { where?: { isActive?: boolean } }) =>
        Promise.resolve(
          Array.from(provinces.values())
            .filter((p) => (where?.isActive ? p.isActive : true))
            .sort((a, b) => a.name.localeCompare(b.name)),
        ),
      ),
      findFirst: jest.fn(({ where }: { where: { id: number; isActive?: boolean } }) => {
        const p = provinces.get(where.id);
        if (!p || (where.isActive && !p.isActive)) return Promise.resolve(null);
        return Promise.resolve(p);
      }),
      upsert: jest.fn(
        ({
          where,
          create,
          update,
        }: {
          where: { id: number };
          create: StoredProvince;
          update: Partial<StoredProvince>;
        }) => {
          const existing = provinces.get(where.id);
          const next = existing ? { ...existing, ...update } : create;
          provinces.set(where.id, next);
          return Promise.resolve(next);
        },
      ),
      updateMany: jest.fn(
        ({
          where,
          data,
        }: {
          where: { id?: { notIn: number[] }; isActive?: boolean };
          data: Partial<StoredProvince>;
        }) => {
          let count = 0;
          for (const p of provinces.values()) {
            if (where.id?.notIn && where.id.notIn.includes(p.id)) continue;
            if (where.isActive !== undefined && p.isActive !== where.isActive) continue;
            Object.assign(p, data);
            count++;
          }
          return Promise.resolve({ count });
        },
      ),
    },
    shippingDistrict: {
      findMany: jest.fn(
        ({ where }: { where: { provinceId?: number; isActive?: boolean } }) =>
          Promise.resolve(
            Array.from(districts.values())
              .filter(
                (d) =>
                  (where.provinceId === undefined || d.provinceId === where.provinceId) &&
                  (where.isActive === undefined || d.isActive === where.isActive),
              )
              .sort((a, b) => a.name.localeCompare(b.name)),
          ),
      ),
      findFirst: jest.fn(
        ({ where }: { where: { id: number; provinceId?: number; isActive?: boolean } }) => {
          const d = districts.get(where.id);
          if (!d) return Promise.resolve(null);
          if (where.provinceId !== undefined && d.provinceId !== where.provinceId)
            return Promise.resolve(null);
          if (where.isActive !== undefined && d.isActive !== where.isActive)
            return Promise.resolve(null);
          return Promise.resolve(d);
        },
      ),
      upsert: jest.fn(
        ({
          where,
          create,
          update,
        }: {
          where: { id: number };
          create: StoredDistrict;
          update: Partial<StoredDistrict>;
        }) => {
          const existing = districts.get(where.id);
          const next = existing ? { ...existing, ...update } : create;
          districts.set(where.id, next);
          return Promise.resolve(next);
        },
      ),
      updateMany: jest.fn(
        ({
          where,
          data,
        }: {
          where: { id?: { notIn: number[] }; isActive?: boolean };
          data: Partial<StoredDistrict>;
        }) => {
          let count = 0;
          for (const d of districts.values()) {
            if (where.id?.notIn && where.id.notIn.includes(d.id)) continue;
            if (where.isActive !== undefined && d.isActive !== where.isActive) continue;
            Object.assign(d, data);
            count++;
          }
          return Promise.resolve({ count });
        },
      ),
    },
    shippingWard: {
      findMany: jest.fn(
        ({
          where,
        }: {
          where: { provinceId?: number; districtId?: number; isActive?: boolean };
        }) =>
          Promise.resolve(
            Array.from(wards.values())
              .filter(
                (w) =>
                  (where.provinceId === undefined || w.provinceId === where.provinceId) &&
                  (where.districtId === undefined || w.districtId === where.districtId) &&
                  (where.isActive === undefined || w.isActive === where.isActive),
              )
              .sort((a, b) => a.name.localeCompare(b.name)),
          ),
      ),
      findFirst: jest.fn(({ where }: { where: { code: string; isActive?: boolean } }) => {
        const w = wards.get(where.code);
        if (!w || (where.isActive && !w.isActive)) return Promise.resolve(null);
        return Promise.resolve(w);
      }),
      upsert: jest.fn(
        ({
          where,
          create,
          update,
        }: {
          where: { code: string };
          create: StoredWard;
          update: Partial<StoredWard>;
        }) => {
          const existing = wards.get(where.code);
          const next = existing ? { ...existing, ...update } : create;
          wards.set(where.code, next);
          return Promise.resolve(next);
        },
      ),
      updateMany: jest.fn(
        ({
          where,
          data,
        }: {
          where: { code?: { notIn: string[] }; isActive?: boolean };
          data: Partial<StoredWard>;
        }) => {
          let count = 0;
          for (const w of wards.values()) {
            if (where.code?.notIn && where.code.notIn.includes(w.code)) continue;
            if (where.isActive !== undefined && w.isActive !== where.isActive) continue;
            Object.assign(w, data);
            count++;
          }
          return Promise.resolve({ count });
        },
      ),
    },
    userAddress: {
      count: jest.fn(({ where }: { where: { userId: string } }) =>
        Promise.resolve(
          Array.from(addresses.values()).filter((a) => a.userId === where.userId).length,
        ),
      ),
      findMany: jest.fn(({ where }: { where: { userId: string } }) =>
        Promise.resolve(
          Array.from(addresses.values())
            .filter((a) => a.userId === where.userId)
            .sort((a, b) => {
              if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
              return b.updatedAt.getTime() - a.updatedAt.getTime();
            })
            .map(enrichAddress),
        ),
      ),
      findFirst: jest.fn(
        ({
          where,
        }: {
          where: { id?: string | { not: string }; userId?: string };
        }) => {
          const matched = Array.from(addresses.values())
            .filter((a) => {
              if (typeof where.id === 'string' && a.id !== where.id) return false;
              if (
                where.id &&
                typeof where.id === 'object' &&
                'not' in where.id &&
                a.id === where.id.not
              )
                return false;
              if (where.userId && a.userId !== where.userId) return false;
              return true;
            })
            .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
          return Promise.resolve(matched[0] ? enrichAddress(matched[0]) : null);
        },
      ),
      create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
        const now = new Date();
        const a: StoredAddress = {
          id: data.id as string,
          userId: data.userId as string,
          recipientName: data.recipientName as string,
          recipientPhone: data.recipientPhone as string,
          provinceId: data.provinceId as number,
          districtId: (data.districtId as number | null) ?? null,
          wardCode: data.wardCode as string,
          streetAddress: data.streetAddress as string,
          addressType: (data.addressType as string) ?? 'HOME',
          isDefault: Boolean(data.isDefault),
          createdAt: now,
          updatedAt: now,
        };
        addresses.set(a.id, a);
        return Promise.resolve(enrichAddress(a));
      }),
      update: jest.fn(
        ({
          where,
          data,
        }: {
          where: { id: string; userId?: string };
          data: Record<string, unknown>;
        }) => {
          const a = addresses.get(where.id);
          if (!a || (where.userId && a.userId !== where.userId)) {
            throw new Error('Address not found');
          }
          Object.assign(a, data, { updatedAt: new Date(Date.now() + 10) });
          return Promise.resolve(enrichAddress(a));
        },
      ),
      updateMany: jest.fn(
        ({
          where,
          data,
        }: {
          where: { userId?: string; isDefault?: boolean; id?: { not: string } };
          data: { isDefault: boolean };
        }) => {
          let count = 0;
          for (const a of addresses.values()) {
            if (where.userId && a.userId !== where.userId) continue;
            if (where.isDefault !== undefined && a.isDefault !== where.isDefault) continue;
            if (where.id?.not && a.id === where.id.not) continue;
            a.isDefault = data.isDefault;
            count++;
          }
          return Promise.resolve({ count });
        },
      ),
      delete: jest.fn(({ where }: { where: { id: string; userId?: string } }) => {
        const a = addresses.get(where.id);
        if (!a || (where.userId && a.userId !== where.userId)) {
          throw new Error('Address not found');
        }
        addresses.delete(where.id);
        return Promise.resolve(a);
      }),
    },
    $transaction: jest.fn(),
  };

  prisma.$transaction.mockImplementation((fn: (tx: typeof prisma) => unknown) =>
    fn(prisma),
  );

  return {
    prisma: prisma as unknown as PrismaService,
    users,
    sessions,
    authTokens,
    provinces,
    districts,
    wards,
    addresses,
  };
}

function extractToken(text: string): string {
  const match = text.match(/token=([a-f0-9]+)/i);
  if (!match?.[1]) throw new Error(`No token found in email text: ${text}`);
  return match[1];
}

async function createIssue4HttpApp(customGhnClient?: GhnLocationClient) {
  const store = createInMemoryIssue4Prisma();
  const mockEmail = new MockEmailAdapter();
  const queuedJobs: JobRecord[] = [];
  const handlers = new Map<string, (job: JobRecord) => Promise<void>>();

  handlers.set('email.send', async (job) => {
    await mockEmail.sendEmail(job.payload as never);
  });

  const jobQueue: JobQueue = {
    enqueue: jest.fn(async (input: EnqueueJobInput) => {
      const record: JobRecord = {
        id: `job-${queuedJobs.length + 1}`,
        jobType: input.jobType,
        dedupeKey: input.dedupeKey ?? null,
        payload: (input.payload ?? {}) as JobRecord['payload'],
        status: 'QUEUED',
        priority: input.priority ?? 5,
        attempts: 0,
        maxAttempts: input.maxAttempts ?? 5,
        runAt: input.runAt ?? new Date(),
        lockedAt: null,
        lockedBy: null,
        lastError: null,
        completedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      queuedJobs.push(record);
      // Execute registered email handler synchronously to verify end-to-end enqueue() -> EmailProvider
      const h = handlers.get(input.jobType);
      if (h) {
        await h(record);
        record.status = 'SUCCEEDED';
      }
      return record;
    }),
    registerHandler: jest.fn((t, h) => {
      handlers.set(t, h);
    }),
    reclaimStaleJobs: jest.fn().mockResolvedValue(0),
    runOnce: jest.fn().mockResolvedValue(0),
  };

  const defaultGhnClient: GhnLocationClient = {
    fetchProvinces: jest.fn().mockResolvedValue([
      { ProvinceID: 202, ProvinceName: 'TP. Hồ Chí Minh', Code: 'HCM', Status: 1 },
      { ProvinceID: 203, ProvinceName: 'Đà Nẵng', Code: 'DN', Status: 1 },
    ]),
    fetchDistricts: jest.fn().mockImplementation(async (provinceId: number) => {
      if (provinceId === 202) {
        return [{ DistrictID: 1442, ProvinceID: 202, DistrictName: 'Quận 1', Status: 1 }];
      }
      return [{ DistrictID: 1526, ProvinceID: 203, DistrictName: 'Quận Hải Châu', Status: 1 }];
    }),
    fetchWardsByProvince: jest.fn().mockImplementation(async (provinceId: number) => {
      if (provinceId === 202) {
        return [
          { WardCode: '20101', ProvinceID: 202, DistrictID: 1442, WardName: 'Phường Bến Nghé', Status: 1 },
        ];
      }
      return [
        { WardCode: '40101', ProvinceID: 203, DistrictID: 1526, WardName: 'Phường Hải Châu 1', Status: 1 },
      ];
    }),
    fetchWardsByDistrict: jest.fn().mockImplementation(async (districtId: number) => {
      if (districtId === 1442) {
        return [{ WardCode: '20101', DistrictID: 1442, WardName: 'Phường Bến Nghé', Status: 1 }];
      }
      return [{ WardCode: '40101', DistrictID: 1526, WardName: 'Phường Hải Châu 1', Status: 1 }];
    }),
  };

  const moduleRef = await Test.createTestingModule({
    imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 200 }])],
    controllers: [
      AuthController,
      UsersController,
      AddressesController,
      ShippingLocationsController,
      AdminShippingLocationsController,
    ],
    providers: [
      AuthService,
      UsersService,
      AddressesService,
      ShippingLocationsService,
      JwtAuthGuard,
      PermissionsGuard,
      { provide: APP_GUARD, useClass: ThrottlerGuard },
      { provide: PrismaService, useValue: store.prisma },
      { provide: JOB_QUEUE, useValue: jobQueue },
      { provide: CartService, useValue: { mergeGuestCartToUser: jest.fn().mockResolvedValue({ merged: false, merged_items_count: 0, cart: { cart_id: null, anonymous_session_id: null, items: [], applied_coupons: [], coupon_messages: [], summary: { selected_items_count:0, selected_total_qty:0, subtotal:0, product_discount:0, shipping_discount:0, estimated_total:0, has_blocking_issues:false, has_price_changes:false } }, warnings: [] }) } },
      { provide: STORAGE_PROVIDER, useValue: new CloudinaryStorageAdapter() },
      { provide: GHN_LOCATION_CLIENT, useValue: customGhnClient ?? defaultGhnClient },
    ],
  }).compile();

  const app = moduleRef.createNestApplication<NestExpressApplication>();
  app.set('trust proxy', 1);
  app.use(cookieParser());
  app.setGlobalPrefix('api', { exclude: ['health'] });
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  await app.init();
  return { app, ...store, mockEmail, queuedJobs, jobQueue };
}

describe('Issue #4: Email Verify/Reset, Profile/Avatar/Sessions & GHN Mode-Aware Address Book', () => {
  jest.setTimeout(15_000);
  const prevCost = process.env.BCRYPT_COST;
  const prevSecret = process.env.JWT_ACCESS_SECRET;
  const prevGhnMode = process.env.GHN_ADDRESS_MODE;

  beforeAll(() => {
    process.env.NODE_ENV = 'test';
    process.env.BCRYPT_COST = '4';
    process.env.JWT_ACCESS_SECRET = 'test-only-jwt-access-secret-minimum-32-chars';
  });

  beforeEach(() => {
    delete process.env.GHN_ADDRESS_MODE;
  });

  afterAll(() => {
    if (prevCost === undefined) delete process.env.BCRYPT_COST;
    else process.env.BCRYPT_COST = prevCost;
    if (prevSecret === undefined) delete process.env.JWT_ACCESS_SECRET;
    else process.env.JWT_ACCESS_SECRET = prevSecret;
    if (prevGhnMode === undefined) delete process.env.GHN_ADDRESS_MODE;
    else process.env.GHN_ADDRESS_MODE = prevGhnMode;
  });

  it('1) full email verification flow: register -> PENDING_VERIFICATION -> login blocked -> resend cooldown -> verify -> login succeeds & token single-use', async () => {
    const { app, authTokens, mockEmail } = await createIssue4HttpApp();
    try {
      const regRes = await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send({
          full_name: 'Nguyễn Minh Thư',
          email: 'verify.flow@fawn.vn',
          password: 'FawnAtelier1968',
          accept_terms: true,
        });

      expect(regRes.status).toBe(HttpStatus.CREATED);
      expect(regRes.body.data.requires_email_verification).toBe(true);
      expect(regRes.body.data.user.status).toBe('PENDING_VERIFICATION');
      expect(regRes.body.data.access_token).toBeUndefined();
      expect(regRes.headers['set-cookie']).toBeUndefined();

      // Email enqueued & delivered via MockEmailAdapter
      expect(mockEmail.getSentMessages()).toHaveLength(1);
      const rawToken1 = extractToken(mockEmail.getSentMessages()[0].textContent ?? '');
      // Stored token must be SHA-256 hash, never plaintext
      const storedTok1 = Array.from(authTokens.values())[0];
      expect(storedTok1.tokenHash).toBe(hashAuthToken(rawToken1));
      expect(storedTok1.tokenHash).not.toBe(rawToken1);

      // Login while PENDING_VERIFICATION -> 403 AUTH_EMAIL_NOT_VERIFIED
      const blockedLogin = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: 'verify.flow@fawn.vn', password: 'FawnAtelier1968' });
      expect(blockedLogin.status).toBe(HttpStatus.FORBIDDEN);
      expect(blockedLogin.body.error.code).toBe('AUTH_EMAIL_NOT_VERIFIED');

      // Anti-enumeration: immediate resend during 60s cooldown returns identical 200 OK as unknown email and suppresses duplicate email
      const unknownResend = await request(app.getHttpServer())
        .post('/api/v1/auth/resend-verification')
        .set('X-Forwarded-For', '203.0.113.20')
        .send({ email: 'nobody@fawn.vn' });
      expect(unknownResend.status).toBe(HttpStatus.OK);

      const cooldownRes = await request(app.getHttpServer())
        .post('/api/v1/auth/resend-verification')
        .set('X-Forwarded-For', '203.0.113.20')
        .send({ email: 'verify.flow@fawn.vn' });
      expect(cooldownRes.status).toBe(HttpStatus.OK);
      expect(cooldownRes.body.data.message).toBe(unknownResend.body.data.message);
      expect(mockEmail.getSentMessages()).toHaveLength(1);

      // Simulate 65 seconds passing -> resend succeeds and invalidates old token
      storedTok1.createdAt = new Date(Date.now() - 65_000);
      const resendOk = await request(app.getHttpServer())
        .post('/api/v1/auth/resend-verification')
        .set('X-Forwarded-For', '203.0.113.20')
        .send({ email: 'verify.flow@fawn.vn' });
      expect(resendOk.status).toBe(HttpStatus.OK);
      expect(mockEmail.getSentMessages()).toHaveLength(2);
      const rawToken2 = extractToken(mockEmail.getSentMessages()[1].textContent ?? '');

      // 4th resend within 15m from same IP triggers @Throttle(3/15m) regardless of email existence
      const throttledResend = await request(app.getHttpServer())
        .post('/api/v1/auth/resend-verification')
        .set('X-Forwarded-For', '203.0.113.20')
        .send({ email: 'nobody@fawn.vn' });
      expect(throttledResend.status).toBe(HttpStatus.TOO_MANY_REQUESTS);

      // Old token1 is now invalidated -> 400
      const oldVerify = await request(app.getHttpServer())
        .post('/api/v1/auth/verify-email')
        .send({ token: rawToken1 });
      expect(oldVerify.status).toBe(HttpStatus.BAD_REQUEST);

      // Expired token2 -> 400
      const storedTok2 = Array.from(authTokens.values()).find(
        (t) => t.tokenHash === hashAuthToken(rawToken2),
      )!;
      storedTok2.expiresAt = new Date(Date.now() - 1000);
      const expiredVerify = await request(app.getHttpServer())
        .post('/api/v1/auth/verify-email')
        .send({ token: rawToken2 });
      expect(expiredVerify.status).toBe(HttpStatus.BAD_REQUEST);

      // Restore valid expiry -> verify succeeds (does not issue session)
      storedTok2.expiresAt = new Date(Date.now() + 3600_000);
      const verifyOk = await request(app.getHttpServer())
        .post('/api/v1/auth/verify-email')
        .send({ token: rawToken2 });
      expect(verifyOk.status).toBe(HttpStatus.OK);
      expect(verifyOk.body.data.verified).toBe(true);
      expect(verifyOk.headers['set-cookie']).toBeUndefined();

      // Reusing verified token -> 400
      await request(app.getHttpServer())
        .post('/api/v1/auth/verify-email')
        .send({ token: rawToken2 })
        .expect(HttpStatus.BAD_REQUEST);

      // Now login succeeds
      const loginOk = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: 'verify.flow@fawn.vn', password: 'FawnAtelier1968' });
      expect(loginOk.status).toBe(HttpStatus.OK);
      expect(loginOk.body.data.access_token).toBeTruthy();
    } finally {
      await app.close();
    }
  });

  it('2) forgot-password (anti-enumeration) -> reset-password revokes all sessions & increments token_version + sends security alert', async () => {
    const { app, users, mockEmail } = await createIssue4HttpApp();
    try {
      const userId = '01950000-0000-7000-9100-000000000001';
      users.set(userId, {
        id: userId,
        email: 'reset.user@fawn.vn',
        passwordHash: await hashPassword('OldPassword1968'),
        googleId: null,
        fullName: 'Trần Lan Anh',
        phone: null,
        avatarUrl: null,
        dateOfBirth: null,
        gender: null,
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
        tokenVersion: 1,
        failedLoginCount: 0,
        lockedUntil: null,
        lastLoginAt: null,
        createdAt: new Date(),
        deletedAt: null,
        roleCodes: [ROLE_CODES.CUSTOMER],
      });

      // Login before reset
      const login1 = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: 'reset.user@fawn.vn', password: 'OldPassword1968' })
        .expect(HttpStatus.OK);
      const oldAccessToken = login1.body.data.access_token as string;

      // Unknown email returns exact same 200 anti-enumeration message and sends 0 emails
      const unknownForgot = await request(app.getHttpServer())
        .post('/api/v1/auth/forgot-password')
        .set('X-Forwarded-For', '203.0.113.30')
        .send({ email: 'nobody@fawn.vn' })
        .expect(HttpStatus.OK);
      expect(mockEmail.getSentMessages()).toHaveLength(0);

      // Existing ACTIVE email returns same 200 and enqueues reset email
      const knownForgot = await request(app.getHttpServer())
        .post('/api/v1/auth/forgot-password')
        .set('X-Forwarded-For', '203.0.113.30')
        .send({ email: 'reset.user@fawn.vn' })
        .expect(HttpStatus.OK);
      expect(knownForgot.body.data.message).toBe(unknownForgot.body.data.message);
      expect(mockEmail.getSentMessages()).toHaveLength(1);
      const resetToken = extractToken(mockEmail.getSentMessages()[0].textContent ?? '');

      // 3rd call succeeds, 4th call within 15m triggers @Throttle(3/15m) -> 429
      await request(app.getHttpServer())
        .post('/api/v1/auth/forgot-password')
        .set('X-Forwarded-For', '203.0.113.30')
        .send({ email: 'nobody2@fawn.vn' })
        .expect(HttpStatus.OK);
      await request(app.getHttpServer())
        .post('/api/v1/auth/forgot-password')
        .set('X-Forwarded-For', '203.0.113.30')
        .send({ email: 'nobody3@fawn.vn' })
        .expect(HttpStatus.TOO_MANY_REQUESTS);

      // Reset password succeeds
      await request(app.getHttpServer())
        .post('/api/v1/auth/reset-password')
        .send({
          token: resetToken,
          new_password: 'NewPassword2026',
          confirm_password: 'NewPassword2026',
        })
        .expect(HttpStatus.OK);

      // Security alert email sent
      expect(mockEmail.getSentMessages()).toHaveLength(2);
      expect(users.get(userId)!.tokenVersion).toBe(2);

      // Old access token immediately rejected
      await request(app.getHttpServer())
        .get('/api/v1/users/me')
        .set('Authorization', `Bearer ${oldAccessToken}`)
        .expect(HttpStatus.UNAUTHORIZED);

      // Reusing reset token fails
      await request(app.getHttpServer())
        .post('/api/v1/auth/reset-password')
        .send({
          token: resetToken,
          new_password: 'AnotherPass2026',
          confirm_password: 'AnotherPass2026',
        })
        .expect(HttpStatus.BAD_REQUEST);

      // Old password fails, new password succeeds
      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: 'reset.user@fawn.vn', password: 'OldPassword1968' })
        .expect(HttpStatus.UNAUTHORIZED);

      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: 'reset.user@fawn.vn', password: 'NewPassword2026' })
        .expect(HttpStatus.OK);
    } finally {
      await app.close();
    }
  });

  it('3) profile GET/PATCH, avatar upload signature, change-password preserves current device while revoking others, and blocks extra fields', async () => {
    const { app, users } = await createIssue4HttpApp();
    try {
      const userAId = '01950000-0000-7000-9200-000000000001';
      const userBId = '01950000-0000-7000-9200-000000000002';
      const pwHash = await hashPassword('FawnAtelier1968');

      for (const [id, email, name] of [
        [userAId, 'alice@fawn.vn', 'Alice Fawn'],
        [userBId, 'bob@fawn.vn', 'Bob Fawn'],
      ] as const) {
        users.set(id, {
          id,
          email,
          passwordHash: pwHash,
          googleId: null,
          fullName: name,
          phone: null,
          avatarUrl: null,
          dateOfBirth: null,
          gender: null,
          status: 'ACTIVE',
          emailVerifiedAt: new Date(),
          tokenVersion: 1,
          failedLoginCount: 0,
          lockedUntil: null,
          lastLoginAt: null,
          createdAt: new Date(),
          deletedAt: null,
          roleCodes: [ROLE_CODES.CUSTOMER],
        });
      }

      const dev1 = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('User-Agent', 'Safari-iPhone')
        .send({ email: 'alice@fawn.vn', password: 'FawnAtelier1968' })
        .expect(HttpStatus.OK);
      const token1 = dev1.body.data.access_token as string;

      const dev2 = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('User-Agent', 'Chrome-Desktop')
        .send({ email: 'alice@fawn.vn', password: 'FawnAtelier1968' })
        .expect(HttpStatus.OK);
      const token2 = dev2.body.data.access_token as string;

      const bobLogin = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: 'bob@fawn.vn', password: 'FawnAtelier1968' })
        .expect(HttpStatus.OK);
      const bobToken = bobLogin.body.data.access_token as string;

      // Reject forbidden extra fields (email, role, status) via ValidationPipe
      await request(app.getHttpServer())
        .patch('/api/v1/users/me')
        .set('Authorization', `Bearer ${token1}`)
        .send({ full_name: 'Alice', email: 'hacked@fawn.vn', role: 'SUPER_ADMIN' })
        .expect(HttpStatus.BAD_REQUEST);

      // Avatar upload signature
      const sigRes = await request(app.getHttpServer())
        .post('/api/v1/users/me/avatar/upload-signature')
        .set('Authorization', `Bearer ${token1}`)
        .send({ content_type: 'image/webp', file_size_bytes: 204800 })
        .expect(HttpStatus.CREATED);
      expect(sigRes.body.data.folder).toBe('fawn/avatars');

      // Reject invalid avatar folder (products instead of avatars)
      await request(app.getHttpServer())
        .patch('/api/v1/users/me')
        .set('Authorization', `Bearer ${token1}`)
        .send({
          avatar_key: 'fawn/products/hacked',
          avatar_url: `https://res.cloudinary.com/${sigRes.body.data.cloud_name}/image/upload/fawn/products/hacked`,
          avatar_mime_type: 'image/webp',
          avatar_file_size_bytes: 204800,
        })
        .expect(HttpStatus.BAD_REQUEST);

      // Reject foreign Cloudinary cloud / mismatched avatar_url / missing MIME & size
      await request(app.getHttpServer())
        .patch('/api/v1/users/me')
        .set('Authorization', `Bearer ${token1}`)
        .send({
          avatar_key: sigRes.body.data.public_id,
          avatar_url: `https://res.cloudinary.com/evil-cloud/image/upload/${sigRes.body.data.public_id}`,
          avatar_mime_type: 'image/webp',
          avatar_file_size_bytes: 204800,
        })
        .expect(HttpStatus.BAD_REQUEST);

      await request(app.getHttpServer())
        .patch('/api/v1/users/me')
        .set('Authorization', `Bearer ${token1}`)
        .send({
          avatar_key: sigRes.body.data.public_id,
          avatar_url: `https://res.cloudinary.com/${sigRes.body.data.cloud_name}/image/upload/fawn/avatars/other-file.webp`,
          avatar_mime_type: 'image/webp',
          avatar_file_size_bytes: 204800,
        })
        .expect(HttpStatus.BAD_REQUEST);

      await request(app.getHttpServer())
        .patch('/api/v1/users/me')
        .set('Authorization', `Bearer ${token1}`)
        .send({
          avatar_key: sigRes.body.data.public_id,
          avatar_url: `https://res.cloudinary.com/${sigRes.body.data.cloud_name}/image/upload/${sigRes.body.data.public_id}`,
        })
        .expect(HttpStatus.BAD_REQUEST);

      // Valid PATCH /users/me (supports Cloudinary versioned URL with extension)
      const patchRes = await request(app.getHttpServer())
        .patch('/api/v1/users/me')
        .set('Authorization', `Bearer ${token1}`)
        .send({
          full_name: 'Nguyễn Minh Thư',
          phone: '0908412680',
          date_of_birth: '1996-09-14',
          gender: 'FEMALE',
          avatar_key: sigRes.body.data.public_id,
          avatar_url: `https://res.cloudinary.com/${sigRes.body.data.cloud_name}/image/upload/v1735000000/${sigRes.body.data.public_id}.webp`,
          avatar_mime_type: 'image/webp',
          avatar_file_size_bytes: 204800,
        })
        .expect(HttpStatus.OK);

      expect(patchRes.body.data.full_name).toBe('Nguyễn Minh Thư');
      expect(patchRes.body.data.phone).toBe('0908412680');
      expect(patchRes.body.data.date_of_birth).toBe('1996-09-14');
      expect(patchRes.body.data.gender).toBe('FEMALE');
      expect(patchRes.body.data.avatar_url).toContain('fawn/avatars/');

      // Cleanly clear avatar with { avatar_url: null } alone
      const clearAvatarRes = await request(app.getHttpServer())
        .patch('/api/v1/users/me')
        .set('Authorization', `Bearer ${token1}`)
        .send({ avatar_url: null })
        .expect(HttpStatus.OK);
      expect(clearAvatarRes.body.data.avatar_url).toBeNull();

      // Anti-IDOR on sessions: Bob cannot revoke Alice's session (404)
      const aliceSessions = await request(app.getHttpServer())
        .get('/api/v1/users/me/sessions')
        .set('Authorization', `Bearer ${token1}`)
        .expect(HttpStatus.OK);
      expect(aliceSessions.body.data).toHaveLength(2);
      const aliceSessionId = aliceSessions.body.data[0].id as string;

      await request(app.getHttpServer())
        .delete(`/api/v1/users/me/sessions/${aliceSessionId}`)
        .set('Authorization', `Bearer ${bobToken}`)
        .expect(HttpStatus.NOT_FOUND);

      // Change password on Device 1 -> revokes Device 2, returns fresh token for Device 1
      const changeRes = await request(app.getHttpServer())
        .post('/api/v1/auth/change-password')
        .set('Authorization', `Bearer ${token1}`)
        .send({
          current_password: 'FawnAtelier1968',
          new_password: 'FawnFlagship2026',
          confirm_password: 'FawnFlagship2026',
        })
        .expect(HttpStatus.OK);
      const freshToken1 = changeRes.body.data.access_token as string;

      // Device 2 is kicked out immediately
      await request(app.getHttpServer())
        .get('/api/v1/users/me')
        .set('Authorization', `Bearer ${token2}`)
        .expect(HttpStatus.UNAUTHORIZED);

      // Device 1 continues smoothly with fresh token
      await request(app.getHttpServer())
        .get('/api/v1/users/me')
        .set('Authorization', `Bearer ${freshToken1}`)
        .expect(HttpStatus.OK);
    } finally {
      await app.close();
    }
  });

  it('4) GHN Master Location Sync + mode toggle (NEW_2_LEVEL default vs LEGACY_3_LEVEL) + Address Book CRUD (max 10, default invariant, anti-IDOR)', async () => {
    const { app, users, provinces, wards } = await createIssue4HttpApp();
    try {
      const pwHash = await hashPassword('FawnAtelier1968');
      const seedUser = (id: string, email: string, role: RoleCode) => {
        users.set(id, {
          id,
          email,
          passwordHash: pwHash,
          googleId: null,
          fullName: role,
          phone: null,
          avatarUrl: null,
          dateOfBirth: null,
          gender: null,
          status: 'ACTIVE',
          emailVerifiedAt: new Date(),
          tokenVersion: 1,
          failedLoginCount: 0,
          lockedUntil: null,
          lastLoginAt: null,
          createdAt: new Date(),
          deletedAt: null,
          roleCodes: [role],
        });
      };

      seedUser('01950000-0000-7000-9300-000000000001', 'admin@fawn.vn', ROLE_CODES.ADMIN);
      seedUser('01950000-0000-7000-9300-000000000002', 'custa@fawn.vn', ROLE_CODES.CUSTOMER);
      seedUser('01950000-0000-7000-9300-000000000003', 'custb@fawn.vn', ROLE_CODES.CUSTOMER);

      const loginAs = async (email: string) => {
        const res = await request(app.getHttpServer())
          .post('/api/v1/auth/login')
          .send({ email, password: 'FawnAtelier1968' })
          .expect(HttpStatus.OK);
        return res.body.data.access_token as string;
      };

      const adminToken = await loginAs('admin@fawn.vn');
      const tokenA = await loginAs('custa@fawn.vn');
      const tokenB = await loginAs('custb@fawn.vn');

      // Default mode = NEW_2_LEVEL
      const provList = await request(app.getHttpServer())
        .get('/api/v1/shipping/locations?level=province')
        .expect(HttpStatus.OK);
      expect(provList.body.data.address_mode).toBe('NEW_2_LEVEL');

      // level=district rejected in NEW_2_LEVEL
      await request(app.getHttpServer())
        .get('/api/v1/shipping/locations?level=district&province_id=202')
        .expect(HttpStatus.BAD_REQUEST);

      // level=ward by province_id works in NEW_2_LEVEL
      const wards2Level = await request(app.getHttpServer())
        .get('/api/v1/shipping/locations?level=ward&province_id=202')
        .expect(HttpStatus.OK);
      expect(wards2Level.body.data.items.length).toBeGreaterThanOrEqual(2);

      // Reject whitespace-only recipient_name / street_address
      await request(app.getHttpServer())
        .post('/api/v1/addresses')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({
          recipient_name: '   ',
          recipient_phone: '0908412680',
          province_id: 202,
          ward_code: '20101',
          street_address: '48 Đồng Khởi',
        })
        .expect(HttpStatus.BAD_REQUEST);

      await request(app.getHttpServer())
        .post('/api/v1/addresses')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({
          recipient_name: 'Nguyễn Minh Thư',
          recipient_phone: '0908412680',
          province_id: 202,
          ward_code: '20101',
          street_address: '     ',
        })
        .expect(HttpStatus.BAD_REQUEST);

      // Create 1st address in NEW_2_LEVEL (no district_id required) -> auto is_default = true
      const addr1Res = await request(app.getHttpServer())
        .post('/api/v1/addresses')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({
          recipient_name: 'Nguyễn Minh Thư',
          recipient_phone: '0908412680',
          province_id: 202,
          ward_code: '20101',
          street_address: '48 Đồng Khởi',
          address_type: 'OFFICE',
        })
        .expect(HttpStatus.CREATED);
      expect(addr1Res.body.data.is_default).toBe(true);
      expect(addr1Res.body.data.address_mode).toBe('NEW_2_LEVEL');
      const addr1Id = addr1Res.body.data.id as string;

      // Reject mismatched province/ward (Hà Nội ward 1A0101 with TP.HCM province 202)
      const badLoc = await request(app.getHttpServer())
        .post('/api/v1/addresses')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({
          recipient_name: 'Nguyễn Minh Thư',
          recipient_phone: '0908412680',
          province_id: 202,
          ward_code: '1A0101',
          street_address: '12 Hàng Trống',
        });
      expect(badLoc.status).toBe(HttpStatus.BAD_REQUEST);
      expect(badLoc.body.error.code).toBe('ADDRESS_INVALID_LOCATION');

      // Reject extra forbidden field (user_id) via ValidationPipe
      await request(app.getHttpServer())
        .post('/api/v1/addresses')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({
          recipient_name: 'Nguyễn Minh Thư',
          recipient_phone: '0908412680',
          province_id: 202,
          ward_code: '20101',
          street_address: '48 Đồng Khởi',
          user_id: '01950000-0000-7000-9300-000000000003',
        })
        .expect(HttpStatus.BAD_REQUEST);

      // Anti-IDOR: Customer B cannot update, set default, or delete Customer A's address (404)
      await request(app.getHttpServer())
        .patch(`/api/v1/addresses/${addr1Id}`)
        .set('Authorization', `Bearer ${tokenB}`)
        .send({ street_address: 'Hacked Street 99' })
        .expect(HttpStatus.NOT_FOUND);

      await request(app.getHttpServer())
        .patch(`/api/v1/addresses/${addr1Id}/default`)
        .set('Authorization', `Bearer ${tokenB}`)
        .expect(HttpStatus.NOT_FOUND);

      await request(app.getHttpServer())
        .delete(`/api/v1/addresses/${addr1Id}`)
        .set('Authorization', `Bearer ${tokenB}`)
        .expect(HttpStatus.NOT_FOUND);

      // Toggle to LEGACY_3_LEVEL: requires district_id & matches hierarchy
      process.env.GHN_ADDRESS_MODE = 'LEGACY_3_LEVEL';
      const distList = await request(app.getHttpServer())
        .get('/api/v1/shipping/locations?level=district&province_id=202')
        .expect(HttpStatus.OK);
      expect(distList.body.data.address_mode).toBe('LEGACY_3_LEVEL');
      expect(distList.body.data.items.length).toBeGreaterThanOrEqual(2);

      // Missing district_id in LEGACY_3_LEVEL -> 400 ADDRESS_INVALID_LOCATION
      const missingDist = await request(app.getHttpServer())
        .post('/api/v1/addresses')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({
          recipient_name: 'Nguyễn Minh Thư',
          recipient_phone: '0908412680',
          province_id: 202,
          ward_code: '20102',
          street_address: '24 Nguyễn Văn Tráng',
        });
      expect(missingDist.status).toBe(HttpStatus.BAD_REQUEST);
      expect(missingDist.body.error.code).toBe('ADDRESS_INVALID_LOCATION');

      // Valid 3-level address with is_default=true replaces addr1 as default
      const addr2Res = await request(app.getHttpServer())
        .post('/api/v1/addresses')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({
          recipient_name: 'Nguyễn Minh Thư',
          recipient_phone: '0908412680',
          province_id: 202,
          district_id: 1442,
          ward_code: '20102',
          street_address: '24 Nguyễn Văn Tráng',
          is_default: true,
        })
        .expect(HttpStatus.CREATED);
      const addr2Id = addr2Res.body.data.id as string;
      expect(addr2Res.body.data.is_default).toBe(true);

      // List confirms only 1 default address
      const listAfter2 = await request(app.getHttpServer())
        .get('/api/v1/addresses')
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(HttpStatus.OK);
      expect(
        listAfter2.body.data.items.filter((a: { is_default: boolean }) => a.is_default),
      ).toHaveLength(1);

      // Deleting default address auto-promotes remaining address to default
      const delRes = await request(app.getHttpServer())
        .delete(`/api/v1/addresses/${addr2Id}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(HttpStatus.OK);
      expect(delRes.body.data.promoted_default_id).toBe(addr1Id);

      // Enforce max 10 addresses per customer (currently has 1 -> create 9 more -> 11th rejected)
      process.env.GHN_ADDRESS_MODE = 'NEW_2_LEVEL';
      for (let i = 2; i <= 10; i++) {
        await request(app.getHttpServer())
          .post('/api/v1/addresses')
          .set('Authorization', `Bearer ${tokenA}`)
          .send({
            recipient_name: `Người nhận ${i}`,
            recipient_phone: '0908412680',
            province_id: 202,
            ward_code: '20101',
            street_address: `${i} Lê Lợi, Sài Gòn`,
          })
          .expect(HttpStatus.CREATED);
      }

      const eleventh = await request(app.getHttpServer())
        .post('/api/v1/addresses')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({
          recipient_name: 'Người nhận 11',
          recipient_phone: '0908412680',
          province_id: 202,
          ward_code: '20101',
          street_address: '11 Lê Lợi, Sài Gòn',
        });
      expect(eleventh.status).toBe(HttpStatus.BAD_REQUEST);
      expect(eleventh.body.error.code).toBe('ADDRESS_LIMIT_EXCEEDED');

      // Admin GHN Location Sync: CUSTOMER forbidden (403), ADMIN succeeds (200), soft-deactivates removed province 201
      await request(app.getHttpServer())
        .post('/api/v1/admin/shipping/locations/sync')
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(HttpStatus.FORBIDDEN);

      const syncRes = await request(app.getHttpServer())
        .post('/api/v1/admin/shipping/locations/sync')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(HttpStatus.OK);
      expect(syncRes.body.data.mode).toBe('NEW_2_LEVEL');
      expect(syncRes.body.data.provinces_synced).toBe(2);
      expect(syncRes.body.data.wards_synced).toBe(2);
      // Province 201 was not in sync payload -> soft-deactivated, NOT hard-deleted (BR-08-09)
      expect(provinces.get(201)?.isActive).toBe(false);
      expect(provinces.get(203)?.isActive).toBe(true);
      // NEW_2_LEVEL sync must persist districtId = null so fk_shipping_wards_district never fails on Postgres
      expect(wards.get('40101')?.districtId).toBeNull();
      expect(wards.get('20101')?.districtId).toBeNull();
    } finally {
      await app.close();
    }
  });
});
