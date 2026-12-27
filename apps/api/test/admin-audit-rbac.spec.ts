import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { HttpStatus, ValidationPipe, VersioningType } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { AdminAuditLogsController } from '../src/audit/admin-audit-logs.controller';
import { AuditService, sanitizeAuditValue } from '../src/audit/audit.service';
import { JwtAuthGuard } from '../src/auth/jwt-auth.guard';
import { PermissionsGuard } from '../src/auth/permissions.guard';
import {
  PERMISSION_DEFINITIONS,
  ROLE_CODES,
  ROLE_PERMISSION_MATRIX,
  SYSTEM_ROLES,
  type RoleCode,
} from '../src/auth/rbac.constants';
import { PrismaService } from '../src/prisma/prisma.service';
import { AdminRbacController } from '../src/users/admin-rbac.controller';
import { AdminUsersController } from '../src/users/admin-users.controller';
import { AdminUsersService } from '../src/users/admin-users.service';

const SUPER_ADMIN_1 = '01950000-0000-7000-9100-000000000001';
const SUPER_ADMIN_2 = '01950000-0000-7000-9100-000000000002';
const ADMIN_1 = '01950000-0000-7000-9100-000000000003';
const ADMIN_2 = '01950000-0000-7000-9100-000000000004';
const ORDER_STAFF_1 = '01950000-0000-7000-9100-000000000005';
const CS_STAFF_1 = '01950000-0000-7000-9100-000000000006';
const WAREHOUSE_1 = '01950000-0000-7000-9100-000000000007';
const CUSTOMER_1 = '01950000-0000-7000-9100-000000000008';

function makeAuthUser(id: string, role: RoleCode) {
  return {
    id,
    email: `${role.toLowerCase()}-${id.slice(-2)}@fawn.vn`,
    fullName: `User ${role}`,
    avatarUrl: null,
    roles: [role],
    permissions: ROLE_PERMISSION_MATRIX[role],
    sessionId: '01950000-0000-7000-9100-0000000000e1',
    tokenVersion: 1,
  };
}

interface StoredUser {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  avatarUrl: string | null;
  status: string;
  lockReason: string | null;
  tokenVersion: number;
  lastLoginAt: Date | null;
  createdAt: Date;
  deletedAt: Date | null;
  roleCode: RoleCode;
}

interface StoredSession {
  id: string;
  userId: string;
  status: string;
}

interface StoredAuditLog {
  id: bigint;
  actorId: string | null;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  oldValues: unknown;
  newValues: unknown;
  requestId: string | null;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: Date;
}

