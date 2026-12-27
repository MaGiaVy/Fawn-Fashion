import { HttpStatus, Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { AuditService, resolvePrimaryRole } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/auth.types';
import {
  PERMISSIONS,
  ROLE_CODES,
  type PermissionKey,
  type RoleCode,
} from '../auth/rbac.constants';
import {
  buildPaginationMeta,
  BusinessException,
  type PaginationMeta,
} from '../common/api-response';
import { uuidv7 } from '../common/uuidv7';
import { PrismaService } from '../prisma/prisma.service';

const ROLE_RANK: Record<RoleCode, number> = {
  [ROLE_CODES.SUPER_ADMIN]: 4,
  [ROLE_CODES.ADMIN]: 3,
  [ROLE_CODES.WAREHOUSE_MANAGER]: 2,
  [ROLE_CODES.ORDER_STAFF]: 2,
  [ROLE_CODES.CS_STAFF]: 2,
  [ROLE_CODES.CUSTOMER]: 1,
};

const STAFF_ROLES: RoleCode[] = [
  ROLE_CODES.SUPER_ADMIN,
  ROLE_CODES.ADMIN,
  ROLE_CODES.WAREHOUSE_MANAGER,
  ROLE_CODES.ORDER_STAFF,
  ROLE_CODES.CS_STAFF,
];

export interface AdminUserSummary {
  id: string;
  email: string;
  full_name: string;
  phone: string | null;
  avatar_url: string | null;
  status: string;
  lock_reason: string | null;
  roles: RoleCode[];
  primary_role: RoleCode;
  last_login_at: string | null;
  created_at: string;
  orders_count: number;
}

export interface ListAdminUsersQuery {
  scope?: 'all' | 'staff' | 'customer';
  role?: RoleCode;
  status?: 'PENDING_VERIFICATION' | 'ACTIVE' | 'LOCKED';
  q?: string;
  page?: number;
  limit?: number;
}

export interface CreateStaffUserInput {
  email: string;
  full_name: string;
  phone?: string | null;
  role_code: RoleCode;
}

export interface UpdateAdminUserInput {
  full_name?: string;
  phone?: string | null;
  status?: 'ACTIVE' | 'LOCKED';
  lock_reason?: string | null;
  role_code?: RoleCode;
}

export function getHighestRoleRank(roles: string[]): number {
  let max = 0;
  for (const r of roles) {
    const rank = ROLE_RANK[r as RoleCode] ?? 0;
    if (rank > max) max = rank;
  }
  return max;
}

function hasPermission(user: AuthenticatedUser, perm: PermissionKey): boolean {
  return (
    user.roles.includes(ROLE_CODES.SUPER_ADMIN) ||
    user.permissions.includes(perm)
  );
}

@Injectable()
export class AdminUsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private serializeUser(
    row: {
      id: string;
      email: string;
      fullName: string;
      phone: string | null;
      avatarUrl: string | null;
      status: string;
      lockReason: string | null;
      lastLoginAt: Date | null;
      createdAt: Date;
      userRoles: Array<{ role: { code: string } }>;
      _count?: { orders: number };
    },
  ): AdminUserSummary {
    const roles = row.userRoles.map((ur) => ur.role.code as RoleCode);
    const primaryRole = (resolvePrimaryRole(roles) || ROLE_CODES.CUSTOMER) as RoleCode;
    return {
      id: row.id,
      email: row.email,
      full_name: row.fullName,
      phone: row.phone,
      avatar_url: row.avatarUrl,
      status: row.status,
      lock_reason: row.lockReason,
      roles,
      primary_role: primaryRole,
      last_login_at: row.lastLoginAt ? row.lastLoginAt.toISOString() : null,
      created_at: row.createdAt.toISOString(),
      orders_count: row._count?.orders ?? 0,
    };
  }

  async listUsers(
    actor: AuthenticatedUser,
    query: ListAdminUsersQuery,
  ): Promise<{ items: AdminUserSummary[]; meta: PaginationMeta }> {
    const canReadStaff = hasPermission(actor, PERMISSIONS.USERS_STAFF_READ);
    const canReadCustomer = hasPermission(actor, PERMISSIONS.USERS_CUSTOMER_READ);

    if (!canReadStaff && !canReadCustomer) {
      throw new BusinessException(
        'AUTH_FORBIDDEN',
        'Bạn không có quyền xem danh sách người dùng.',
        HttpStatus.FORBIDDEN,
      );
    }

    const scope = query.scope ?? 'all';
    if (scope === 'staff' && !canReadStaff) {
      throw new BusinessException(
        'AUTH_FORBIDDEN',
        'Bạn không có quyền xem danh sách nhân viên.',
        HttpStatus.FORBIDDEN,
      );
    }
    if (scope === 'customer' && !canReadCustomer) {
      throw new BusinessException(
        'AUTH_FORBIDDEN',
        'Bạn không có quyền xem danh sách khách hàng.',
        HttpStatus.FORBIDDEN,
      );
    }

    const page = Math.max(1, Number(query.page ?? 1));
    const limit = Math.min(100, Math.max(1, Number(query.limit ?? 20)));

    const where: Prisma.UserWhereInput = { deletedAt: null };
    if (query.status) {
      where.status = query.status;
    }

    if (query.role) {
      if (query.role !== ROLE_CODES.CUSTOMER && !canReadStaff) {
        throw new BusinessException(
          'AUTH_FORBIDDEN',
          'Bạn không có quyền lọc danh sách nhân viên.',
          HttpStatus.FORBIDDEN,
        );
      }
      where.userRoles = { some: { role: { code: query.role } } };
    } else if (scope === 'staff') {
      where.userRoles = { some: { role: { code: { in: STAFF_ROLES } } } };
    } else if (scope === 'customer' || !canReadStaff) {
      where.userRoles = { some: { role: { code: ROLE_CODES.CUSTOMER } } };
    } else if (!canReadCustomer) {
      where.userRoles = { some: { role: { code: { in: STAFF_ROLES } } } };
    }

    if (query.q?.trim()) {
      const term = query.q.trim();
      where.OR = [
        { email: { contains: term, mode: 'insensitive' } },
        { fullName: { contains: term, mode: 'insensitive' } },
        { phone: { contains: term, mode: 'insensitive' } },
      ];
    }

    const [rows, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        include: {
          userRoles: { include: { role: { select: { code: true } } } },
          _count: { select: { orders: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.user.count({ where }),
    ]);

    return {
      items: rows.map((r) => this.serializeUser(r)),
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  async getUserById(
    actor: AuthenticatedUser,
    targetId: string,
  ): Promise<AdminUserSummary> {
    const row = await this.prisma.user.findFirst({
      where: { id: targetId, deletedAt: null },
      include: {
        userRoles: { include: { role: { select: { code: true } } } },
        _count: { select: { orders: true } },
      },
    });
    if (!row) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy tài khoản người dùng.',
        HttpStatus.NOT_FOUND,
      );
    }

    const roles = row.userRoles.map((ur) => ur.role.code as RoleCode);
    const isStaff = roles.some((r) => r !== ROLE_CODES.CUSTOMER);
    const permitted = isStaff
      ? hasPermission(actor, PERMISSIONS.USERS_STAFF_READ)
      : hasPermission(actor, PERMISSIONS.USERS_CUSTOMER_READ);
    if (!permitted) {
      throw new BusinessException(
        'AUTH_FORBIDDEN',
        'Bạn không có quyền xem thông tin tài khoản này.',
        HttpStatus.FORBIDDEN,
      );
    }

    return this.serializeUser(row);
  }

  async createStaffUser(
    actor: AuthenticatedUser,
    input: CreateStaffUserInput,
  ): Promise<AdminUserSummary> {
    if (input.role_code === ROLE_CODES.CUSTOMER) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Endpoint này chỉ dùng để tạo tài khoản nhân viên quản trị.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const actorIsSuperAdmin = actor.roles.includes(ROLE_CODES.SUPER_ADMIN);
    const actorRank = getHighestRoleRank(actor.roles);
    const targetRank = ROLE_RANK[input.role_code] ?? 0;

    if (
      (input.role_code === ROLE_CODES.ADMIN ||
        input.role_code === ROLE_CODES.SUPER_ADMIN) &&
      !hasPermission(actor, PERMISSIONS.USERS_ADMIN_MANAGE)
    ) {
      throw new BusinessException(
        'RBAC_PRIVILEGE_ESCALATION',
        'Chỉ SUPER_ADMIN mới được tạo tài khoản ADMIN hoặc SUPER_ADMIN.',
        HttpStatus.FORBIDDEN,
      );
    }

    if (!actorIsSuperAdmin && targetRank >= actorRank) {
      throw new BusinessException(
        'RBAC_PRIVILEGE_ESCALATION',
        'Không thể tạo tài khoản có vai trò ngang hoặc cao hơn vai trò của bạn.',
        HttpStatus.FORBIDDEN,
      );
    }

    const normalizedEmail = input.email.trim().toLowerCase();
    const existing = await this.prisma.user.findFirst({
      where: { email: normalizedEmail, deletedAt: null },
      select: { id: true },
    });
    if (existing) {
      throw new BusinessException(
        'AUTH_EMAIL_ALREADY_EXISTS',
        'Email này đã tồn tại trong hệ thống.',
        HttpStatus.CONFLICT,
      );
    }

    const role = await this.prisma.role.findUnique({
      where: { code: input.role_code },
    });
    if (!role) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Vai trò không tồn tại.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const created = await this.prisma.$transaction(async (tx) => {
      const userId = uuidv7();
      const user = await tx.user.create({
        data: {
          id: userId,
          email: normalizedEmail,
          fullName: input.full_name.trim(),
          phone: input.phone?.trim() || null,
          status: 'PENDING_VERIFICATION',
        },
      });

      await tx.userRole.create({
        data: {
          userId: user.id,
          roleId: role.id,
          assignedBy: actor.id,
        },
      });

      const rawToken = randomBytes(32).toString('hex');
      const tokenHash = createHash('sha256').update(rawToken).digest('hex');
      await tx.authToken.create({
        data: {
          id: uuidv7(),
          userId: user.id,
          tokenType: 'PASSWORD_RESET',
          tokenHash,
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        },
      });

      await this.audit.record(
        {
          actorId: actor.id,
          actorRole: resolvePrimaryRole(actor.roles),
          action: 'STAFF_CREATED',
          entityType: 'USER',
          entityId: user.id,
          newValues: {
            email: normalizedEmail,
            full_name: user.fullName,
            role: input.role_code,
            status: user.status,
          },
        },
        tx,
      );

      return tx.user.findUniqueOrThrow({
        where: { id: user.id },
        include: {
          userRoles: { include: { role: { select: { code: true } } } },
          _count: { select: { orders: true } },
        },
      });
    });

    return this.serializeUser(created);
  }

  async updateUser(
    actor: AuthenticatedUser,
    targetId: string,
    input: UpdateAdminUserInput,
  ): Promise<AdminUserSummary> {
    const target = await this.prisma.user.findFirst({
      where: { id: targetId, deletedAt: null },
      include: {
        userRoles: { include: { role: true } },
        _count: { select: { orders: true } },
      },
    });
    if (!target) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy tài khoản người dùng.',
        HttpStatus.NOT_FOUND,
      );
    }

    const currentRoles = target.userRoles.map((ur) => ur.role.code as RoleCode);
    const currentPrimary = (resolvePrimaryRole(currentRoles) ||
      ROLE_CODES.CUSTOMER) as RoleCode;
    const targetIsStaff = currentRoles.some((r) => r !== ROLE_CODES.CUSTOMER);
    const targetIsSuperAdmin = currentRoles.includes(ROLE_CODES.SUPER_ADMIN);
    const targetIsAdminOrAbove =
      targetIsSuperAdmin || currentRoles.includes(ROLE_CODES.ADMIN);

    const actorIsSuperAdmin = actor.roles.includes(ROLE_CODES.SUPER_ADMIN);
    const actorRank = getHighestRoleRank(actor.roles);
    const targetRank = getHighestRoleRank(currentRoles);

    // Permission checks
    if (input.status !== undefined) {
      if (targetIsStaff) {
        const needed = targetIsAdminOrAbove
          ? PERMISSIONS.USERS_ADMIN_MANAGE
          : PERMISSIONS.USERS_STAFF_MANAGE;
        if (!hasPermission(actor, needed)) {
          throw new BusinessException(
            'AUTH_FORBIDDEN',
            'Bạn không có quyền khóa/mở khóa tài khoản nhân viên này.',
            HttpStatus.FORBIDDEN,
          );
        }
      } else if (!hasPermission(actor, PERMISSIONS.USERS_CUSTOMER_LOCK)) {
        throw new BusinessException(
          'AUTH_FORBIDDEN',
          'Bạn không có quyền khóa/mở khóa tài khoản khách hàng.',
          HttpStatus.FORBIDDEN,
        );
      }
    }

    const isRoleChanging =
      input.role_code !== undefined && input.role_code !== currentPrimary;

    if (isRoleChanging) {
      const targetNewRole = input.role_code!;
      const needsAdminManage =
        targetIsAdminOrAbove ||
        targetNewRole === ROLE_CODES.ADMIN ||
        targetNewRole === ROLE_CODES.SUPER_ADMIN;
      const needed = needsAdminManage
        ? PERMISSIONS.USERS_ADMIN_MANAGE
        : PERMISSIONS.USERS_STAFF_MANAGE;
      if (!hasPermission(actor, needed)) {
        throw new BusinessException(
          'RBAC_PRIVILEGE_ESCALATION',
          'Bạn không có quyền thay đổi vai trò này.',
          HttpStatus.FORBIDDEN,
        );
      }
    } else if (
      (input.full_name !== undefined || input.phone !== undefined) &&
      !hasPermission(actor, PERMISSIONS.USERS_STAFF_MANAGE)
    ) {
      throw new BusinessException(
        'AUTH_FORBIDDEN',
        'Bạn không có quyền cập nhật thông tin tài khoản này.',
        HttpStatus.FORBIDDEN,
      );
    }

    // Self-lock & self-role-change guards (BR-12-02, BR-12-03)
    if (actor.id === target.id) {
      if (input.status === 'LOCKED') {
        throw new BusinessException(
          'RBAC_PRIVILEGE_ESCALATION',
          'Không thể tự khóa tài khoản của chính mình.',
          HttpStatus.FORBIDDEN,
        );
      }
      if (isRoleChanging) {
        throw new BusinessException(
          'RBAC_PRIVILEGE_ESCALATION',
          'Không thể tự thay đổi vai trò của chính mình.',
          HttpStatus.FORBIDDEN,
        );
      }
    }

    // Strict hierarchy guard (BR-12-02)
    if (!actorIsSuperAdmin && targetRank >= actorRank) {
      throw new BusinessException(
        'RBAC_PRIVILEGE_ESCALATION',
        'Không thể tác động lên tài khoản có cấp bậc ngang hoặc cao hơn bạn.',
        HttpStatus.FORBIDDEN,
      );
    }
    if (isRoleChanging && !actorIsSuperAdmin) {
      const newRank = ROLE_RANK[input.role_code!] ?? 0;
      if (newRank >= actorRank) {
        throw new BusinessException(
          'RBAC_PRIVILEGE_ESCALATION',
          'Không thể gán vai trò ngang hoặc cao hơn vai trò của bạn.',
          HttpStatus.FORBIDDEN,
        );
      }
    }

    // Mandatory lock reason when locking
    const trimmedReason = input.lock_reason?.trim() ?? '';
    if (input.status === 'LOCKED' && trimmedReason.length < 10) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Vui lòng nhập lý do khóa tài khoản (10–500 ký tự).',
        HttpStatus.BAD_REQUEST,
      );
    }

    // Protect last active SUPER_ADMIN from being locked or demoted (BR-12-04)
    const wouldRemoveActiveSuperAdmin =
      targetIsSuperAdmin &&
      target.status === 'ACTIVE' &&
      (input.status === 'LOCKED' ||
        (isRoleChanging && input.role_code !== ROLE_CODES.SUPER_ADMIN));

    let nextRoleRow: { id: string; code: string } | null = null;
    if (isRoleChanging) {
      nextRoleRow = await this.prisma.role.findUnique({
        where: { code: input.role_code! },
        select: { id: true, code: true },
      });
      if (!nextRoleRow) {
        throw new BusinessException(
          'VALIDATION_ERROR',
          'Vai trò mới không tồn tại.',
          HttpStatus.BAD_REQUEST,
        );
      }
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      if (wouldRemoveActiveSuperAdmin) {
        // Serialize concurrent SUPER_ADMIN lock/demote requests to prevent TOCTOU race
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(73291042)`;
        const activeSuperAdmins = await tx.user.count({
          where: {
            deletedAt: null,
            status: 'ACTIVE',
            userRoles: { some: { role: { code: ROLE_CODES.SUPER_ADMIN } } },
          },
        });
        if (activeSuperAdmins <= 1) {
          throw new BusinessException(
            'RBAC_LAST_SUPER_ADMIN_PROTECTED',
            'Không thể khóa hoặc hạ quyền tài khoản SUPER_ADMIN hoạt động cuối cùng.',
            HttpStatus.CONFLICT,
          );
        }
      }

      const shouldBumpToken =
        input.status === 'LOCKED' || isRoleChanging;

      const data: Prisma.UserUpdateInput = {
        ...(input.full_name !== undefined
          ? { fullName: input.full_name.trim() }
          : {}),
        ...(input.phone !== undefined
          ? { phone: input.phone?.trim() || null }
          : {}),
        ...(input.status === 'LOCKED'
          ? { status: 'LOCKED', lockReason: trimmedReason }
          : {}),
        ...(input.status === 'ACTIVE'
          ? { status: 'ACTIVE', lockReason: null }
          : {}),
        ...(shouldBumpToken ? { tokenVersion: { increment: 1 } } : {}),
      };

      await tx.user.update({
        where: { id: target.id },
        data,
      });

      if (input.status === 'LOCKED') {
        await tx.userSession.updateMany({
          where: { userId: target.id, status: 'ACTIVE' },
          data: { status: 'REVOKED' },
        });
      }

      if (isRoleChanging && nextRoleRow) {
        await tx.userRole.deleteMany({ where: { userId: target.id } });
        await tx.userRole.create({
          data: {
            userId: target.id,
            roleId: nextRoleRow.id,
            assignedBy: actor.id,
          },
        });
      }

      const action =
        input.status === 'LOCKED'
          ? 'USER_LOCKED'
          : input.status === 'ACTIVE' && target.status === 'LOCKED'
            ? 'USER_UNLOCKED'
            : isRoleChanging
              ? 'USER_ROLE_UPDATED'
              : 'USER_UPDATED';

      await this.audit.record(
        {
          actorId: actor.id,
          actorRole: resolvePrimaryRole(actor.roles),
          action,
          entityType: 'USER',
          entityId: target.id,
          oldValues: {
            status: target.status,
            lock_reason: target.lockReason,
            role: currentPrimary,
            full_name: target.fullName,
            phone: target.phone,
          },
          newValues: {
            status: input.status ?? target.status,
            lock_reason:
              input.status === 'LOCKED'
                ? trimmedReason
                : input.status === 'ACTIVE'
                  ? null
                  : target.lockReason,
            role: isRoleChanging ? input.role_code : currentPrimary,
            full_name: input.full_name?.trim() ?? target.fullName,
            phone:
              input.phone !== undefined
                ? input.phone?.trim() || null
                : target.phone,
          },
        },
        tx,
      );

      return tx.user.findUniqueOrThrow({
        where: { id: target.id },
        include: {
          userRoles: { include: { role: { select: { code: true } } } },
          _count: { select: { orders: true } },
        },
      });
    });

    return this.serializeUser(updated);
  }

  async listRoles() {
    const roles = await this.prisma.role.findMany({
      include: {
        rolePermissions: {
          include: { permission: { select: { id: true, key: true, module: true } } },
        },
        _count: { select: { userRoles: true } },
      },
      orderBy: { createdAt: 'asc' },
    });

    return roles.map((r) => ({
      id: r.id,
      code: r.code,
      name: r.name,
      description: r.description,
      is_system: r.isSystem,
      users_count: r._count.userRoles,
      permissions: r.rolePermissions
        .map((rp) => rp.permission.key)
        .sort(),
    }));
  }

  async listPermissions() {
    const perms = await this.prisma.permission.findMany({
      orderBy: [{ module: 'asc' }, { key: 'asc' }],
    });
    return perms.map((p) => ({
      id: p.id,
      key: p.key,
      module: p.module,
      description: p.description,
    }));
  }

  async updateRolePermissions(
    actor: AuthenticatedUser,
    roleId: string,
    permissionKeys: string[],
  ) {
    if (!actor.roles.includes(ROLE_CODES.SUPER_ADMIN)) {
      throw new BusinessException(
        'RBAC_PRIVILEGE_ESCALATION',
        'Chỉ SUPER_ADMIN mới được chỉnh sửa ma trận quyền của Role.',
        HttpStatus.FORBIDDEN,
      );
    }

    const role = await this.prisma.role.findUnique({
      where: { id: roleId },
      include: {
        rolePermissions: {
          include: { permission: { select: { key: true } } },
        },
      },
    });
    if (!role) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy vai trò.',
        HttpStatus.NOT_FOUND,
      );
    }

    if (role.code === ROLE_CODES.SUPER_ADMIN) {
      throw new BusinessException(
        'RBAC_PRIVILEGE_ESCALATION',
        'Không thể gỡ bỏ hoặc thay đổi quyền tối thượng của SUPER_ADMIN.',
        HttpStatus.FORBIDDEN,
      );
    }

    const uniqueKeys = Array.from(new Set(permissionKeys.map((k) => k.trim()).filter(Boolean)));
    const foundPerms = await this.prisma.permission.findMany({
      where: { key: { in: uniqueKeys } },
      select: { id: true, key: true },
    });
    if (foundPerms.length !== uniqueKeys.length) {
      const foundSet = new Set(foundPerms.map((p) => p.key));
      const invalid = uniqueKeys.filter((k) => !foundSet.has(k));
      throw new BusinessException(
        'VALIDATION_ERROR',
        `Permission không hợp lệ: ${invalid.join(', ')}`,
        HttpStatus.BAD_REQUEST,
      );
    }

    const oldKeys = role.rolePermissions.map((rp) => rp.permission.key).sort();
    const newKeys = foundPerms.map((p) => p.key).sort();

    await this.prisma.$transaction(async (tx) => {
      await tx.rolePermission.deleteMany({ where: { roleId: role.id } });
      if (foundPerms.length > 0) {
        await tx.rolePermission.createMany({
          data: foundPerms.map((p) => ({
            roleId: role.id,
            permissionId: p.id,
          })),
        });
      }

      await this.audit.record(
        {
          actorId: actor.id,
          actorRole: resolvePrimaryRole(actor.roles),
          action: 'ROLE_PERMISSIONS_UPDATED',
          entityType: 'ROLE',
          entityId: role.id,
          oldValues: { role_code: role.code, permissions: oldKeys },
          newValues: { role_code: role.code, permissions: newKeys },
        },
        tx,
      );
    });

    return {
      id: role.id,
      code: role.code,
      name: role.name,
      permissions: newKeys,
    };
  }
}
