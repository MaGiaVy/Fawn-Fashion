import { CanActivate, ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { BusinessException } from '../common/api-response';
import type { AuthenticatedRequest } from './auth.types';
import { PERMISSIONS_KEY } from './decorators';
import { ROLE_CODES, type PermissionKey } from './rbac.constants';

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<PermissionKey[]>(PERMISSIONS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!required || required.length === 0) {
      return true;
    }

    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = req.user;
    if (!user) {
      throw new BusinessException(
        'AUTH_TOKEN_INVALID',
        'Vui lòng đăng nhập để tiếp tục.',
        HttpStatus.UNAUTHORIZED,
      );
    }

    if (user.roles.includes(ROLE_CODES.SUPER_ADMIN)) {
      return true;
    }

    const hasAll = required.every((perm) => user.permissions.includes(perm));
    if (!hasAll) {
      throw new BusinessException(
        'AUTH_FORBIDDEN',
        'Bạn không có quyền thực hiện thao tác này.',
        HttpStatus.FORBIDDEN,
      );
    }

    return true;
  }
}