function createInMemoryPrisma() {
  const users = new Map<string, StoredUser>();
  const sessions: StoredSession[] = [];
  const auditLogs: StoredAuditLog[] = [];
  let auditSeq = 1n;

  const roleMap = new Map(
    SYSTEM_ROLES.map((r) => [
      r.code,
      {
        id: r.id,
        code: r.code,
        name: r.name,
        description: r.description,
        isSystem: true,
        createdAt: new Date('2026-01-01T00:00:00Z'),
        permissionKeys: new Set<string>(ROLE_PERMISSION_MATRIX[r.code]),
      },
    ]),
  );

  const seedUser = (id: string, roleCode: RoleCode, status = 'ACTIVE') => {
    users.set(id, {
      id,
      email: `${roleCode.toLowerCase()}-${id.slice(-2)}@fawn.vn`,
      fullName: `Fawn ${roleCode}`,
      phone: '0901234567',
      avatarUrl: null,
      status,
      lockReason: null,
      tokenVersion: 1,
      lastLoginAt: null,
      createdAt: new Date(),
      deletedAt: null,
      roleCode,
    });
    sessions.push({ id: `sess-${id}`, userId: id, status: 'ACTIVE' });
  };

  seedUser(SUPER_ADMIN_1, ROLE_CODES.SUPER_ADMIN);
  seedUser(ADMIN_1, ROLE_CODES.ADMIN);
  seedUser(ADMIN_2, ROLE_CODES.ADMIN);
  seedUser(ORDER_STAFF_1, ROLE_CODES.ORDER_STAFF);
  seedUser(CS_STAFF_1, ROLE_CODES.CS_STAFF);
  seedUser(WAREHOUSE_1, ROLE_CODES.WAREHOUSE_MANAGER);
  seedUser(CUSTOMER_1, ROLE_CODES.CUSTOMER);

  const hydrateUser = (u: StoredUser) => {
    const r = roleMap.get(u.roleCode)!;
    return {
      ...u,
      userRoles: [{ role: { id: r.id, code: r.code, name: r.name } }],
      _count: { orders: 0 },
    };
  };

  const matchUserWhere = (u: StoredUser, where: Record<string, unknown> = {}) => {
    if (where.deletedAt === null && u.deletedAt !== null) return false;
    if (where.id && u.id !== where.id) return false;
    if (where.email && u.email !== where.email) return false;
    if (where.status && u.status !== where.status) return false;
    if (where.userRoles) {
      const ur = where.userRoles as { some?: { role?: { code?: string | { in?: string[] } } } };
      const codeFilter = ur.some?.role?.code;
      if (typeof codeFilter === 'string' && u.roleCode !== codeFilter) return false;
      if (codeFilter && typeof codeFilter === 'object' && codeFilter.in) {
        if (!codeFilter.in.includes(u.roleCode)) return false;
      }
    }
    if (Array.isArray(where.OR)) {
      const matched = where.OR.some((clause: Record<string, { contains?: string }>) => {
        const term = (
          clause.email?.contains ??
          clause.fullName?.contains ??
          clause.phone?.contains ??
          ''
        ).toLowerCase();
        return (
          u.email.toLowerCase().includes(term) ||
          u.fullName.toLowerCase().includes(term) ||
          (u.phone ?? '').toLowerCase().includes(term)
        );
      });
      if (!matched) return false;
    }
    return true;
  };

  const matchAuditWhere = (row: StoredAuditLog, where: Record<string, unknown> = {}) => {
    if (where.actorRole && typeof where.actorRole === 'object') {
      const notRole = (where.actorRole as { not?: string }).not;
      if (notRole && row.actorRole === notRole) return false;
    }
    if (where.actorId && row.actorId !== where.actorId) return false;
    if (where.entityType && row.entityType !== where.entityType) return false;
    if (where.entityId && row.entityId !== where.entityId) return false;
    if (where.action && typeof where.action === 'object') {
      const contains = ((where.action as { contains?: string }).contains ?? '').toLowerCase();
      if (!row.action.toLowerCase().includes(contains)) return false;
    }
    return true;
  };

  const db = {
    users,
    sessions,
    auditLogs,
    seedUser,
    user: {
      findFirst: jest.fn(async ({ where }: { where: Record<string, unknown> }) => {
        for (const u of users.values()) {
          if (matchUserWhere(u, where)) return hydrateUser(u);
        }
        return null;
      }),
      findUniqueOrThrow: jest.fn(async ({ where }: { where: { id: string } }) => {
        const u = users.get(where.id);
        if (!u) throw new Error('User not found');
        return hydrateUser(u);
      }),
      findMany: jest.fn(
        async ({
          where,
          skip = 0,
          take = 20,
        }: {
          where?: Record<string, unknown>;
          skip?: number;
          take?: number;
        }) => {
          const matched = Array.from(users.values()).filter((u) =>
            matchUserWhere(u, where),
          );
          return matched.slice(skip, skip + take).map(hydrateUser);
        },
      ),
      count: jest.fn(async ({ where }: { where?: Record<string, unknown> }) => {
        return Array.from(users.values()).filter((u) => matchUserWhere(u, where)).length;
      }),
      create: jest.fn(
        async ({
          data,
        }: {
          data: {
            id: string;
            email: string;
            fullName: string;
            phone?: string | null;
            status: string;
          };
        }) => {
          const row: StoredUser = {
            id: data.id,
            email: data.email,
            fullName: data.fullName,
            phone: data.phone ?? null,
            avatarUrl: null,
            status: data.status,
            lockReason: null,
            tokenVersion: 1,
            lastLoginAt: null,
            createdAt: new Date(),
            deletedAt: null,
            roleCode: ROLE_CODES.CUSTOMER,
          };
          users.set(row.id, row);
          return row;
        },
      ),
      update: jest.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string };
          data: Record<string, unknown>;
        }) => {
          const u = users.get(where.id)!;
          if (typeof data.fullName === 'string') u.fullName = data.fullName;
          if (data.phone !== undefined) u.phone = data.phone as string | null;
          if (typeof data.status === 'string') u.status = data.status;
          if (data.lockReason !== undefined) u.lockReason = data.lockReason as string | null;
          if (
            data.tokenVersion &&
            typeof data.tokenVersion === 'object' &&
            'increment' in data.tokenVersion
          ) {
            u.tokenVersion += (data.tokenVersion as { increment: number }).increment;
          }
          return u;
        },
      ),
    },
    userSession: {
      updateMany: jest.fn(
        async ({
          where,
          data,
        }: {
          where: { userId: string; status: string };
          data: { status: string };
        }) => {
          let count = 0;
          for (const s of sessions) {
            if (s.userId === where.userId && s.status === where.status) {
              s.status = data.status;
              count += 1;
            }
          }
          return { count };
        },
      ),
    },
    userRole: {
      deleteMany: jest.fn(async () => ({ count: 1 })),
      create: jest.fn(
        async ({ data }: { data: { userId: string; roleId: string } }) => {
          const u = users.get(data.userId)!;
          const foundRole = Array.from(roleMap.values()).find(
            (r) => r.id === data.roleId,
          );
          if (foundRole) u.roleCode = foundRole.code;
          return data;
        },
      ),
    },
    authToken: {
      create: jest.fn(async ({ data }: { data: unknown }) => data),
    },
    role: {
      findUnique: jest.fn(
        async ({ where }: { where: { id?: string; code?: string } }) => {
          const r = where.code
            ? roleMap.get(where.code as RoleCode)
            : Array.from(roleMap.values()).find((item) => item.id === where.id);
          if (!r) return null;
          return {
            ...r,
            rolePermissions: Array.from(r.permissionKeys).map((k) => ({
              permission: { id: k, key: k, module: k.split('.')[0] },
            })),
          };
        },
      ),
      findMany: jest.fn(async () => {
        return Array.from(roleMap.values()).map((r) => ({
          ...r,
          rolePermissions: Array.from(r.permissionKeys).map((k) => ({
            permission: { id: k, key: k, module: k.split('.')[0] },
          })),
          _count: {
            userRoles: Array.from(users.values()).filter((u) => u.roleCode === r.code)
              .length,
          },
        }));
      }),
    },
    permission: {
      findMany: jest.fn(
        async ({ where }: { where?: { key?: { in?: string[] } } } = {}) => {
          const keys = where?.key?.in;
          return PERMISSION_DEFINITIONS.filter(
            (p) => !keys || keys.includes(p.key),
          );
        },
      ),
    },
    rolePermission: {
      deleteMany: jest.fn(async ({ where }: { where: { roleId: string } }) => {
        const r = Array.from(roleMap.values()).find((item) => item.id === where.roleId);
        if (r) r.permissionKeys.clear();
        return { count: 1 };
      }),
      createMany: jest.fn(
        async ({
          data,
        }: {
          data: Array<{ roleId: string; permissionId: string }>;
        }) => {
          for (const row of data) {
            const r = Array.from(roleMap.values()).find(
              (item) => item.id === row.roleId,
            );
            const perm = PERMISSION_DEFINITIONS.find(
              (p) => p.id === row.permissionId,
            );
            if (r && perm) r.permissionKeys.add(perm.key);
          }
          return { count: data.length };
        },
      ),
    },
    auditLog: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const entry: StoredAuditLog = {
          id: auditSeq++,
          actorId: (data.actorId as string | null) ?? null,
          actorRole: data.actorRole as string,
          action: data.action as string,
          entityType: data.entityType as string,
          entityId: data.entityId as string,
          oldValues: data.oldValues ?? null,
          newValues: data.newValues ?? null,
          requestId: (data.requestId as string | null) ?? null,
          ipAddress: (data.ipAddress as string | null) ?? null,
          userAgent: (data.userAgent as string | null) ?? null,
          createdAt: new Date(),
        };
        auditLogs.unshift(entry);
        return entry;
      }),
      findMany: jest.fn(
        async ({
          where,
          skip = 0,
          take = 20,
        }: {
          where?: Record<string, unknown>;
          skip?: number;
          take?: number;
        }) => {
          return auditLogs
            .filter((row) => matchAuditWhere(row, where))
            .slice(skip, skip + take)
            .map((row) => {
              const actor = row.actorId ? users.get(row.actorId) : null;
              return {
                ...row,
                actor: actor
                  ? { email: actor.email, fullName: actor.fullName }
                  : null,
              };
            });
        },
      ),
      count: jest.fn(async ({ where }: { where?: Record<string, unknown> }) => {
        return auditLogs.filter((row) => matchAuditWhere(row, where)).length;
      }),
    },
    $executeRaw: jest.fn(async () => 1),
    $transaction: jest.fn(),
  };

  db.$transaction.mockImplementation(
    async (fn: (tx: unknown) => Promise<unknown>) => fn(db),
  );

  return db;
}

