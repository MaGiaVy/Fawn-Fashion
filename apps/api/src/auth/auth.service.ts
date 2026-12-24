import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import * as jwt from 'jsonwebtoken';
import { BusinessException } from '../common/api-response';
import { uuidv7 } from '../common/uuidv7';
import { PrismaService } from '../prisma/prisma.service';
import type { AccessTokenPayload, AuthenticatedUser } from './auth.types';
import { getJwtAccessSecret } from './jwt-auth.guard';
import {
  hashPassword,
  validatePasswordPolicy,
  verifyPassword,
} from './password-policy';
import {
  ROLE_CODES,
  type PermissionKey,
  type RoleCode,
} from './rbac.constants';

export const ACCESS_TOKEN_TTL_SECONDS = 900; // 15 minutes (BR-01-07)
export const REFRESH_TTL_DAYS_DEFAULT = 7;
export const REFRESH_TTL_DAYS_REMEMBER = 30;
export const MAX_FAILED_LOGINS = 5;
export const LOCKOUT_DURATION_MS = 15 * 60 * 1000; // 15 minutes (BR-01-04)
export const ROTATION_GRACE_PERIOD_MS = 5_000; // 5 seconds (BR-01-07)
export const REFRESH_COOKIE_NAME = 'refresh_token';
export const REFRESH_COOKIE_PATH = '/api/v1/auth';

export interface RequestMeta {
  ipAddress?: string;
  userAgent?: string;
}

export interface AuthSessionResult {
  accessToken: string;
  refreshToken: string;
  refreshMaxAgeMs: number;
  expiresIn: number;
  user: {
    id: string;
    email: string;
    full_name: string;
    roles: RoleCode[];
    permissions: PermissionKey[];
    avatar_url: string | null;
  };
}

export function hashRefreshToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

export function generateRefreshToken(): string {
  return randomBytes(48).toString('base64url');
}

function extractRolesAndPermissions(user: {
  userRoles: Array<{
    role: {
      code: string;
      rolePermissions: Array<{ permission: { key: string } }>;
    };
  }>;
}): { roles: RoleCode[]; permissions: PermissionKey[] } {
  const roles = user.userRoles.map((ur) => ur.role.code as RoleCode);
  const permSet = new Set<PermissionKey>();
  for (const ur of user.userRoles) {
    for (const rp of ur.role.rolePermissions) {
      permSet.add(rp.permission.key as PermissionKey);
    }
  }
  return { roles, permissions: Array.from(permSet) };
}

