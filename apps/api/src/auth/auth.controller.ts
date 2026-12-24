import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  IsBoolean,
  IsEmail,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { BusinessException, okResponse } from '../common/api-response';
import {
  AuthService,
  REFRESH_COOKIE_NAME,
  REFRESH_COOKIE_PATH,
} from './auth.service';
import type { AuthenticatedRequest, AuthenticatedUser } from './auth.types';
import { CurrentUser } from './decorators';
import { JwtAuthGuard } from './jwt-auth.guard';

export class RegisterDto {
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  full_name!: string;

  @IsEmail()
  @MaxLength(255)
  email!: string;

  @IsString()
  @MinLength(10)
  @MaxLength(128)
  password!: string;

  @IsBoolean()
  accept_terms!: boolean;
}

export class LoginDto {
  @IsEmail()
  @MaxLength(255)
  email!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password!: string;

  @IsOptional()
  @IsBoolean()
  remember_me?: boolean;
}

function setRefreshCookie(res: Response, token: string, maxAgeMs: number): void {
  const isProd = process.env.NODE_ENV === 'production';
  res.cookie(REFRESH_COOKIE_NAME, token, {
    httpOnly: true,
    secure: isProd,
    sameSite: 'lax',
    path: REFRESH_COOKIE_PATH,
    maxAge: maxAgeMs,
  });
}

function clearRefreshCookie(res: Response): void {
  const isProd = process.env.NODE_ENV === 'production';
  res.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: true,
    secure: isProd,
    sameSite: 'lax',
    path: REFRESH_COOKIE_PATH,
  });
}

function extractRequestMeta(req: AuthenticatedRequest) {
  return {
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  };
}

const TERMINAL_REFRESH_ERROR_CODES = new Set([
  'AUTH_TOKEN_INVALID',
  'AUTH_REFRESH_REUSE_DETECTED',
  'AUTH_ACCOUNT_LOCKED',
  'AUTH_EMAIL_NOT_VERIFIED',
]);

function shouldClearRefreshCookieOnError(err: unknown): boolean {
  if (!(err instanceof BusinessException)) return false;
  if (!TERMINAL_REFRESH_ERROR_CODES.has(err.errorCode)) return false;
  const body = err.getResponse() as {
    error?: { details?: Array<{ reason?: string }> };
  };
  const isGracePeriod = body.error?.details?.some(
    (d) => d.reason === 'ROTATION_GRACE_PERIOD',
  );
  return !isGracePeriod;
}

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('register')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async register(
    @Body() dto: RegisterDto,
    @Req() req: AuthenticatedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.auth.register(dto, extractRequestMeta(req));
    setRefreshCookie(res, result.refreshToken, result.refreshMaxAgeMs);
    return okResponse({
      access_token: result.accessToken,
      expires_in: result.expiresIn,
      user: result.user,
    });
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async login(
    @Body() dto: LoginDto,
    @Req() req: AuthenticatedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.auth.login(dto, extractRequestMeta(req));
    setRefreshCookie(res, result.refreshToken, result.refreshMaxAgeMs);
    return okResponse({
      access_token: result.accessToken,
      expires_in: result.expiresIn,
      user: result.user,
    });
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async refresh(
    @Req() req: AuthenticatedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    // CSRF protection for cookie-authenticated refresh endpoint (docs/security_spec.md §2.5)
    if (!req.headers['x-requested-with']) {
      throw new BusinessException(
        'AUTH_FORBIDDEN',
        'Thiếu header chống CSRF (X-Requested-With).',
        HttpStatus.FORBIDDEN,
      );
    }

    const rawRefreshToken = req.cookies?.[REFRESH_COOKIE_NAME];
    try {
      const result = await this.auth.refresh(
        rawRefreshToken,
        extractRequestMeta(req),
      );
      setRefreshCookie(res, result.refreshToken, result.refreshMaxAgeMs);
      return okResponse({
        access_token: result.accessToken,
        expires_in: result.expiresIn,
        user: result.user,
      });
    } catch (err) {
      if (shouldClearRefreshCookieOnError(err)) {
        clearRefreshCookie(res);
      }
      throw err;
    }
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  async logout(
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    const data = await this.auth.logout(user);
    clearRefreshCookie(res);
    return okResponse(data);
  }

  @Post('logout-all')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  async logoutAll(
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    const data = await this.auth.logoutAll(user);
    clearRefreshCookie(res);
    return okResponse(data);
  }
}

@Controller('users')
export class UsersMeController {
  @Get('me')
  @UseGuards(JwtAuthGuard)
  me(@CurrentUser() user: AuthenticatedUser) {
    return okResponse({
      id: user.id,
      email: user.email,
      full_name: user.fullName,
      avatar_url: user.avatarUrl,
      roles: user.roles,
      permissions: user.permissions,
    });
  }
}