describe('Issue #13 — AuditLogs append-only, RBAC 403 & Admin Users protection', () => {
  let app: NestExpressApplication;
  let db: ReturnType<typeof createInMemoryPrisma>;
  let currentAuthUser = makeAuthUser(SUPER_ADMIN_1, ROLE_CODES.SUPER_ADMIN);

  beforeEach(async () => {
    db = createInMemoryPrisma();
    currentAuthUser = makeAuthUser(SUPER_ADMIN_1, ROLE_CODES.SUPER_ADMIN);

    const moduleRef = await Test.createTestingModule({
      controllers: [
        AdminAuditLogsController,
        AdminUsersController,
        AdminRbacController,
      ],
      providers: [
        AuditService,
        AdminUsersService,
        PermissionsGuard,
        { provide: PrismaService, useValue: db },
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
  });

  afterEach(async () => {
    await app.close();
  });

  it('migration 20261227180000_audit_logs has no UTF-8 BOM and enforces append-only trigger', () => {
    const migrationPath = resolve(
      __dirname,
      '../prisma/migrations/20261227180000_audit_logs/migration.sql',
    );
    const rawBuf = readFileSync(migrationPath);
    expect(rawBuf[0] === 0xef && rawBuf[1] === 0xbb && rawBuf[2] === 0xbf).toBe(false);
    const sql = rawBuf.toString('utf8');
    expect(sql).toContain('CREATE TABLE "audit_logs"');
    expect(sql).toContain('BEFORE UPDATE OR DELETE ON "audit_logs"');
    expect(sql).toContain("ERRCODE = '42501'");
  });

  it('replaces persist audit_logs shortcuts in PaymentsService and ShippingService', () => {
    const paymentsSrc = readFileSync(
      resolve(__dirname, '../src/payments/payments.service.ts'),
      'utf8',
    );
    const shippingSrc = readFileSync(
      resolve(__dirname, '../src/shipping/shipping.service.ts'),
      'utf8',
    );
    expect(paymentsSrc).not.toContain('shortcut: persist audit_logs');
    expect(shippingSrc).not.toContain('shortcut: persist audit_logs');
    expect(paymentsSrc).toContain('this.audit?.recordBestEffort');
    expect(shippingSrc).toContain('this.audit?.recordBestEffort');
  });

  it('redacts sensitive fields in sanitizeAuditValue', () => {
    const clean = sanitizeAuditValue({
      email: 'admin@fawn.vn',
      password: 'plain',
      access_token: 'jwt-secret',
      nested: { apiKey: 'k123', safe: 'ok' },
    }) as Record<string, unknown>;
    expect(clean.password).toBe('[REDACTED]');
    expect(clean.access_token).toBe('[REDACTED]');
    expect((clean.nested as Record<string, unknown>).apiKey).toBe('[REDACTED]');
    expect((clean.nested as Record<string, unknown>).safe).toBe('ok');
  });

  it('blocks CUSTOMER, ORDER_STAFF, CS_STAFF, WAREHOUSE_MANAGER with 403 across admin endpoints', async () => {
    currentAuthUser = makeAuthUser(CUSTOMER_1, ROLE_CODES.CUSTOMER);
    await request(app.getHttpServer()).get('/api/v1/admin/users').expect(HttpStatus.FORBIDDEN);
    await request(app.getHttpServer()).get('/api/v1/admin/roles').expect(HttpStatus.FORBIDDEN);
    await request(app.getHttpServer()).get('/api/v1/admin/audit-logs').expect(HttpStatus.FORBIDDEN);

    currentAuthUser = makeAuthUser(WAREHOUSE_1, ROLE_CODES.WAREHOUSE_MANAGER);
    await request(app.getHttpServer()).get('/api/v1/admin/users').expect(HttpStatus.FORBIDDEN);
    await request(app.getHttpServer()).get('/api/v1/admin/audit-logs').expect(HttpStatus.FORBIDDEN);

    currentAuthUser = makeAuthUser(ORDER_STAFF_1, ROLE_CODES.ORDER_STAFF);
    await request(app.getHttpServer())
      .get('/api/v1/admin/users?scope=staff')
      .expect(HttpStatus.FORBIDDEN);
    await request(app.getHttpServer()).get('/api/v1/admin/audit-logs').expect(HttpStatus.FORBIDDEN);
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/users/${CUSTOMER_1}`)
      .send({ status: 'LOCKED', lock_reason: 'Lý do khóa thử nghiệm 12345' })
      .expect(HttpStatus.FORBIDDEN);

    currentAuthUser = makeAuthUser(CS_STAFF_1, ROLE_CODES.CS_STAFF);
    await request(app.getHttpServer()).get('/api/v1/admin/roles').expect(HttpStatus.FORBIDDEN);
    // CS_STAFF can read customers
    await request(app.getHttpServer())
      .get('/api/v1/admin/users?scope=customer')
      .expect(HttpStatus.OK);
  });

  it('rejects SUSPENDED status, invalid UUID, and non-whitelisted properties with 400', async () => {
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/users/${CUSTOMER_1}`)
      .send({ status: 'SUSPENDED' })
      .expect(HttpStatus.BAD_REQUEST);

    await request(app.getHttpServer())
      .patch('/api/v1/admin/users/not-a-uuid')
      .send({ status: 'ACTIVE' })
      .expect(HttpStatus.BAD_REQUEST);

    await request(app.getHttpServer())
      .patch(`/api/v1/admin/users/${CUSTOMER_1}`)
      .send({ status: 'ACTIVE', hacked_field: true })
      .expect(HttpStatus.BAD_REQUEST);
  });

  it('prevents self-lock, self-role-change, and locking/demoting the last active SUPER_ADMIN', async () => {
    // Self-lock blocked
    const selfLock = await request(app.getHttpServer())
      .patch(`/api/v1/admin/users/${SUPER_ADMIN_1}`)
      .send({ status: 'LOCKED', lock_reason: 'Tự khóa tài khoản quản trị' })
      .expect(HttpStatus.FORBIDDEN);
    expect(selfLock.body.error.code).toBe('RBAC_PRIVILEGE_ESCALATION');

    // Self-demote blocked
    const selfDemote = await request(app.getHttpServer())
      .patch(`/api/v1/admin/users/${SUPER_ADMIN_1}`)
      .send({ role_code: ROLE_CODES.ADMIN })
      .expect(HttpStatus.FORBIDDEN);
    expect(selfDemote.body.error.code).toBe('RBAC_PRIVILEGE_ESCALATION');

    // ADMIN cannot lock/modify another ADMIN or SUPER_ADMIN or export audit logs or edit RBAC
    currentAuthUser = makeAuthUser(ADMIN_1, ROLE_CODES.ADMIN);
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/users/${ADMIN_2}`)
      .send({ status: 'LOCKED', lock_reason: 'Admin khóa Admin cùng cấp' })
      .expect(HttpStatus.FORBIDDEN);
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/users/${SUPER_ADMIN_1}`)
      .send({ role_code: ROLE_CODES.CUSTOMER })
      .expect(HttpStatus.FORBIDDEN);
    await request(app.getHttpServer())
      .get('/api/v1/admin/audit-logs/export')
      .expect(HttpStatus.FORBIDDEN);
    await request(app.getHttpServer())
      .put(`/api/v1/admin/roles/${SYSTEM_ROLES[3].id}/permissions`)
      .send({ permission_keys: ['orders.read'] })
      .expect(HttpStatus.FORBIDDEN);

    // Another SUPER_ADMIN exists -> still protect when only 1 active SUPER_ADMIN remains (under tx advisory lock)
    db.seedUser(SUPER_ADMIN_2, ROLE_CODES.SUPER_ADMIN, 'LOCKED');
    currentAuthUser = makeAuthUser(SUPER_ADMIN_2, ROLE_CODES.SUPER_ADMIN);
    const lastGuard = await request(app.getHttpServer())
      .patch(`/api/v1/admin/users/${SUPER_ADMIN_1}`)
      .send({ role_code: ROLE_CODES.ADMIN })
      .expect(HttpStatus.CONFLICT);
    expect(lastGuard.body.error.code).toBe('RBAC_LAST_SUPER_ADMIN_PROTECTED');
    expect(db.$executeRaw).toHaveBeenCalled();
  });

  it('locks & unlocks user, revokes sessions, bumps tokenVersion, and persists Before/After audit_logs', async () => {
    currentAuthUser = makeAuthUser(ADMIN_1, ROLE_CODES.ADMIN);

    const lockRes = await request(app.getHttpServer())
      .patch(`/api/v1/admin/users/${CUSTOMER_1}`)
      .send({
        status: 'LOCKED',
        lock_reason: 'Vi phạm chính sách đặt đơn ảo nhiều lần liên tiếp',
      })
      .expect(HttpStatus.OK);

    expect(lockRes.body.data.status).toBe('LOCKED');
    expect(db.users.get(CUSTOMER_1)?.tokenVersion).toBe(2);
    expect(db.sessions.find((s) => s.userId === CUSTOMER_1)?.status).toBe('REVOKED');
    expect(db.auditLogs).toHaveLength(1);
    expect(db.auditLogs[0].action).toBe('USER_LOCKED');
    expect((db.auditLogs[0].oldValues as Record<string, unknown>).status).toBe('ACTIVE');
    expect((db.auditLogs[0].newValues as Record<string, unknown>).status).toBe('LOCKED');

    // Unlock
    const unlockRes = await request(app.getHttpServer())
      .patch(`/api/v1/admin/users/${CUSTOMER_1}/unlock`)
      .expect(HttpStatus.OK);
    expect(unlockRes.body.data.status).toBe('ACTIVE');
    expect(db.auditLogs[0].action).toBe('USER_UNLOCKED');

    // SUPER_ADMIN action is hidden from ADMIN on GET /admin/audit-logs
    currentAuthUser = makeAuthUser(SUPER_ADMIN_1, ROLE_CODES.SUPER_ADMIN);
    await request(app.getHttpServer())
      .put(`/api/v1/admin/roles/${SYSTEM_ROLES[3].id}/permissions`)
      .send({ permission_keys: ['orders.read', 'orders.confirm'] })
      .expect(HttpStatus.OK);

    const superLogs = await request(app.getHttpServer())
      .get('/api/v1/admin/audit-logs?page=1&limit=10')
      .expect(HttpStatus.OK);
    expect(superLogs.body.data).toHaveLength(3);

    const csvRes = await request(app.getHttpServer())
      .get('/api/v1/admin/audit-logs/export')
      .expect(HttpStatus.OK);
    expect(csvRes.text).toContain('ROLE_PERMISSIONS_UPDATED');

    currentAuthUser = makeAuthUser(ADMIN_1, ROLE_CODES.ADMIN);
    const adminLogs = await request(app.getHttpServer())
      .get('/api/v1/admin/audit-logs?page=1&limit=10')
      .expect(HttpStatus.OK);
    expect(adminLogs.body.data).toHaveLength(2);
    expect(
      adminLogs.body.data.every(
        (row: { actor_role: string }) => row.actor_role !== ROLE_CODES.SUPER_ADMIN,
      ),
    ).toBe(true);
  });

  it('POST /admin/users creates staff, rejects duplicate email (409), and blocks ADMIN privilege escalation (403)', async () => {
    currentAuthUser = makeAuthUser(ADMIN_1, ROLE_CODES.ADMIN);

    const created = await request(app.getHttpServer())
      .post('/api/v1/admin/users')
      .send({
        email: 'new.order.staff@fawn.vn',
        full_name: 'Nhân viên Đơn hàng Mới',
        phone: '0909998888',
        role_code: ROLE_CODES.ORDER_STAFF,
      })
      .expect(HttpStatus.CREATED);
    expect(created.body.data.primary_role).toBe(ROLE_CODES.ORDER_STAFF);
    expect(created.body.data.password_hash).toBeUndefined();
    expect(created.body.data.passwordHash).toBeUndefined();

    // Duplicate email -> 409
    await request(app.getHttpServer())
      .post('/api/v1/admin/users')
      .send({
        email: 'new.order.staff@fawn.vn',
        full_name: 'Trùng Email',
        role_code: ROLE_CODES.ORDER_STAFF,
      })
      .expect(HttpStatus.CONFLICT);

    // ADMIN cannot create ADMIN or SUPER_ADMIN -> 403
    await request(app.getHttpServer())
      .post('/api/v1/admin/users')
      .send({
        email: 'escalate.admin@fawn.vn',
        full_name: 'Leo thang Admin',
        role_code: ROLE_CODES.ADMIN,
      })
      .expect(HttpStatus.FORBIDDEN);

    await request(app.getHttpServer())
      .post('/api/v1/admin/users')
      .send({
        email: 'escalate.super@fawn.vn',
        full_name: 'Leo thang Super',
        role_code: ROLE_CODES.SUPER_ADMIN,
      })
      .expect(HttpStatus.FORBIDDEN);
  });

  it('GET /admin/users/:id enforces cross-role 403 and never exposes password_hash', async () => {
    // CS_STAFF can view CUSTOMER but gets 403 on staff
    currentAuthUser = makeAuthUser(CS_STAFF_1, ROLE_CODES.CS_STAFF);
    const custRes = await request(app.getHttpServer())
      .get(`/api/v1/admin/users/${CUSTOMER_1}`)
      .expect(HttpStatus.OK);
    expect(custRes.body.data.password_hash).toBeUndefined();
    expect(custRes.body.data.passwordHash).toBeUndefined();
    expect(JSON.stringify(custRes.body)).not.toContain('passwordHash');
    expect(JSON.stringify(custRes.body)).not.toContain('password_hash');

    await request(app.getHttpServer())
      .get(`/api/v1/admin/users/${ORDER_STAFF_1}`)
      .expect(HttpStatus.FORBIDDEN);

    // ORDER_STAFF gets 403 on staff
    currentAuthUser = makeAuthUser(ORDER_STAFF_1, ROLE_CODES.ORDER_STAFF);
    await request(app.getHttpServer())
      .get(`/api/v1/admin/users/${ADMIN_1}`)
      .expect(HttpStatus.FORBIDDEN);
  });

  it('PUT /admin/roles/:id/permissions blocks editing SUPER_ADMIN (403) and rejects >100 keys (400)', async () => {
    currentAuthUser = makeAuthUser(SUPER_ADMIN_1, ROLE_CODES.SUPER_ADMIN);
    const superRole = SYSTEM_ROLES.find((r) => r.code === ROLE_CODES.SUPER_ADMIN)!;
    const orderRole = SYSTEM_ROLES.find((r) => r.code === ROLE_CODES.ORDER_STAFF)!;

    await request(app.getHttpServer())
      .put(`/api/v1/admin/roles/${superRole.id}/permissions`)
      .send({ permission_keys: ['orders.read'] })
      .expect(HttpStatus.FORBIDDEN);

    const tooManyKeys = Array.from({ length: 101 }, (_, i) => `perm.key.${i}`);
    await request(app.getHttpServer())
      .put(`/api/v1/admin/roles/${orderRole.id}/permissions`)
      .send({ permission_keys: tooManyKeys })
      .expect(HttpStatus.BAD_REQUEST);

    await request(app.getHttpServer())
      .put(`/api/v1/admin/roles/${orderRole.id}/permissions`)
      .send({ permission_keys: ['nonexistent.permission'] })
      .expect(HttpStatus.BAD_REQUEST);
  });

  it('GET /admin/audit-logs rejects from_date > to_date (400) and escapes CSV formula injection', async () => {
    currentAuthUser = makeAuthUser(SUPER_ADMIN_1, ROLE_CODES.SUPER_ADMIN);

    await request(app.getHttpServer())
      .get('/api/v1/admin/audit-logs?from_date=2026-12-31&to_date=2026-12-01')
      .expect(HttpStatus.BAD_REQUEST);

    // Seed a log with formula-like values (=CMD, +1+1, @SUM)
    db.auditLogs.unshift({
      id: 999n,
      actorId: SUPER_ADMIN_1,
      actorRole: ROLE_CODES.SUPER_ADMIN,
      action: '=HYPERLINK("http://evil")',
      entityType: 'USER',
      entityId: CUSTOMER_1,
      oldValues: null,
      newValues: { note: '+SUM(A1:A2)' },
      requestId: null,
      ipAddress: null,
      userAgent: null,
      createdAt: new Date('2026-12-27T10:00:00Z'),
    });

    const csvRes = await request(app.getHttpServer())
      .get('/api/v1/admin/audit-logs/export')
      .expect(HttpStatus.OK);
    // Leading '=' must be neutralized with leading single quote
    expect(csvRes.text).toContain(`"'=HYPERLINK(""http://evil"")"`);
  });
});
