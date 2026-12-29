import {
  Body,
  Controller,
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
  Matches,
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
import { CartService } from '../cart/cart.service';
import {
  clearAnonymousSessionCookie,
  extractAnonymousSessionId,
} from '../cart/cart.types';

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

export class VerifyEmailDto {
  @IsString()
  @MinLength(32)
  @MaxLength(128)
  @Matches(/^[a-f0-9]+$/i, { message: 'Token xác thực không hợp lệ.' })
  token!: string;
}

export class EmailOnlyDto {
  @IsEmail()
  @MaxLength(255)
  email!: string;
}

export class ResetPasswordDto {
  @IsString()
  @MinLength(32)
  @MaxLength(128)
  @Matches(/^[a-f0-9]+$/i, { message: 'Token đặt lại mật khẩu không hợp lệ.' })
  token!: string;

  @IsString()
  @MinLength(10)
  @MaxLength(128)
  new_password!: string;

  @IsString()
  @MinLength(10)
  @MaxLength(128)
  confirm_password!: string;
}

export class ChangePasswordDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  current_password?: string;

  @IsString()
  @MinLength(10)
  @MaxLength(128)
  new_password!: string;

  @IsString()
  @MinLength(10)
  @MaxLength(128)
  confirm_password!: string;
}

const SESSION_HINT_COOKIE_NAME = 'fawn_has_session';

function setRefreshCookie(res: Response, token: string, maxAgeMs: number): void {
  const isProd = process.env.NODE_ENV === 'production';
  res.cookie(REFRESH_COOKIE_NAME, token, {
    httpOnly: true,
    secure: isProd,
    sameSite: 'lax',
    path: REFRESH_COOKIE_PATH,
    maxAge: maxAgeMs,
  });
  // Non-sensitive boolean hint so /login avoids an unauthenticated 401 refresh probe
  res.cookie(SESSION_HINT_COOKIE_NAME, '1', {
    httpOnly: false,
    secure: isProd,
    sameSite: 'lax',
    path: '/',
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
  res.clearCookie(SESSION_HINT_COOKIE_NAME, {
    httpOnly: false,
    secure: isProd,
    sameSite: 'lax',
    path: '/',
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
  constructor(
    private readonly auth: AuthService,
    private readonly cartService: CartService,
  ) {}

  @Post('register')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async register(@Body() dto: RegisterDto) {
    const result = await this.auth.register(dto);
    return okResponse(result);
  }

  @Post('verify-email')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async verifyEmail(@Body() dto: VerifyEmailDto) {
    const result = await this.auth.verifyEmail(dto.token);
    return okResponse(result);
  }

  @Post('resend-verification')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 3, ttl: 15 * 60_000 } })
  async resendVerification(@Body() dto: EmailOnlyDto) {
    const result = await this.auth.resendVerification(dto.email);
    return okResponse(result);
  }

  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 3, ttl: 15 * 60_000 } })
  async forgotPassword(@Body() dto: EmailOnlyDto) {
    const result = await this.auth.forgotPassword(dto.email);
    return okResponse(result);
  }

  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 15 * 60_000 } })
  async resetPassword(@Body() dto: ResetPasswordDto) {
    const result = await this.auth.resetPassword(dto);
    return okResponse(result);
  }

  @Post('change-password')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 10, ttl: 15 * 60_000 } })
  async changePassword(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ChangePasswordDto,
  ) {
    const result = await this.auth.changePassword(user, dto);
    return okResponse(result);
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

    const { anonId, hadInvalidCookie } = extractAnonymousSessionId(req);
    const cartMergeResult = await this.cartService.mergeGuestCartToUser(
      result.user.id,
      anonId,
    );
    if (anonId || hadInvalidCookie) {
      clearAnonymousSessionCookie(res);
    }

    return okResponse({
      access_token: result.accessToken,
      expires_in: result.expiresIn,
      user: result.user,
      cart_merge_result: {
        merged: cartMergeResult.merged,
        merged_items_count: cartMergeResult.merged_items_count,
        warnings: cartMergeResult.warnings,
      },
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
