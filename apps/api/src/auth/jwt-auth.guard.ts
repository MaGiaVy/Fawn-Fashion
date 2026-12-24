import { CanActivate, ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import * as jwt from 'jsonwebtoken';
import { BusinessException } from '../common/api-response';
import { PrismaService } from '../prisma/prisma.service';
import type { AccessTokenPayload, AuthenticatedRequest } from './auth.types';
import type { PermissionKey, RoleCode } from './rbac.constants';

export function getJwtAccessSecret(): string {
  const secret = process.env.JWT_ACCESS_SECRET;
  if (secret && secret.length >= 32) return secret;
  throw new Error('JWT_ACCESS_SECRET is required and must be at least 32 characters');
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new BusinessException(
        'AUTH_TOKEN_INVALID',
        'Vui lòng đăng nhập để tiếp tục.',
        HttpStatus.UNAUTHORIZED,
      );
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      throw new BusinessException(
        'AUTH_TOKEN_INVALID',
        'Token xác thực không hợp lệ.',
        HttpStatus.UNAUTHORIZED,
      );
    }

    let payload: AccessTokenPayload;
    try {
      payload = jwt.verify(token, getJwtAccessSecret()) as AccessTokenPayload;
    } catch (err) {
      if (err instanceof jwt.TokenExpiredError) {
        throw new BusinessException(
          'AUTH_TOKEN_EXPIRED',
          'Phiên đăng nhập đã hết hạn, vui lòng làm mới phiên.',
          HttpStatus.UNAUTHORIZED,
        );
      }
      throw new BusinessException(
        'AUTH_TOKEN_INVALID',
        'Token xác thực không hợp lệ.',
        HttpStatus.UNAUTHORIZED,
      );
    }

    if (!payload.sub || !payload.sid || typeof payload.tv !== 'number') {
      throw new BusinessException(
        'AUTH_TOKEN_INVALID',
        'Token xác thực không hợp lệ.',
        HttpStatus.UNAUTHORIZED,
      );
    }

    const [user, session] = await Promise.all([
      this.prisma.user.findFirst({
        where: { id: payload.sub, deletedAt: null },
        include: {
          userRoles: {
            include: {
              role: {
                include: {
                  rolePermissions: {
                    include: { permission: true },
                  },
                },
              },
            },
          },
        },
      }),
      this.prisma.userSession.findUnique({
        where: { id: payload.sid },
      }),
    ]);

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

    if (user.status === 'PENDING_VERIFICATION') {
      throw new BusinessException(
        'AUTH_EMAIL_NOT_VERIFIED',
        'Tài khoản chưa được xác thực email.',
        HttpStatus.FORBIDDEN,
      );
    }

    if (user.tokenVersion !== payload.tv) {
      throw new BusinessException(
        'AUTH_TOKEN_INVALID',
        'Phiên đăng nhập đã bị thu hồi.',
        HttpStatus.UNAUTHORIZED,
      );
    }

    if (
      !session ||
      session.userId !== user.id ||
      session.status !== 'ACTIVE' ||
      session.expiresAt.getTime() <= Date.now()
    ) {
      throw new BusinessException(
        'AUTH_TOKEN_INVALID',
        'Phiên đăng nhập không còn hiệu lực.',
        HttpStatus.UNAUTHORIZED,
      );
    }

    const roles = user.userRoles.map((ur) => ur.role.code as RoleCode);
    const permissionSet = new Set<PermissionKey>();
    for (const ur of user.userRoles) {
      for (const rp of ur.role.rolePermissions) {
        permissionSet.add(rp.permission.key as PermissionKey);
      }
    }

    req.user = {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      avatarUrl: user.avatarUrl,
      roles,
      permissions: Array.from(permissionSet),
      sessionId: session.id,
      tokenVersion: user.tokenVersion,
    };

    return true;
  }
}
