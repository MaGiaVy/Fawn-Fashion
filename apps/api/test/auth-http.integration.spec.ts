import {
  HttpStatus,
  Logger,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import * as cookieParser from 'cookie-parser';
import * as request from 'supertest';
import { AuthController, UsersMeController } from '../src/auth/auth.controller';
import {
  AuthService,
  hashRefreshToken,
  REFRESH_COOKIE_NAME,
} from '../src/auth/auth.service';
import { getJwtAccessSecret, JwtAuthGuard } from '../src/auth/jwt-auth.guard';
import { hashPassword } from '../src/auth/password-policy';
import { PermissionsGuard } from '../src/auth/permissions.guard';
import {
  ROLE_CODES,
  ROLE_PERMISSION_MATRIX,
  type RoleCode,
} from '../src/auth/rbac.constants';
import {
  AdminAttributesController,
  AdminBrandsController,
  AdminSizeGuidesController,
} from '../src/catalog/attributes.controller';
import { AttributesService } from '../src/catalog/attributes.service';
import { AdminCategoriesController } from '../src/catalog/categories.controller';
import { CategoriesService } from '../src/catalog/categories.service';
import { WishlistController } from '../src/catalog/wishlist.controller';
import { WishlistService } from '../src/catalog/wishlist.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { CloudinaryStorageAdapter } from '../src/storage/cloudinary-storage.adapter';
import { STORAGE_PROVIDER } from '../src/storage/storage-provider.interface';
import { UploadsController } from '../src/storage/uploads.controller';

interface StoredUser {
  id: string;
  email: string;
  passwordHash: string | null;
  fullName: string;
  avatarUrl: string | null;
  status: string;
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

function createInMemoryPrisma() {
  const users = new Map<string, StoredUser>();
  const sessions = new Map<string, StoredSession>();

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
      findFirst: jest.fn(
        ({ where }: { where: { email?: string; id?: string } }) => {
          for (const u of users.values()) {
            if (u.deletedAt) continue;
            if (where.email && u.email === where.email)
              return Promise.resolve(buildUserWithRoles(u));
            if (where.id && u.id === where.id)
              return Promise.resolve(buildUserWithRoles(u));
          }
          return Promise.resolve(null);
        },
      ),
      create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
        const user: StoredUser = {
          id: data.id as string,
          email: data.email as string,
          passwordHash: (data.passwordHash as string) ?? null,
          fullName: data.fullName as string,
          avatarUrl: null,
          status: (data.status as string) ?? 'ACTIVE',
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
      update: jest.fn(
        ({
          where,
          data,
        }: {
          where: { id: string };
          data: Record<string, unknown>;
        }) => {
          const u = users.get(where.id);
          if (!u) throw new Error('User not found');
          if (typeof data.failedLoginCount === 'number')
            u.failedLoginCount = data.failedLoginCount;
          if ('lockedUntil' in data)
            u.lockedUntil = (data.lockedUntil as Date | null) ?? null;
          if ('lastLoginAt' in data)
            u.lastLoginAt = (data.lastLoginAt as Date | null) ?? null;
          if (
            data.tokenVersion &&
            typeof data.tokenVersion === 'object' &&
            'increment' in data.tokenVersion
          ) {
            u.tokenVersion += (data.tokenVersion as { increment: number }).increment;
          }
          return Promise.resolve(u);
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
      findUnique: jest.fn(
        ({ where }: { where: { id?: string; refreshTokenHash?: string } }) => {
          if (where.id) return Promise.resolve(sessions.get(where.id) ?? null);
          if (where.refreshTokenHash) {
            for (const s of sessions.values()) {
              if (s.refreshTokenHash === where.refreshTokenHash)
                return Promise.resolve(s);
            }
          }
          return Promise.resolve(null);
        },
      ),
      update: jest.fn(
        ({
          where,
          data,
        }: {
          where: { id: string };
          data: Record<string, unknown>;
        }) => {
          const s = sessions.get(where.id);
          if (!s) throw new Error('Session not found');
          if (typeof data.status === 'string') s.status = data.status;
          if ('rotatedAt' in data)
            s.rotatedAt = (data.rotatedAt as Date | null) ?? null;
          return Promise.resolve(s);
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
            familyId?: string;
            status?: { in: string[] };
          };
          data: { status: string };
        }) => {
          let count = 0;
          for (const s of sessions.values()) {
            if (where.id && s.id !== where.id) continue;
            if (where.userId && s.userId !== where.userId) continue;
            if (where.familyId && s.familyId !== where.familyId) continue;
            if (where.status?.in && !where.status.in.includes(s.status))
              continue;
            s.status = data.status;
            count++;
          }
          return Promise.resolve({ count });
        },
      ),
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
  };
}

function getSetCookies(res: request.Response): string[] {
  const header = res.headers['set-cookie'];
  if (!header) return [];
  return Array.isArray(header) ? header : [header];
}

function extractCookieValue(cookies: string[], name: string): string | null {
  const match = cookies.find((c) => c.startsWith(`${name}=`));
  if (!match) return null;
  const raw = match.slice(name.length + 1).split(';')[0];
  return raw ?? null;
}

async function createTestHttpApp() {
  const store = createInMemoryPrisma();

  const mockCategories = {
    getAdminTree: jest.fn().mockResolvedValue([]),
    create: jest.fn().mockResolvedValue({ id: 'cat-1', name: 'Blazer' }),
    reorder: jest.fn().mockResolvedValue(undefined),
    update: jest.fn().mockResolvedValue({ id: 'cat-1', name: 'Blazer Updated' }),
    remove: jest.fn().mockResolvedValue({ deleted: true }),
  };

  const mockAttributes = {
    listAdminAttributes: jest.fn().mockResolvedValue([]),
    createAttribute: jest.fn().mockResolvedValue({ id: 'attr-1', code: 'color' }),
    updateAttribute: jest.fn().mockResolvedValue({ id: 'attr-1' }),
    createAttributeValue: jest.fn().mockResolvedValue({ id: 'val-1' }),
    updateAttributeValue: jest.fn().mockResolvedValue({ id: 'val-1' }),
    listAdminBrands: jest.fn().mockResolvedValue([]),
    createBrand: jest.fn().mockResolvedValue({ id: 'brand-1', name: 'Fawn' }),
    updateBrand: jest.fn().mockResolvedValue({ id: 'brand-1' }),
    listSizeGuides: jest.fn().mockResolvedValue([]),
    createSizeGuide: jest.fn().mockResolvedValue({ id: 'sg-1', name: 'Blazer Size' }),
    updateSizeGuide: jest.fn().mockResolvedValue({ id: 'sg-1' }),
  };

  const mockWishlist = {
    list: jest.fn().mockResolvedValue({
      items: [],
      meta: {
        page: 1,
        limit: 24,
        total_items: 0,
        total_pages: 1,
        has_next: false,
        has_prev: false,
      },
    }),
    add: jest.fn().mockResolvedValue({ product_id: 'prod-1', added: true }),
    remove: jest.fn().mockResolvedValue({ product_id: 'prod-1', removed: true }),
  };

  const moduleRef = await Test.createTestingModule({
    imports: [
      ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100 }]),
    ],
    controllers: [
      AuthController,
      UsersMeController,
      AdminCategoriesController,
      AdminAttributesController,
      AdminBrandsController,
      AdminSizeGuidesController,
      UploadsController,
      WishlistController,
    ],
    providers: [
      AuthService,
      JwtAuthGuard,
      PermissionsGuard,
      { provide: APP_GUARD, useClass: ThrottlerGuard },
      { provide: PrismaService, useValue: store.prisma },
      { provide: CategoriesService, useValue: mockCategories },
      { provide: AttributesService, useValue: mockAttributes },
      { provide: WishlistService, useValue: mockWishlist },
      { provide: STORAGE_PROVIDER, useValue: new CloudinaryStorageAdapter() },
    ],
  }).compile();

  const app = moduleRef.createNestApplication<NestExpressApplication>();
  app.set('trust proxy', 1);
  app.use(cookieParser());
  app.setGlobalPrefix('api', { exclude: ['health'] });
  app.enableVersioning({
    type: VersioningType.URI,
    defaultVersion: '1',
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  await app.init();
  return { app, ...store, mockWishlist };
}

describe('Auth & RBAC HTTP Integration (Supertest — Issue #3)', () => {
  const prevCost = process.env.BCRYPT_COST;
  const prevSecret = process.env.JWT_ACCESS_SECRET;

  beforeAll(() => {
    process.env.NODE_ENV = 'test';
    process.env.BCRYPT_COST = '4';
    process.env.JWT_ACCESS_SECRET = 'test-only-jwt-access-secret-minimum-32-chars';
  });

  afterAll(() => {
    if (prevCost === undefined) delete process.env.BCRYPT_COST;
    else process.env.BCRYPT_COST = prevCost;
    if (prevSecret === undefined) delete process.env.JWT_ACCESS_SECRET;
    else process.env.JWT_ACCESS_SECRET = prevSecret;
  });

  it('requires JWT_ACCESS_SECRET env var with >= 32 characters (no hardcoded fallback)', () => {
    const saved = process.env.JWT_ACCESS_SECRET;
    try {
      delete process.env.JWT_ACCESS_SECRET;
      expect(() => getJwtAccessSecret()).toThrow(/at least 32 characters/);

      process.env.JWT_ACCESS_SECRET = 'too-short-secret-20c';
      expect(() => getJwtAccessSecret()).toThrow(/at least 32 characters/);
    } finally {
      process.env.JWT_ACCESS_SECRET = saved;
    }
  });

  it('1) rejects mass-assignment extra fields (role, is_admin, status) via ValidationPipe forbidNonWhitelisted', async () => {
    const { app } = await createTestHttpApp();
    try {
      const regRes = await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send({
          full_name: 'Hacker',
          email: 'hacker@fawn.vn',
          password: 'FawnAtelier1968',
          accept_terms: true,
          role: 'SUPER_ADMIN',
          is_admin: true,
          status: 'ACTIVE',
        });
      expect(regRes.status).toBe(HttpStatus.BAD_REQUEST);

      const loginRes = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({
          email: 'hacker@fawn.vn',
          password: 'FawnAtelier1968',
          is_admin: true,
        });
      expect(loginRes.status).toBe(HttpStatus.BAD_REQUEST);
    } finally {
      await app.close();
    }
  });

  it('2) sets HttpOnly, SameSite=Lax, Path=/api/v1/auth cookie and never leaks refresh_token or password_hash in JSON', async () => {
    const { app } = await createTestHttpApp();
    try {
      const regRes = await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send({
          full_name: 'Nguyễn Minh Thư',
          email: 'cookiecheck@fawn.vn',
          password: 'FawnAtelier1968',
          accept_terms: true,
        });

      expect(regRes.status).toBe(HttpStatus.CREATED);
      expect(regRes.body.success).toBe(true);
      expect(regRes.body.data.access_token).toBeTruthy();
      expect(regRes.body.data.refresh_token).toBeUndefined();
      expect(regRes.body.data.refreshToken).toBeUndefined();
      expect(regRes.body.data.user.password_hash).toBeUndefined();
      expect(regRes.body.data.user.passwordHash).toBeUndefined();

      const cookies = getSetCookies(regRes);
      const refreshCookie = cookies.find((c) =>
        c.startsWith(`${REFRESH_COOKIE_NAME}=`),
      );
      expect(refreshCookie).toBeDefined();
      expect(refreshCookie).toMatch(/HttpOnly/i);
      expect(refreshCookie).toMatch(/SameSite=Lax/i);
      expect(refreshCookie).toMatch(/Path=\/api\/v1\/auth/i);
    } finally {
      await app.close();
    }
  });

  it('3) preserves cookie during 5s rotation grace period, revokes family + clears cookie + logs warning on reuse after 5s', async () => {
    const { app, sessions } = await createTestHttpApp();
    const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    try {
      const regRes = await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send({
          full_name: 'Trần Lan Anh',
          email: 'grace@fawn.vn',
          password: 'FawnAtelier1968',
          accept_terms: true,
        });
      expect(regRes.status).toBe(HttpStatus.CREATED);

      const rawToken1 = extractCookieValue(
        getSetCookies(regRes),
        REFRESH_COOKIE_NAME,
      )!;
      expect(rawToken1).toBeTruthy();

      // First valid rotation -> issues rawToken2
      const rot1 = await request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .set('X-Requested-With', 'XMLHttpRequest')
        .set('Cookie', `${REFRESH_COOKIE_NAME}=${rawToken1}`);
      expect(rot1.status).toBe(HttpStatus.OK);
      const rawToken2 = extractCookieValue(
        getSetCookies(rot1),
        REFRESH_COOKIE_NAME,
      )!;
      expect(rawToken2).toBeTruthy();
      expect(rawToken2).not.toBe(rawToken1);

      // Replay rawToken1 within 5s grace period -> 401 WITHOUT clearing cookie
      const graceReplay = await request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .set('X-Requested-With', 'XMLHttpRequest')
        .set('Cookie', `${REFRESH_COOKIE_NAME}=${rawToken1}`);
      expect(graceReplay.status).toBe(HttpStatus.UNAUTHORIZED);
      expect(graceReplay.body.error.code).toBe('AUTH_TOKEN_INVALID');
      expect(getSetCookies(graceReplay)).toHaveLength(0);

      // Move rotatedAt beyond 5s grace period -> reuse detection triggers
      const oldSession = Array.from(sessions.values()).find(
        (s) => s.refreshTokenHash === hashRefreshToken(rawToken1),
      )!;
      oldSession.rotatedAt = new Date(Date.now() - 10_000);

      const reuseRes = await request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .set('X-Requested-With', 'XMLHttpRequest')
        .set('Cookie', `${REFRESH_COOKIE_NAME}=${rawToken1}`);
      expect(reuseRes.status).toBe(HttpStatus.UNAUTHORIZED);
      expect(reuseRes.body.error.code).toBe('AUTH_REFRESH_REUSE_DETECTED');

      // Reuse MUST clear the refresh cookie
      const clearedCookies = getSetCookies(reuseRes);
      const clearedRefresh = clearedCookies.find((c) =>
        c.startsWith(`${REFRESH_COOKIE_NAME}=;`),
      );
      expect(clearedRefresh).toBeDefined();

      // Reuse MUST log a warning with userId, familyId, ipAddress and NEVER raw token
      expect(warnSpy).toHaveBeenCalled();
      const warnPayload = String(warnSpy.mock.calls[0]?.[0] ?? '');
      expect(warnPayload).toContain(oldSession.userId);
      expect(warnPayload).toContain(oldSession.familyId);
      expect(warnPayload).toContain('ipAddress');
      expect(warnPayload).not.toContain(rawToken1);

      // Newer token in the same family must now be rejected (COMPROMISED)
      const afterCompromise = await request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .set('X-Requested-With', 'XMLHttpRequest')
        .set('Cookie', `${REFRESH_COOKIE_NAME}=${rawToken2}`);
      expect(afterCompromise.status).toBe(HttpStatus.UNAUTHORIZED);
    } finally {
      warnSpy.mockRestore();
      await app.close();
    }
  });

  it('4) resets failedLoginCount after lockedUntil expires (1 wrong -> 401, 5 wrong -> 429 again)', async () => {
    const { app, users } = await createTestHttpApp();
    try {
      const regRes = await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send({
          full_name: 'Phạm Lockout',
          email: 'lockout@fawn.vn',
          password: 'FawnAtelier1968',
          accept_terms: true,
        });
      const userId = regRes.body.data.user.id as string;

      // 4 failed attempts -> 401
      for (let i = 0; i < 4; i++) {
        const res = await request(app.getHttpServer())
          .post('/api/v1/auth/login')
          .set('X-Forwarded-For', '203.0.113.10')
          .send({ email: 'lockout@fawn.vn', password: 'WrongPassword123' });
        expect(res.status).toBe(HttpStatus.UNAUTHORIZED);
      }

      // 5th failed attempt -> 429 AUTH_BRUTE_FORCE_LOCKED
      const fifth = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', '203.0.113.10')
        .send({ email: 'lockout@fawn.vn', password: 'WrongPassword123' });
      expect(fifth.status).toBe(HttpStatus.TOO_MANY_REQUESTS);
      expect(fifth.body.error.code).toBe('AUTH_BRUTE_FORCE_LOCKED');

      // Simulate lockout window expiry
      const stored = users.get(userId)!;
      expect(stored.status).toBe('ACTIVE');
      stored.lockedUntil = new Date(Date.now() - 1_000);

      // 1st wrong attempt after expiry MUST return 401 and reset counter to 1 (NOT re-lock)
      const afterExpiry1 = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', '203.0.113.11')
        .send({ email: 'lockout@fawn.vn', password: 'WrongPassword123' });
      expect(afterExpiry1.status).toBe(HttpStatus.UNAUTHORIZED);
      expect(afterExpiry1.body.error.code).toBe('AUTH_INVALID_CREDENTIALS');
      expect(stored.failedLoginCount).toBe(1);
      expect(stored.lockedUntil).toBeNull();

      // Attempts 2..4 -> 401
      for (let i = 0; i < 3; i++) {
        const res = await request(app.getHttpServer())
          .post('/api/v1/auth/login')
          .set('X-Forwarded-For', '203.0.113.11')
          .send({ email: 'lockout@fawn.vn', password: 'WrongPassword123' });
        expect(res.status).toBe(HttpStatus.UNAUTHORIZED);
      }

      // 5th wrong attempt after expiry -> 429 again
      const afterExpiry5 = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', '203.0.113.11')
        .send({ email: 'lockout@fawn.vn', password: 'WrongPassword123' });
      expect(afterExpiry5.status).toBe(HttpStatus.TOO_MANY_REQUESTS);
      expect(afterExpiry5.body.error.code).toBe('AUTH_BRUTE_FORCE_LOCKED');
    } finally {
      await app.close();
    }
  });

  it('5) enforces RBAC across ADMIN, CUSTOMER, and ORDER_STAFF on admin catalog, uploads, and wishlists', async () => {
    const { app, users } = await createTestHttpApp();
    try {
      const pwHash = await hashPassword('FawnAtelier1968');
      const seedUser = (id: string, email: string, role: RoleCode) => {
        users.set(id, {
          id,
          email,
          passwordHash: pwHash,
          fullName: role,
          avatarUrl: null,
          status: 'ACTIVE',
          tokenVersion: 1,
          failedLoginCount: 0,
          lockedUntil: null,
          lastLoginAt: null,
          deletedAt: null,
          roleCodes: [role],
        });
      };

      seedUser('01950000-0000-7000-9000-000000000001', 'admin@fawn.vn', ROLE_CODES.ADMIN);
      seedUser('01950000-0000-7000-9000-000000000002', 'order@fawn.vn', ROLE_CODES.ORDER_STAFF);
      seedUser('01950000-0000-7000-9000-000000000003', 'cust@fawn.vn', ROLE_CODES.CUSTOMER);

      const loginAs = async (email: string) => {
        const res = await request(app.getHttpServer())
          .post('/api/v1/auth/login')
          .send({ email, password: 'FawnAtelier1968' });
        expect(res.status).toBe(HttpStatus.OK);
        return res.body.data.access_token as string;
      };

      const adminToken = await loginAs('admin@fawn.vn');
      const orderToken = await loginAs('order@fawn.vn');
      const custToken = await loginAs('cust@fawn.vn');

      // Unauthenticated -> 401
      await request(app.getHttpServer())
        .get('/api/v1/admin/categories')
        .expect(HttpStatus.UNAUTHORIZED);

      // CUSTOMER -> 403 on admin endpoints & product uploads; allowed on avatars & wishlists
      for (const path of [
        '/api/v1/admin/categories',
        '/api/v1/admin/attributes',
        '/api/v1/admin/brands',
        '/api/v1/admin/size-guides',
      ]) {
        await request(app.getHttpServer())
          .get(path)
          .set('Authorization', `Bearer ${custToken}`)
          .expect(HttpStatus.FORBIDDEN);
      }

      await request(app.getHttpServer())
        .post('/api/v1/uploads/signature')
        .set('Authorization', `Bearer ${custToken}`)
        .send({ folder: 'products', mime_type: 'image/jpeg', file_size_bytes: 1024 })
        .expect(HttpStatus.FORBIDDEN);

      await request(app.getHttpServer())
        .post('/api/v1/uploads/signature')
        .set('Authorization', `Bearer ${custToken}`)
        .send({ folder: 'avatars', mime_type: 'image/jpeg', file_size_bytes: 1024 })
        .expect(HttpStatus.CREATED);

      await request(app.getHttpServer())
        .get('/api/v1/wishlists')
        .set('Authorization', `Bearer ${custToken}`)
        .expect(HttpStatus.OK);

      // ORDER_STAFF -> can read admin catalog (200), blocked on create/manage (403)
      for (const path of [
        '/api/v1/admin/categories',
        '/api/v1/admin/attributes',
        '/api/v1/admin/brands',
        '/api/v1/admin/size-guides',
      ]) {
        await request(app.getHttpServer())
          .get(path)
          .set('Authorization', `Bearer ${orderToken}`)
          .expect(HttpStatus.OK);
      }

      await request(app.getHttpServer())
        .post('/api/v1/admin/categories')
        .set('Authorization', `Bearer ${orderToken}`)
        .send({ name: 'Blazer' })
        .expect(HttpStatus.FORBIDDEN);

      await request(app.getHttpServer())
        .post('/api/v1/admin/brands')
        .set('Authorization', `Bearer ${orderToken}`)
        .send({ name: 'Fawn' })
        .expect(HttpStatus.FORBIDDEN);

      // ADMIN -> allowed on admin catalog writes & product uploads
      await request(app.getHttpServer())
        .post('/api/v1/admin/categories')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: 'Blazer' })
        .expect(HttpStatus.CREATED);

      await request(app.getHttpServer())
        .post('/api/v1/admin/attributes')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ code: 'color', name: 'Màu sắc' })
        .expect(HttpStatus.CREATED);

      await request(app.getHttpServer())
        .post('/api/v1/admin/brands')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: 'Fawn' })
        .expect(HttpStatus.CREATED);

      await request(app.getHttpServer())
        .post('/api/v1/admin/size-guides')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: 'Blazer Size' })
        .expect(HttpStatus.CREATED);

      await request(app.getHttpServer())
        .post('/api/v1/uploads/signature')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ folder: 'products', mime_type: 'image/jpeg', file_size_bytes: 1024 })
        .expect(HttpStatus.CREATED);
    } finally {
      await app.close();
    }
  });

  it('6) blocks LOCKED and PENDING_VERIFICATION accounts with 403 on login, refresh, and guarded routes', async () => {
    const { app, users } = await createTestHttpApp();
    try {
      const regRes = await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send({
          full_name: 'Status Check',
          email: 'status@fawn.vn',
          password: 'FawnAtelier1968',
          accept_terms: true,
        });
      const userId = regRes.body.data.user.id as string;
      const accessToken = regRes.body.data.access_token as string;
      const refreshCookie = extractCookieValue(
        getSetCookies(regRes),
        REFRESH_COOKIE_NAME,
      )!;

      const stored = users.get(userId)!;

      // Transition to LOCKED -> 403 AUTH_ACCOUNT_LOCKED everywhere
      stored.status = 'LOCKED';

      const loginLocked = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: 'status@fawn.vn', password: 'FawnAtelier1968' });
      expect(loginLocked.status).toBe(HttpStatus.FORBIDDEN);
      expect(loginLocked.body.error.code).toBe('AUTH_ACCOUNT_LOCKED');

      const meLocked = await request(app.getHttpServer())
        .get('/api/v1/users/me')
        .set('Authorization', `Bearer ${accessToken}`);
      expect(meLocked.status).toBe(HttpStatus.FORBIDDEN);
      expect(meLocked.body.error.code).toBe('AUTH_ACCOUNT_LOCKED');

      const refreshLocked = await request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .set('X-Requested-With', 'XMLHttpRequest')
        .set('Cookie', `${REFRESH_COOKIE_NAME}=${refreshCookie}`);
      expect(refreshLocked.status).toBe(HttpStatus.FORBIDDEN);
      expect(refreshLocked.body.error.code).toBe('AUTH_ACCOUNT_LOCKED');

      // Transition to PENDING_VERIFICATION -> 403 AUTH_EMAIL_NOT_VERIFIED everywhere
      stored.status = 'PENDING_VERIFICATION';

      const loginPending = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: 'status@fawn.vn', password: 'FawnAtelier1968' });
      expect(loginPending.status).toBe(HttpStatus.FORBIDDEN);
      expect(loginPending.body.error.code).toBe('AUTH_EMAIL_NOT_VERIFIED');

      const mePending = await request(app.getHttpServer())
        .get('/api/v1/users/me')
        .set('Authorization', `Bearer ${accessToken}`);
      expect(mePending.status).toBe(HttpStatus.FORBIDDEN);
      expect(mePending.body.error.code).toBe('AUTH_EMAIL_NOT_VERIFIED');

      const refreshPending = await request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .set('X-Requested-With', 'XMLHttpRequest')
        .set('Cookie', `${REFRESH_COOKIE_NAME}=${refreshCookie}`);
      expect(refreshPending.status).toBe(HttpStatus.FORBIDDEN);
      expect(refreshPending.body.error.code).toBe('AUTH_EMAIL_NOT_VERIFIED');
    } finally {
      await app.close();
    }
  });

  it('7) logout on 1 device revokes only that session without kicking out another device', async () => {
    const { app } = await createTestHttpApp();
    try {
      await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send({
          full_name: 'Multi Device',
          email: 'multi@fawn.vn',
          password: 'FawnAtelier1968',
          accept_terms: true,
        })
        .expect(HttpStatus.CREATED);

      // Device A login
      const devA = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('User-Agent', 'Device-A')
        .send({ email: 'multi@fawn.vn', password: 'FawnAtelier1968' });
      expect(devA.status).toBe(HttpStatus.OK);
      const tokenA = devA.body.data.access_token as string;

      // Device B login
      const devB = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('User-Agent', 'Device-B')
        .send({ email: 'multi@fawn.vn', password: 'FawnAtelier1968' });
      expect(devB.status).toBe(HttpStatus.OK);
      const tokenB = devB.body.data.access_token as string;
      const cookieB = extractCookieValue(
        getSetCookies(devB),
        REFRESH_COOKIE_NAME,
      )!;

      // Logout Device A
      const logoutA = await request(app.getHttpServer())
        .post('/api/v1/auth/logout')
        .set('Authorization', `Bearer ${tokenA}`);
      expect(logoutA.status).toBe(HttpStatus.OK);

      // Device A token is revoked immediately
      await request(app.getHttpServer())
        .get('/api/v1/users/me')
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(HttpStatus.UNAUTHORIZED);

      // Device B remains active and can still access protected routes & refresh
      await request(app.getHttpServer())
        .get('/api/v1/users/me')
        .set('Authorization', `Bearer ${tokenB}`)
        .expect(HttpStatus.OK);

      await request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .set('X-Requested-With', 'XMLHttpRequest')
        .set('Cookie', `${REFRESH_COOKIE_NAME}=${cookieB}`)
        .expect(HttpStatus.OK);
    } finally {
      await app.close();
    }
  });
});