function signAccessToken(payload: AccessTokenPayload): string {
  return jwt.sign(payload, getJwtAccessSecret(), {
    expiresIn: ACCESS_TOKEN_TTL_SECONDS,
  });
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(private readonly prisma: PrismaService) {}

  async register(
    input: {
      full_name: string;
      email: string;
      password: string;
      accept_terms: boolean;
    },
    meta: RequestMeta,
  ): Promise<AuthSessionResult> {
    if (!input.accept_terms) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Bạn cần đồng ý điều khoản thành viên để tiếp tục.',
        HttpStatus.BAD_REQUEST,
        [{ field: 'accept_terms', reason: 'Bắt buộc đồng ý điều khoản' }],
      );
    }

    const email = input.email.trim().toLowerCase();
    const fullName = input.full_name.trim();
    validatePasswordPolicy(input.password, email);

    const existing = await this.prisma.user.findFirst({
      where: { email, deletedAt: null },
      select: { id: true },
    });
    if (existing) {
      throw new BusinessException(
        'AUTH_EMAIL_ALREADY_EXISTS',
        'Email này đã được sử dụng. Vui lòng đăng nhập hoặc dùng chức năng Quên mật khẩu.',
        HttpStatus.CONFLICT,
      );
    }

    const passwordHash = await hashPassword(input.password);
    const customerRole = await this.prisma.role.findUnique({
      where: { code: ROLE_CODES.CUSTOMER },
      include: {
        rolePermissions: { include: { permission: true } },
      },
    });
    if (!customerRole) {
      throw new BusinessException(
        'INTERNAL_SERVER_ERROR',
        'Hệ thống chưa khởi tạo vai trò CUSTOMER.',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }

    const userId = uuidv7();
    const sessionId = uuidv7();
    const familyId = uuidv7();
    const rawRefreshToken = generateRefreshToken();
    const refreshTokenHash = hashRefreshToken(rawRefreshToken);
    const refreshMaxAgeMs = REFRESH_TTL_DAYS_DEFAULT * 24 * 60 * 60 * 1000;
    const expiresAt = new Date(Date.now() + refreshMaxAgeMs);

    // shortcut: #03B will switch register default to PENDING_VERIFICATION when email verification lands
    const createdUser = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          id: userId,
          email,
          passwordHash,
          fullName,
          status: 'ACTIVE',
          tokenVersion: 1,
          failedLoginCount: 0,
          lastLoginAt: new Date(),
          userRoles: {
            create: { roleId: customerRole.id },
          },
        },
      });

      await tx.userSession.create({
        data: {
          id: sessionId,
          userId: user.id,
          familyId,
          refreshTokenHash,
          status: 'ACTIVE',
          ipAddress: meta.ipAddress?.slice(0, 45) ?? null,
          userAgent: meta.userAgent?.slice(0, 500) ?? null,
          expiresAt,
        },
      });

      return user;
    });

    const roles: RoleCode[] = [ROLE_CODES.CUSTOMER];
    const permissions = customerRole.rolePermissions.map(
      (rp) => rp.permission.key as PermissionKey,
    );

    const accessToken = signAccessToken({
      sub: createdUser.id,
      roles,
      sid: sessionId,
      tv: createdUser.tokenVersion,
    });

    return {
      accessToken,
      refreshToken: rawRefreshToken,
      refreshMaxAgeMs,
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
      user: {
        id: createdUser.id,
        email: createdUser.email,
        full_name: createdUser.fullName,
        roles,
        permissions,
        avatar_url: createdUser.avatarUrl,
      },
    };
  }

  async login(
    input: { email: string; password: string; remember_me?: boolean },
    meta: RequestMeta,
  ): Promise<AuthSessionResult> {
    const email = input.email.trim().toLowerCase();

    const user = await this.prisma.user.findFirst({
      where: { email, deletedAt: null },
      include: {
        userRoles: {
          include: {
            role: {
              include: {
                rolePermissions: { include: { permission: true } },
              },
            },
          },
        },
      },
    });

    // Check active brute-force temporary lock (HTTP 429, never changes users.status)
    if (user?.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((user.lockedUntil.getTime() - Date.now()) / 1000),
      );
      throw new BusinessException(
        'AUTH_BRUTE_FORCE_LOCKED',
        `Tài khoản tạm khóa bảo vệ do nhập sai mật khẩu quá ${MAX_FAILED_LOGINS} lần. Vui lòng thử lại sau ${Math.ceil(retryAfterSeconds / 60)} phút.`,
        HttpStatus.TOO_MANY_REQUESTS,
        [
          {
            locked_until: user.lockedUntil.toISOString(),
            retry_after_seconds: retryAfterSeconds,
          },
        ],
      );
    }

    const passwordMatched = await verifyPassword(
      input.password,
      user?.passwordHash ?? null,
    );

    if (!user || !passwordMatched) {
      if (user) {
        const lockExpired =
          user.lockedUntil !== null && user.lockedUntil.getTime() <= Date.now();
        const nextFailedCount = (lockExpired ? 0 : user.failedLoginCount) + 1;
        const shouldLock = nextFailedCount >= MAX_FAILED_LOGINS;
        const lockedUntil = shouldLock
          ? new Date(Date.now() + LOCKOUT_DURATION_MS)
          : null;

        await this.prisma.user.update({
          where: { id: user.id },
          data: {
            failedLoginCount: nextFailedCount,
            ...(shouldLock
              ? { lockedUntil }
              : lockExpired
                ? { lockedUntil: null }
                : {}),
          },
        });

        if (shouldLock && lockedUntil) {
          throw new BusinessException(
            'AUTH_BRUTE_FORCE_LOCKED',
            `Tài khoản tạm khóa bảo vệ 15 phút do nhập sai mật khẩu ${MAX_FAILED_LOGINS} lần liên tiếp.`,
            HttpStatus.TOO_MANY_REQUESTS,
            [
              {
                locked_until: lockedUntil.toISOString(),
                retry_after_seconds: Math.ceil(LOCKOUT_DURATION_MS / 1000),
              },
            ],
          );
        }
      }

      throw new BusinessException(
        'AUTH_INVALID_CREDENTIALS',
        'Email hoặc mật khẩu không chính xác.',
        HttpStatus.UNAUTHORIZED,
      );
    }

    if (user.status === 'PENDING_VERIFICATION') {
      throw new BusinessException(
        'AUTH_EMAIL_NOT_VERIFIED',
        'Tài khoản chưa được xác thực email.',
        HttpStatus.FORBIDDEN,
      );
    }

    if (user.status === 'LOCKED') {
      throw new BusinessException(
        'AUTH_ACCOUNT_LOCKED',
        'Tài khoản của bạn đã bị khóa. Vui lòng liên hệ bộ phận CSKH.',
        HttpStatus.FORBIDDEN,
      );
    }

    const sessionId = uuidv7();
    const familyId = uuidv7();
    const rawRefreshToken = generateRefreshToken();
    const refreshTokenHash = hashRefreshToken(rawRefreshToken);
    const ttlDays = input.remember_me
      ? REFRESH_TTL_DAYS_REMEMBER
      : REFRESH_TTL_DAYS_DEFAULT;
    const refreshMaxAgeMs = ttlDays * 24 * 60 * 60 * 1000;
    const expiresAt = new Date(Date.now() + refreshMaxAgeMs);

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: {
          failedLoginCount: 0,
          lockedUntil: null,
          lastLoginAt: new Date(),
        },
      });

      await tx.userSession.create({
        data: {
          id: sessionId,
          userId: user.id,
          familyId,
          refreshTokenHash,
          status: 'ACTIVE',
          ipAddress: meta.ipAddress?.slice(0, 45) ?? null,
          userAgent: meta.userAgent?.slice(0, 500) ?? null,
          expiresAt,
        },
      });
    });

    const { roles, permissions } = extractRolesAndPermissions(user);
    const accessToken = signAccessToken({
      sub: user.id,
      roles,
      sid: sessionId,
      tv: user.tokenVersion,
    });

    return {
      accessToken,
      refreshToken: rawRefreshToken,
      refreshMaxAgeMs,
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
      user: {
        id: user.id,
        email: user.email,
        full_name: user.fullName,
        roles,
        permissions,
        avatar_url: user.avatarUrl,
      },
    };
  }

  async refresh(
    rawRefreshToken: string | undefined,
    meta: RequestMeta,
  ): Promise<AuthSessionResult> {
    if (!rawRefreshToken) {
      throw new BusinessException(
        'AUTH_TOKEN_INVALID',
        'Không tìm thấy phiên làm mới hợp lệ.',
        HttpStatus.UNAUTHORIZED,
      );
    }

    const tokenHash = hashRefreshToken(rawRefreshToken);

    return this.prisma.$transaction(async (tx) => {
      // Acquire row-level lock on the session in PostgreSQL to serialize concurrent refreshes
      if (typeof tx.$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM user_sessions WHERE refresh_token_hash = ${tokenHash} FOR UPDATE`;
      }

      const session = await tx.userSession.findUnique({
        where: { refreshTokenHash: tokenHash },
      });

      if (!session) {
        throw new BusinessException(
          'AUTH_TOKEN_INVALID',
          'Refresh token không hợp lệ.',
          HttpStatus.UNAUTHORIZED,
        );
      }

      // Reuse detection: a previously rotated refresh token was replayed
      if (session.status === 'ROTATED') {
        const elapsedMs = session.rotatedAt
          ? Date.now() - session.rotatedAt.getTime()
          : Number.POSITIVE_INFINITY;

        if (elapsedMs > ROTATION_GRACE_PERIOD_MS) {
          await tx.userSession.updateMany({
            where: { familyId: session.familyId },
            data: { status: 'COMPROMISED' },
          });
          this.logger.warn(
            JSON.stringify({
              event: 'AUTH_REFRESH_REUSE_DETECTED',
              userId: session.userId,
              familyId: session.familyId,
              ipAddress: meta.ipAddress ?? null,
            }),
          );
          throw new BusinessException(
            'AUTH_REFRESH_REUSE_DETECTED',
            'Phát hiện tái sử dụng phiên cũ. Toàn bộ phiên đăng nhập liên quan đã bị thu hồi để bảo vệ tài khoản.',
            HttpStatus.UNAUTHORIZED,
          );
        }

        throw new BusinessException(
          'AUTH_TOKEN_INVALID',
          'Phiên làm mới đã được xoay vòng.',
          HttpStatus.UNAUTHORIZED,
          [{ reason: 'ROTATION_GRACE_PERIOD' }],
        );
      }

      if (
        session.status !== 'ACTIVE' ||
        session.expiresAt.getTime() <= Date.now()
      ) {
        throw new BusinessException(
          'AUTH_TOKEN_INVALID',
          'Phiên làm mới đã hết hạn hoặc bị thu hồi.',
          HttpStatus.UNAUTHORIZED,
        );
      }

      const user = await tx.user.findFirst({
        where: { id: session.userId, deletedAt: null },
        include: {
          userRoles: {
            include: {
              role: {
                include: {
                  rolePermissions: { include: { permission: true } },
                },
              },
            },
          },
        },
      });

      if (!user) {
        throw new BusinessException(
          'AUTH_TOKEN_INVALID',
          'Tài khoản không tồn tại.',
          HttpStatus.UNAUTHORIZED,
        );
      }

      if (user.status === 'LOCKED') {
        throw new BusinessException(
          'AUTH_ACCOUNT_LOCKED',
          'Tài khoản của bạn đã bị khóa. Vui lòng liên hệ bộ phận CSKH.',
          HttpStatus.FORBIDDEN,
        );
      }

      if (user.status !== 'ACTIVE') {
        throw new BusinessException(
          'AUTH_EMAIL_NOT_VERIFIED',
          'Tài khoản chưa được xác thực email.',
          HttpStatus.FORBIDDEN,
        );
      }

      const now = new Date();
      await tx.userSession.update({
        where: { id: session.id },
        data: { status: 'ROTATED', rotatedAt: now },
      });

      const nextSessionId = uuidv7();
      const nextRawRefreshToken = generateRefreshToken();
      const nextRefreshHash = hashRefreshToken(nextRawRefreshToken);
      const refreshMaxAgeMs = Math.max(
        60_000,
        session.expiresAt.getTime() - now.getTime(),
      );

      await tx.userSession.create({
        data: {
          id: nextSessionId,
          userId: user.id,
          familyId: session.familyId,
          refreshTokenHash: nextRefreshHash,
          status: 'ACTIVE',
          ipAddress: meta.ipAddress?.slice(0, 45) ?? session.ipAddress,
          userAgent: meta.userAgent?.slice(0, 500) ?? session.userAgent,
          expiresAt: session.expiresAt,
        },
      });

      const { roles, permissions } = extractRolesAndPermissions(user);
      const accessToken = signAccessToken({
        sub: user.id,
        roles,
        sid: nextSessionId,
        tv: user.tokenVersion,
      });

      return {
        accessToken,
        refreshToken: nextRawRefreshToken,
        refreshMaxAgeMs,
        expiresIn: ACCESS_TOKEN_TTL_SECONDS,
        user: {
          id: user.id,
          email: user.email,
          full_name: user.fullName,
          roles,
          permissions,
          avatar_url: user.avatarUrl,
        },
      };
    });
  }

  async logout(user: AuthenticatedUser): Promise<{ revoked_session_id: string }> {
    await this.prisma.userSession.updateMany({
      where: { id: user.sessionId, userId: user.id },
      data: { status: 'REVOKED' },
    });
    return { revoked_session_id: user.sessionId };
  }

  async logoutAll(user: AuthenticatedUser): Promise<{ revoked_all: true }> {
    await this.prisma.$transaction(async (tx) => {
      await tx.userSession.updateMany({
        where: {
          userId: user.id,
          status: { in: ['ACTIVE', 'ROTATED'] },
        },
        data: { status: 'REVOKED' },
      });

      await tx.user.update({
        where: { id: user.id },
        data: { tokenVersion: { increment: 1 } },
      });
    });

    return { revoked_all: true };
  }
}
