import { ExecutionContext, HttpStatus } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import * as jwt from 'jsonwebtoken';
import { AuthController } from '../src/auth/auth.controller';
import {
  AuthService,
  hashRefreshToken,
  MAX_FAILED_LOGINS,
  REFRESH_COOKIE_NAME,
} from '../src/auth/auth.service';
import { CartService } from '../src/cart/cart.service';
import type { AuthenticatedRequest, AuthenticatedUser } from '../src/auth/auth.types';
import { getJwtAccessSecret, JwtAuthGuard } from '../src/auth/jwt-auth.guard';
import {
  hashPassword,
  validatePasswordPolicy,
} from '../src/auth/password-policy';
import { PermissionsGuard } from '../src/auth/permissions.guard';
import {
  PERMISSIONS,
  ROLE_CODES,
  ROLE_PERMISSION_MATRIX,
  type RoleCode,
} from '../src/auth/rbac.constants';
import { AdminProductsController } from '../src/catalog/products.controller';
import { WishlistController } from '../src/catalog/wishlist.controller';
import type { WishlistService } from '../src/catalog/wishlist.service';
import type { EnqueueJobInput, JobQueue, JobRecord } from '../src/job-queue/job-queue.interface';
import type { PrismaService } from '../src/prisma/prisma.service';
import { CloudinaryStorageAdapter } from '../src/storage/cloudinary-storage.adapter';
import { UploadsController } from '../src/storage/uploads.controller';

