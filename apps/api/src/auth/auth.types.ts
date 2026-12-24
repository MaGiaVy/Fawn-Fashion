import type { Request } from 'express';
import type { PermissionKey, RoleCode } from './rbac.constants';

export interface AccessTokenPayload {
  sub: string;
  roles: RoleCode[];
  sid: string;
  tv: number;
  iat?: number;
  exp?: number;
}

export interface AuthenticatedUser {
  id: string;
  email: string;
  fullName: string;
  avatarUrl: string | null;
  roles: RoleCode[];
  permissions: PermissionKey[];
  sessionId: string;
  tokenVersion: number;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthenticatedUser;
  cookies: Record<string, string | undefined>;
}
