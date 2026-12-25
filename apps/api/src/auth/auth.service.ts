import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import * as jwt from 'jsonwebtoken';
import { BusinessException } from '../common/api-response';
import { uuidv7 } from '../common/uuidv7';
import { JOB_QUEUE, type JobQueue } from '../job-queue/job-queue.interface';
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
export const EMAIL_VERIFY_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours (BR-01-03)
export const PASSWORD_RESET_TTL_MS = 15 * 60 * 1000; // 15 minutes (BR-01-03)
export const RESEND_VERIFICATION_COOLDOWN_MS = 60 * 1000; // 60 seconds (FR-01-02)
export const RESEND_VERIFICATION_MAX_PER_24H = 5; // 5 resends per 24h (FR-01-02)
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

export interface RegisterResult {
  requires_email_verification: true;
  message: string;
  user: {
    id: string;
    email: string;
    full_name: string;
    status: 'PENDING_VERIFICATION';
    roles: RoleCode[];
    avatar_url: string | null;
  };
}

export function hashRefreshToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

export function hashAuthToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

export function generateRefreshToken(): string {
  return randomBytes(48).toString('base64url');
}

export function generateAuthToken(): string {
  return randomBytes(32).toString('hex');
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getAppBaseUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000').replace(
    /\/+$/,
    '',
  );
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

  constructor(
    private readonly prisma: PrismaService,
    @Inject(JOB_QUEUE) private readonly jobQueue: JobQueue,
  ) {}

  async register(input: {
    full_name: string;
    email: string;
    password: string;
    accept_terms: boolean;
  }): Promise<RegisterResult> {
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
    });
    if (!customerRole) {
      throw new BusinessException(
        'INTERNAL_SERVER_ERROR',
        'Hệ thống chưa khởi tạo vai trò CUSTOMER.',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }

    const userId = uuidv7();
    const tokenId = uuidv7();
    const rawVerifyToken = generateAuthToken();
    const tokenHash = hashAuthToken(rawVerifyToken);
    const expiresAt = new Date(Date.now() + EMAIL_VERIFY_TTL_MS);

    const createdUser = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          id: userId,
          email,
          passwordHash,
          fullName,
          status: 'PENDING_VERIFICATION',
          tokenVersion: 1,
          failedLoginCount: 0,
          userRoles: {
            create: { roleId: customerRole.id },
          },
        },
      });

      await tx.authToken.create({
        data: {
          id: tokenId,
          userId: user.id,
          tokenType: 'EMAIL_VERIFY',
          tokenHash,
          expiresAt,
        },
      });

      return user;
    });

    await this.enqueueVerificationEmail(
      tokenId,
      createdUser.email,
      createdUser.fullName,
      rawVerifyToken,
    );

    return {
      requires_email_verification: true,
      message:
        'Đăng ký thành công. Vui lòng kiểm tra hộp thư để xác thực Email trong vòng 24 giờ.',
      user: {
        id: createdUser.id,
        email: createdUser.email,
        full_name: createdUser.fullName,
        status: 'PENDING_VERIFICATION',
        roles: [ROLE_CODES.CUSTOMER],
        avatar_url: createdUser.avatarUrl,
      },
    };
  }

  async verifyEmail(
    rawToken: string,
  ): Promise<{ verified: true; message: string }> {
    const trimmed = rawToken.trim();
    if (!trimmed) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Liên kết xác thực không hợp lệ hoặc đã hết hạn.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const tokenHash = hashAuthToken(trimmed);
    const now = new Date();

    await this.prisma.$transaction(async (tx) => {
      const record = await tx.authToken.findUnique({
        where: { tokenHash },
        include: { user: true },
      });

      if (
        !record ||
        record.tokenType !== 'EMAIL_VERIFY' ||
        record.usedAt !== null ||
        record.expiresAt.getTime() <= now.getTime() ||
        !record.user ||
        record.user.deletedAt !== null
      ) {
        throw new BusinessException(
          'VALIDATION_ERROR',
          'Liên kết xác thực không hợp lệ hoặc đã hết hạn.',
          HttpStatus.BAD_REQUEST,
        );
      }

      if (record.user.status === 'LOCKED') {
        throw new BusinessException(
          'AUTH_ACCOUNT_LOCKED',
          'Tài khoản của bạn đã bị khóa. Vui lòng liên hệ bộ phận CSKH.',
          HttpStatus.FORBIDDEN,
        );
      }

      const consumed = await tx.authToken.updateMany({
        where: { id: record.id, usedAt: null },
        data: { usedAt: now },
      });
      if (consumed.count !== 1) {
        throw new BusinessException(
          'VALIDATION_ERROR',
          'Liên kết xác thực không hợp lệ hoặc đã hết hạn.',
          HttpStatus.BAD_REQUEST,
        );
      }

      await tx.authToken.updateMany({
        where: {
          userId: record.userId,
          tokenType: 'EMAIL_VERIFY',
          usedAt: null,
        },
        data: { usedAt: now },
      });

      await tx.user.update({
        where: { id: record.userId },
        data: {
          status: 'ACTIVE',
          emailVerifiedAt: record.user.emailVerifiedAt ?? now,
        },
      });
    });

    return {
      verified: true,
      message: 'Xác thực email thành công. Bạn có thể đăng nhập ngay bây giờ.',
    };
  }

  async resendVerification(emailInput: string): Promise<{
    sent: true;
    cooldown_seconds: number;
    message: string;
  }> {
    const email = emailInput.trim().toLowerCase();
    const genericResponse = {
      sent: true as const,
      cooldown_seconds: Math.round(RESEND_VERIFICATION_COOLDOWN_MS / 1000),
      message:
        'Nếu tài khoản đang chờ xác thực, liên kết xác thực mới đã được gửi vào hộp thư của bạn.',
    };

    const user = await this.prisma.user.findFirst({
      where: { email, deletedAt: null },
      select: { id: true, email: true, fullName: true, status: true },
    });

    if (!user || user.status !== 'PENDING_VERIFICATION') {
      return genericResponse;
    }

    const now = new Date();
    const windowStart = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const recentTokens = await this.prisma.authToken.findMany({
      where: {
        userId: user.id,
        tokenType: 'EMAIL_VERIFY',
        createdAt: { gte: windowStart },
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true, createdAt: true },
    });

    // Anti-enumeration: suppress duplicate sends during 60s cooldown or > 5 resends/24h without leaking PENDING_VERIFICATION via distinct 429
    const latest = recentTokens[0];
    if (latest) {
      const elapsedMs = now.getTime() - latest.createdAt.getTime();
      if (elapsedMs < RESEND_VERIFICATION_COOLDOWN_MS) {
        return genericResponse;
      }
    }

    // 1 initial registration token + max 5 resends within 24 hours
    if (recentTokens.length >= RESEND_VERIFICATION_MAX_PER_24H + 1) {
      return genericResponse;
    }

    const tokenId = uuidv7();
    const rawVerifyToken = generateAuthToken();
    const tokenHash = hashAuthToken(rawVerifyToken);
    const expiresAt = new Date(now.getTime() + EMAIL_VERIFY_TTL_MS);

    await this.prisma.$transaction(async (tx) => {
      await tx.authToken.updateMany({
        where: {
          userId: user.id,
          tokenType: 'EMAIL_VERIFY',
          usedAt: null,
        },
        data: { usedAt: now },
      });

      await tx.authToken.create({
        data: {
          id: tokenId,
          userId: user.id,
          tokenType: 'EMAIL_VERIFY',
          tokenHash,
          expiresAt,
        },
      });
    });

    await this.enqueueVerificationEmail(
      tokenId,
      user.email,
      user.fullName,
      rawVerifyToken,
    );

    return genericResponse;
  }

  async forgotPassword(
    emailInput: string,
  ): Promise<{ sent: true; message: string }> {
    const email = emailInput.trim().toLowerCase();
    const genericResponse = {
      sent: true as const,
      message:
        'Nếu Email tồn tại trong hệ thống, liên kết đặt lại mật khẩu đã được gửi.',
    };

    const user = await this.prisma.user.findFirst({
      where: { email, deletedAt: null },
      select: { id: true, email: true, fullName: true, status: true },
    });

    if (!user || user.status !== 'ACTIVE') {
      return genericResponse;
    }

    const now = new Date();
    const tokenId = uuidv7();
    const rawResetToken = generateAuthToken();
    const tokenHash = hashAuthToken(rawResetToken);
    const expiresAt = new Date(now.getTime() + PASSWORD_RESET_TTL_MS);

    await this.prisma.$transaction(async (tx) => {
      await tx.authToken.updateMany({
        where: {
          userId: user.id,
          tokenType: 'PASSWORD_RESET',
          usedAt: null,
        },
        data: { usedAt: now },
      });

      await tx.authToken.create({
        data: {
          id: tokenId,
          userId: user.id,
          tokenType: 'PASSWORD_RESET',
          tokenHash,
          expiresAt,
        },
      });
    });

    const resetUrl = `${getAppBaseUrl()}/reset-password?token=${encodeURIComponent(rawResetToken)}`;
    const safeName = escapeHtml(user.fullName);

    await this.jobQueue.enqueue({
      jobType: 'email.send',
      dedupeKey: `password-reset:${tokenId}`,
      payload: {
        to: [{ email: user.email, name: user.fullName }],
        subject: 'Fawn Atelier — Đặt lại mật khẩu tài khoản (hiệu lực 15 phút)',
        htmlContent: `<p>Xin chào ${safeName},</p><p>Chúng tôi nhận được yêu cầu đặt lại mật khẩu cho tài khoản Fawn của bạn.</p><p><a href="${resetUrl}">Nhấn vào đây để đặt lại mật khẩu</a></p><p>Liên kết chỉ dùng 1 lần và có hiệu lực trong 15 phút. Nếu bạn không yêu cầu, vui lòng bỏ qua email này.</p>`,
        textContent: `Xin chào ${user.fullName}, mở liên kết sau để đặt lại mật khẩu Fawn (hiệu lực 15 phút): ${resetUrl}`,
      },
    });

    return genericResponse;
  }

  async resetPassword(input: {
    token: string;
    new_password: string;
    confirm_password: string;
  }): Promise<{ reset: true; message: string }> {
    if (input.new_password !== input.confirm_password) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Mật khẩu xác nhận không trùng khớp.',
        HttpStatus.BAD_REQUEST,
        [{ field: 'confirm_password', reason: 'Không trùng mật khẩu mới' }],
      );
    }

    const trimmedToken = input.token.trim();
    if (!trimmedToken) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Liên kết đặt lại mật khẩu không hợp lệ hoặc đã hết hạn.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const tokenHash = hashAuthToken(trimmedToken);
    const now = new Date();

    const preCheck = await this.prisma.authToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (
      !preCheck ||
      preCheck.tokenType !== 'PASSWORD_RESET' ||
      preCheck.usedAt !== null ||
      preCheck.expiresAt.getTime() <= now.getTime() ||
      !preCheck.user ||
      preCheck.user.deletedAt !== null
    ) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Liên kết đặt lại mật khẩu không hợp lệ hoặc đã hết hạn.',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (preCheck.user.status === 'LOCKED') {
      throw new BusinessException(
        'AUTH_ACCOUNT_LOCKED',
        'Tài khoản của bạn đã bị khóa. Vui lòng liên hệ bộ phận CSKH.',
        HttpStatus.FORBIDDEN,
      );
    }

    validatePasswordPolicy(input.new_password, preCheck.user.email);
    const newPasswordHash = await hashPassword(input.new_password);

    await this.prisma.$transaction(async (tx) => {
      const txNow = new Date();
      const fresh = await tx.authToken.findUnique({
        where: { tokenHash },
        include: { user: true },
      });

      if (
        !fresh ||
        fresh.tokenType !== 'PASSWORD_RESET' ||
        fresh.usedAt !== null ||
        fresh.expiresAt.getTime() <= txNow.getTime() ||
        !fresh.user ||
        fresh.user.deletedAt !== null
      ) {
        throw new BusinessException(
          'VALIDATION_ERROR',
          'Liên kết đặt lại mật khẩu không hợp lệ hoặc đã hết hạn.',
          HttpStatus.BAD_REQUEST,
        );
      }

      if (fresh.user.status === 'LOCKED') {
        throw new BusinessException(
          'AUTH_ACCOUNT_LOCKED',
          'Tài khoản của bạn đã bị khóa. Vui lòng liên hệ bộ phận CSKH.',
          HttpStatus.FORBIDDEN,
        );
      }

      const consumed = await tx.authToken.updateMany({
        where: { id: fresh.id, usedAt: null, expiresAt: { gt: txNow } },
        data: { usedAt: txNow },
      });
      if (consumed.count !== 1) {
        throw new BusinessException(
          'VALIDATION_ERROR',
          'Liên kết đặt lại mật khẩu không hợp lệ hoặc đã hết hạn.',
          HttpStatus.BAD_REQUEST,
        );
      }

      await tx.authToken.updateMany({
        where: {
          userId: fresh.userId,
          tokenType: 'PASSWORD_RESET',
          usedAt: null,
        },
        data: { usedAt: txNow },
      });

      await tx.user.update({
        where: { id: fresh.userId },
        data: {
          passwordHash: newPasswordHash,
          tokenVersion: { increment: 1 },
          failedLoginCount: 0,
          lockedUntil: null,
        },
      });

      await tx.userSession.updateMany({
        where: {
          userId: fresh.userId,
          status: { in: ['ACTIVE', 'ROTATED'] },
        },
        data: { status: 'REVOKED' },
      });
    });

    const safeName = escapeHtml(preCheck.user.fullName);
    await this.jobQueue.enqueue({
      jobType: 'email.send',
      dedupeKey: `password-reset-notice:${preCheck.id}`,
      payload: {
        to: [{ email: preCheck.user.email, name: preCheck.user.fullName }],
        subject: 'Fawn Atelier — Mật khẩu của bạn vừa được đặt lại',
        htmlContent: `<p>Xin chào ${safeName},</p><p>Mật khẩu tài khoản Fawn của bạn vừa được đặt lại thành công và toàn bộ phiên đăng nhập cũ đã bị thu hồi.</p><p>Nếu bạn không thực hiện thao tác này, vui lòng liên hệ CSKH Fawn ngay lập tức.</p>`,
        textContent: `Xin chào ${preCheck.user.fullName}, mật khẩu tài khoản Fawn của bạn vừa được đặt lại và toàn bộ phiên cũ đã bị thu hồi.`,
      },
    });

    return {
      reset: true,
      message:
        'Đặt lại mật khẩu thành công. Toàn bộ phiên đăng nhập cũ đã được thu hồi.',
    };
  }

  async changePassword(
    user: AuthenticatedUser,
    input: {
      current_password?: string;
      new_password: string;
      confirm_password: string;
    },
  ): Promise<{ changed: true; access_token: string; expires_in: number }> {
    if (input.new_password !== input.confirm_password) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Mật khẩu xác nhận không trùng khớp.',
        HttpStatus.BAD_REQUEST,
        [{ field: 'confirm_password', reason: 'Không trùng mật khẩu mới' }],
      );
    }

    const dbUser = await this.prisma.user.findFirst({
      where: { id: user.id, deletedAt: null },
      select: { id: true, email: true, passwordHash: true, tokenVersion: true },
    });
    if (!dbUser) {
      throw new BusinessException(
        'AUTH_TOKEN_INVALID',
        'Tài khoản không tồn tại.',
        HttpStatus.UNAUTHORIZED,
      );
    }

    if (dbUser.passwordHash) {
      if (!input.current_password) {
        throw new BusinessException(
          'VALIDATION_ERROR',
          'Vui lòng nhập mật khẩu hiện tại.',
          HttpStatus.BAD_REQUEST,
          [{ field: 'current_password', reason: 'Bắt buộc nhập mật khẩu hiện tại' }],
        );
      }

      const matched = await verifyPassword(
        input.current_password,
        dbUser.passwordHash,
      );
      if (!matched) {
        throw new BusinessException(
          'AUTH_INVALID_CREDENTIALS',
          'Mật khẩu hiện tại không chính xác.',
          HttpStatus.UNAUTHORIZED,
        );
      }

      if (input.new_password === input.current_password) {
        throw new BusinessException(
          'VALIDATION_ERROR',
          'Mật khẩu mới phải khác mật khẩu hiện tại.',
          HttpStatus.BAD_REQUEST,
          [{ field: 'new_password', reason: 'Trùng mật khẩu hiện tại' }],
        );
      }
    }

    validatePasswordPolicy(input.new_password, dbUser.email);
    const nextHash = await hashPassword(input.new_password);

    const nextTokenVersion = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.user.update({
        where: { id: dbUser.id },
        data: {
          passwordHash: nextHash,
          tokenVersion: { increment: 1 },
        },
        select: { tokenVersion: true },
      });

      // Revoke all other sessions while preserving the current session (BR-01-08)
      await tx.userSession.updateMany({
        where: {
          userId: dbUser.id,
          id: { not: user.sessionId },
          status: { in: ['ACTIVE', 'ROTATED'] },
        },
        data: { status: 'REVOKED' },
      });

      return updated.tokenVersion;
    });

    const accessToken = signAccessToken({
      sub: user.id,
      roles: user.roles,
      sid: user.sessionId,
      tv: nextTokenVersion,
    });

    return {
      changed: true,
      access_token: accessToken,
      expires_in: ACCESS_TOKEN_TTL_SECONDS,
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

  private async enqueueVerificationEmail(
    tokenId: string,
    email: string,
    fullName: string,
    rawToken: string,
  ): Promise<void> {
    const verifyUrl = `${getAppBaseUrl()}/verify-email?token=${encodeURIComponent(rawToken)}`;
    const safeName = escapeHtml(fullName);

    await this.jobQueue.enqueue({
      jobType: 'email.send',
      dedupeKey: `email-verify:${tokenId}`,
      payload: {
        to: [{ email, name: fullName }],
        subject: 'Fawn Atelier — Xác thực địa chỉ Email (hiệu lực 24 giờ)',
        htmlContent: `<p>Xin chào ${safeName},</p><p>Cảm ơn bạn đã mở thẻ hội viên tại Fawn Atelier.</p><p><a href="${verifyUrl}">Nhấn vào đây để xác thực Email của bạn</a></p><p>Liên kết có hiệu lực trong vòng 24 giờ và chỉ sử dụng 1 lần.</p>`,
        textContent: `Xin chào ${fullName}, mở liên kết sau để xác thực Email Fawn (hiệu lực 24 giờ): ${verifyUrl}`,
      },
    });
  }
}