interface StoredUser {
  id: string;
  email: string;
  passwordHash: string | null;
  fullName: string;
  avatarUrl: string | null;
  status: string;
  emailVerifiedAt: Date | null;
  tokenVersion: number;
  failedLoginCount: number;
  lockedUntil: Date | null;
  lastLoginAt: Date | null;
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

function createMockJobQueue() {
  const enqueued: EnqueueJobInput[] = [];
  const queue: JobQueue = {
    enqueue: jest.fn(async (input: EnqueueJobInput) => {
      enqueued.push(input);
      return {
        id: `job-${enqueued.length}`,
        jobType: input.jobType,
        dedupeKey: input.dedupeKey ?? null,
        payload: (input.payload ?? {}) as JobRecord['payload'],
        status: 'QUEUED' as const,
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
    }),
    registerHandler: jest.fn(),
    reclaimStaleJobs: jest.fn().mockResolvedValue(0),
    runOnce: jest.fn().mockResolvedValue(0),
  };
  return { queue, enqueued };
}

function extractTokenFromEnqueuedEmail(enqueued: EnqueueJobInput[]): string {
  const last = enqueued[enqueued.length - 1];
  const payload = last?.payload as { textContent?: string } | undefined;
  const match = payload?.textContent?.match(/token=([a-f0-9]+)/i);
  if (!match?.[1]) throw new Error('Expected verification token in email payload');
  return match[1];
}

function createInMemoryAuthPrisma() {
  const users = new Map<string, StoredUser>();
  const sessions = new Map<string, StoredSession>();
  const authTokens = new Map<string, StoredAuthToken>();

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
          fullName: data.fullName as string,
          avatarUrl: null,
          status: (data.status as string) ?? 'PENDING_VERIFICATION',
          emailVerifiedAt: null,
          tokenVersion: (data.tokenVersion as number) ?? 1,
          failedLoginCount: (data.failedLoginCount as number) ?? 0,
          lockedUntil: null,
          lastLoginAt: (data.lastLoginAt as Date) ?? null,
          deletedAt: null,
          roleCodes: [ROLE_CODES.CUSTOMER],
        };
        users.set(user.id, user);
        return Promise.resolve(user);
      }),
      update: jest.fn(({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const u = users.get(where.id);
        if (!u) throw new Error('User not found');
        if (typeof data.status === 'string') u.status = data.status;
        if ('emailVerifiedAt' in data) u.emailVerifiedAt = (data.emailVerifiedAt as Date | null) ?? null;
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
      updateMany: jest.fn(
        ({
          where,
          data,
        }: {
          where: { id?: string; userId?: string; tokenType?: string; usedAt?: null };
          data: { usedAt: Date };
        }) => {
          let count = 0;
          for (const t of authTokens.values()) {
            if (where.id && t.id !== where.id) continue;
            if (where.userId && t.userId !== where.userId) continue;
            if (where.tokenType && t.tokenType !== where.tokenType) continue;
            if ('usedAt' in where && where.usedAt === null && t.usedAt !== null) continue;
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
      update: jest.fn(({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const s = sessions.get(where.id);
        if (!s) throw new Error('Session not found');
        if (typeof data.status === 'string') s.status = data.status;
        if ('rotatedAt' in data) s.rotatedAt = (data.rotatedAt as Date | null) ?? null;
        return Promise.resolve(s);
      }),
      updateMany: jest.fn(
        ({
          where,
          data,
        }: {
          where: { id?: string; userId?: string; familyId?: string; status?: { in: string[] } };
          data: { status: string };
        }) => {
          let count = 0;
          for (const s of sessions.values()) {
            if (where.id && s.id !== where.id) continue;
            if (where.userId && s.userId !== where.userId) continue;
            if (where.familyId && s.familyId !== where.familyId) continue;
            if (where.status?.in && !where.status.in.includes(s.status)) continue;
            s.status = data.status;
            count++;
          }
          return Promise.resolve({ count });
        },
      ),
    },
    $transaction: jest.fn(),
  };

  prisma.$transaction.mockImplementation((fn: (tx: typeof prisma) => unknown) => fn(prisma));

  return {
    prisma: prisma as unknown as PrismaService,
    users,
    sessions,
    authTokens,
  };
}

function makeExecutionContext(
  req: Partial<AuthenticatedRequest>,
  handler: (...args: never[]) => unknown,
  cls: new (...args: never[]) => unknown,
): ExecutionContext {
  return {
    getHandler: () => handler,
    getClass: () => cls,
    switchToHttp: () => ({
      getRequest: () => req,
    }),
  } as unknown as ExecutionContext;
}

describe('Auth Core, Lockout (429), Refresh Rotation/Reuse, RBAC 6 Roles & Anti-IDOR (#3 + #4)', () => {
  const prevCost = process.env.BCRYPT_COST;
  const prevSecret = process.env.JWT_ACCESS_SECRET;

  beforeAll(() => {
    process.env.NODE_ENV = 'test';
    process.env.BCRYPT_COST = '4'; // fast hashing inside unit tests
    process.env.JWT_ACCESS_SECRET = 'test-only-jwt-access-secret-minimum-32-chars';
  });

  afterAll(() => {
    if (prevCost === undefined) delete process.env.BCRYPT_COST;
    else process.env.BCRYPT_COST = prevCost;
    if (prevSecret === undefined) delete process.env.JWT_ACCESS_SECRET;
    else process.env.JWT_ACCESS_SECRET = prevSecret;
  });

  describe('Password policy (docs/security_spec.md §2.2)', () => {
    it('rejects short (<10 chars), common passwords, and passwords matching email', () => {
      expect(() => validatePasswordPolicy('short123', 'user@fawn.vn')).toThrow();
      expect(() => validatePasswordPolicy('password123', 'user@fawn.vn')).toThrow();
      expect(() => validatePasswordPolicy('1234567890', 'user@fawn.vn')).toThrow();
      expect(() => validatePasswordPolicy('minhthu@fawn.vn', 'minhthu@fawn.vn')).toThrow();
      expect(() => validatePasswordPolicy('FawnSaigon1968!', 'minhthu@fawn.vn')).not.toThrow();
    });
  });

  describe('Brute-force lockout (locked_until + HTTP 429, never SUSPENDED)', () => {
    it('locks account temporarily after 5 consecutive failed logins with HTTP 429 without changing users.status', async () => {
      const { prisma, users } = createInMemoryAuthPrisma();
      const { queue, enqueued } = createMockJobQueue();
      const auth = new AuthService(prisma, queue);

      const registered = await auth.register({
        full_name: 'Nguyễn Minh Thư',
        email: 'minhthu@fawn.vn',
        password: 'FawnAtelier1968',
        accept_terms: true,
      });
      await auth.verifyEmail(extractTokenFromEnqueuedEmail(enqueued));

      // 4 failed attempts -> 401 AUTH_INVALID_CREDENTIALS
      for (let i = 1; i < MAX_FAILED_LOGINS; i++) {
        await expect(
          auth.login({ email: 'minhthu@fawn.vn', password: 'WrongPassword999' }, {}),
        ).rejects.toMatchObject({
          errorCode: 'AUTH_INVALID_CREDENTIALS',
        });
      }

      // 5th failed attempt -> HTTP 429 AUTH_BRUTE_FORCE_LOCKED & locked_until set
      await expect(
        auth.login({ email: 'minhthu@fawn.vn', password: 'WrongPassword999' }, {}),
      ).rejects.toMatchObject({
        errorCode: 'AUTH_BRUTE_FORCE_LOCKED',
        status: HttpStatus.TOO_MANY_REQUESTS,
      });

      const stored = users.get(registered.user.id)!;
      expect(stored.status).toBe('ACTIVE'); // NEVER 'SUSPENDED'
      expect(stored.failedLoginCount).toBe(MAX_FAILED_LOGINS);
      expect(stored.lockedUntil).not.toBeNull();
      expect(stored.lockedUntil!.getTime()).toBeGreaterThan(Date.now());

      // Even with the right password during lockout -> HTTP 429
      await expect(
        auth.login({ email: 'minhthu@fawn.vn', password: 'FawnAtelier1968' }, {}),
      ).rejects.toMatchObject({
        errorCode: 'AUTH_BRUTE_FORCE_LOCKED',
        status: HttpStatus.TOO_MANY_REQUESTS,
      });
    });
  });

  describe('Refresh Token Rotation, Reuse Detection & CSRF header', () => {
    it('rotates refresh token preserving family_id and revokes entire family on reuse after grace period', async () => {
      const { prisma, sessions } = createInMemoryAuthPrisma();
      const { queue, enqueued } = createMockJobQueue();
      const auth = new AuthService(prisma, queue);

      await auth.register({
        full_name: 'Trần Lan Anh',
        email: 'lananh@fawn.vn',
        password: 'FawnAtelier1968',
        accept_terms: true,
      });
      await auth.verifyEmail(extractTokenFromEnqueuedEmail(enqueued));

      const login1 = await auth.login(
        { email: 'lananh@fawn.vn', password: 'FawnAtelier1968' },
        { ipAddress: '10.0.0.1' },
      );

      const originalHash = hashRefreshToken(login1.refreshToken);
      const originalSession = Array.from(sessions.values()).find(
        (s) => s.refreshTokenHash === originalHash,
      )!;

      // Normal rotation
      const rotated = await auth.refresh(login1.refreshToken, { ipAddress: '10.0.0.1' });
      expect(rotated.refreshToken).not.toBe(login1.refreshToken);
      expect(originalSession.status).toBe('ROTATED');

      const newSession = Array.from(sessions.values()).find(
        (s) => s.refreshTokenHash === hashRefreshToken(rotated.refreshToken),
      )!;
      expect(newSession.familyId).toBe(originalSession.familyId);
      expect(newSession.status).toBe('ACTIVE');

      // Simulate replay of old rotated token after 5s grace period
      originalSession.rotatedAt = new Date(Date.now() - 10_000);

      await expect(auth.refresh(login1.refreshToken, { ipAddress: '10.0.0.99' })).rejects.toMatchObject({
        errorCode: 'AUTH_REFRESH_REUSE_DETECTED',
        status: HttpStatus.UNAUTHORIZED,
      });

      // Entire family (both old and newly minted session) must be marked COMPROMISED
      expect(originalSession.status).toBe('COMPROMISED');
      expect(newSession.status).toBe('COMPROMISED');

      // Trying to use the newer token from the compromised family is also rejected
      await expect(auth.refresh(rotated.refreshToken, {})).rejects.toMatchObject({
        errorCode: 'AUTH_TOKEN_INVALID',
        status: HttpStatus.UNAUTHORIZED,
      });
    });

    it('rejects POST /auth/refresh without X-Requested-With CSRF header (403)', async () => {
      const { prisma } = createInMemoryAuthPrisma();
      const { queue } = createMockJobQueue();
      const mockCart = { mergeGuestCartToUser: jest.fn().mockResolvedValue({ merged: false, merged_items_count: 0, cart: { cart_id: null, anonymous_session_id: null, items: [], applied_coupons: [], coupon_messages: [], summary: { selected_items_count:0, selected_total_qty:0, subtotal:0, product_discount:0, shipping_discount:0, estimated_total:0, has_blocking_issues:false, has_price_changes:false } }, warnings: [] }) } as unknown as CartService;
    const controller = new AuthController(new AuthService(prisma, queue), mockCart);

      const req = {
        headers: {},
        cookies: { [REFRESH_COOKIE_NAME]: 'some-token' },
      } as unknown as AuthenticatedRequest;
      const res = {
        cookie: jest.fn(),
        clearCookie: jest.fn(),
      };

      await expect(controller.refresh(req, res as never)).rejects.toMatchObject({
        errorCode: 'AUTH_FORBIDDEN',
        status: HttpStatus.FORBIDDEN,
      });
    });
  });

  describe('Logout & Logout-All immediate token revocation', () => {
    it('logoutAll increments token_version and JwtAuthGuard immediately rejects old access token', async () => {
      const { prisma, users } = createInMemoryAuthPrisma();
      const { queue, enqueued } = createMockJobQueue();
      const auth = new AuthService(prisma, queue);
      const jwtGuard = new JwtAuthGuard(prisma);

      await auth.register({
        full_name: 'Phạm Hải Đăng',
        email: 'haidang@fawn.vn',
        password: 'FawnAtelier1968',
        accept_terms: true,
      });
      await auth.verifyEmail(extractTokenFromEnqueuedEmail(enqueued));

      const session = await auth.login(
        { email: 'haidang@fawn.vn', password: 'FawnAtelier1968' },
        {},
      );

      // Valid before logout-all
      const reqBefore = {
        headers: { authorization: `Bearer ${session.accessToken}` },
      } as AuthenticatedRequest;
      await expect(
        jwtGuard.canActivate(makeExecutionContext(reqBefore, () => {}, AuthController)),
      ).resolves.toBe(true);

      // Call logout-all
      await auth.logoutAll(reqBefore.user!);
      expect(users.get(session.user.id)!.tokenVersion).toBe(2);

      // Old (unexpired) access token must be rejected immediately
      const reqAfter = {
        headers: { authorization: `Bearer ${session.accessToken}` },
      } as AuthenticatedRequest;
      await expect(
        jwtGuard.canActivate(makeExecutionContext(reqAfter, () => {}, AuthController)),
      ).rejects.toMatchObject({
        errorCode: 'AUTH_TOKEN_INVALID',
        status: HttpStatus.UNAUTHORIZED,
      });
    });
  });

  describe('RBAC 6 Roles Matrix & @RequirePermissions() Guard', () => {
    const reflector = new Reflector();
    const permGuard = new PermissionsGuard(reflector);

    function userWithRole(role: RoleCode): AuthenticatedUser {
      return {
        id: `user-${role}`,
        email: `${role.toLowerCase()}@fawn.vn`,
        fullName: role,
        avatarUrl: null,
        roles: [role],
        permissions: ROLE_PERMISSION_MATRIX[role],
        sessionId: 'sess-1',
        tokenVersion: 1,
      };
    }

    it('blocks unauthenticated (401) and CUSTOMER (403) on /admin/products', async () => {
      const { prisma } = createInMemoryAuthPrisma();
      const jwtGuard = new JwtAuthGuard(prisma);

      // Unauthenticated -> 401
      await expect(
        jwtGuard.canActivate(
          makeExecutionContext({ headers: {} }, AdminProductsController.prototype.list, AdminProductsController),
        ),
      ).rejects.toMatchObject({ status: HttpStatus.UNAUTHORIZED });

      // CUSTOMER -> 403 on catalog.read
      expect(() =>
        permGuard.canActivate(
          makeExecutionContext(
            { user: userWithRole(ROLE_CODES.CUSTOMER) },
            AdminProductsController.prototype.list,
            AdminProductsController,
          ),
        ),
      ).toThrow();
    });

    it('enforces granular permissions across ORDER_STAFF, WAREHOUSE_MANAGER, ADMIN, and SUPER_ADMIN', () => {
      for (const role of [ROLE_CODES.ORDER_STAFF, ROLE_CODES.WAREHOUSE_MANAGER, ROLE_CODES.CS_STAFF]) {
        expect(
          permGuard.canActivate(
            makeExecutionContext(
              { user: userWithRole(role) },
              AdminProductsController.prototype.list,
              AdminProductsController,
            ),
          ),
        ).toBe(true);

        expect(() =>
          permGuard.canActivate(
            makeExecutionContext(
              { user: userWithRole(role) },
              AdminProductsController.prototype.create,
              AdminProductsController,
            ),
          ),
        ).toThrow();
      }

      expect(
        permGuard.canActivate(
          makeExecutionContext(
            { user: userWithRole(ROLE_CODES.ADMIN) },
            AdminProductsController.prototype.create,
            AdminProductsController,
          ),
        ),
      ).toBe(true);

      expect(() =>
        permGuard.canActivate(
          makeExecutionContext(
            { user: userWithRole(ROLE_CODES.ADMIN) },
            AdminProductsController.prototype.remove,
            AdminProductsController,
          ),
        ),
      ).toThrow();

      expect(
        permGuard.canActivate(
          makeExecutionContext(
            { user: userWithRole(ROLE_CODES.SUPER_ADMIN) },
            AdminProductsController.prototype.remove,
            AdminProductsController,
          ),
        ),
      ).toBe(true);
    });

    it('prevents CUSTOMER from signing Cloudinary uploads for products/categories folders', () => {
      const uploads = new UploadsController(new CloudinaryStorageAdapter());
      const customer = userWithRole(ROLE_CODES.CUSTOMER);

      expect(() =>
        uploads.createSignature(customer, {
          folder: 'products',
          mime_type: 'image/jpeg',
          file_size_bytes: 1024,
        }),
      ).toThrow();

      const ok = uploads.createSignature(customer, {
        folder: 'avatars',
        mime_type: 'image/jpeg',
        file_size_bytes: 1024,
      });
      expect(ok.success).toBe(true);
    });
  });

  describe('Anti-IDOR on Wishlist (ignores spoofed X-User-Id header)', () => {
    it('always scopes wishlist operations to JWT req.user.id even when X-User-Id header is spoofed', async () => {
      const { prisma, users, sessions } = createInMemoryAuthPrisma();
      const jwtGuard = new JwtAuthGuard(prisma);

      const userAId = '01950000-0000-7000-8000-00000000aaaa';
      const userBId = '01950000-0000-7000-8000-00000000bbbb';
      const sessionAId = '01950000-0000-7000-8000-000000001111';

      users.set(userAId, {
        id: userAId,
        email: 'usera@fawn.vn',
        passwordHash: await hashPassword('FawnAtelier1968'),
        fullName: 'User A',
        avatarUrl: null,
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
        tokenVersion: 1,
        failedLoginCount: 0,
        lockedUntil: null,
        lastLoginAt: null,
        deletedAt: null,
        roleCodes: [ROLE_CODES.CUSTOMER],
      });
      sessions.set(sessionAId, {
        id: sessionAId,
        userId: userAId,
        familyId: '01950000-0000-7000-8000-000000002222',
        refreshTokenHash: 'a'.repeat(64),
        status: 'ACTIVE',
        rotatedAt: null,
        ipAddress: null,
        userAgent: null,
        expiresAt: new Date(Date.now() + 3600_000),
      });

      const tokenA = jwt.sign(
        { sub: userAId, roles: [ROLE_CODES.CUSTOMER], sid: sessionAId, tv: 1 },
        getJwtAccessSecret(),
        { expiresIn: 900 },
      );

      const req = {
        headers: {
          authorization: `Bearer ${tokenA}`,
          'x-user-id': userBId,
        },
      } as unknown as AuthenticatedRequest;

      await expect(
        jwtGuard.canActivate(makeExecutionContext(req, WishlistController.prototype.list, WishlistController)),
      ).resolves.toBe(true);

      expect(req.user!.id).toBe(userAId);
      expect(req.user!.permissions).toContain(PERMISSIONS.CUSTOMER_SELF_READ);

      const mockWishlistService = {
        list: jest.fn().mockResolvedValue({ items: [], meta: { page: 1, limit: 24, total_items: 0, total_pages: 1, has_next: false, has_prev: false } }),
        add: jest.fn().mockResolvedValue({ product_id: 'prod-1', added: true }),
        remove: jest.fn().mockResolvedValue({ product_id: 'prod-1', removed: true }),
      } as unknown as WishlistService;

      const wishlistController = new WishlistController(mockWishlistService);
      await wishlistController.list(req.user!);
      await wishlistController.remove(req.user!, 'prod-1');

      expect(mockWishlistService.list).toHaveBeenCalledWith(userAId, 1, 24);
      expect(mockWishlistService.remove).toHaveBeenCalledWith(userAId, 'prod-1');
    });
  });
});
