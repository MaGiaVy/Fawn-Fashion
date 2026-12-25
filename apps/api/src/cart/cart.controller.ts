import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import type { Request, Response } from 'express';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { OptionalJwtAuthGuard } from '../auth/optional-jwt-auth.guard';
import { okResponse } from '../common/api-response';
import { CartService } from './cart.service';
import {
  clearAnonymousSessionCookie,
  extractAnonymousSessionId,
  setAnonymousSessionCookie,
} from './cart.types';

class AddCartItemDto {
  @IsUUID()
  sku_id!: string;

  @IsInt()
  @Min(1)
  @Max(20)
  quantity!: number;
}

class UpdateCartItemDto {
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(20)
  quantity?: number;

  @IsOptional()
  @IsBoolean()
  is_selected?: boolean;
}

class ChangeVariantDto {
  @IsUUID()
  target_sku_id!: string;
}

class ApplyCouponDto {
  @IsString()
  @MinLength(4)
  @MaxLength(32)
  code!: string;
}

@Controller('cart')
@UseGuards(OptionalJwtAuthGuard)
export class CartController {
  constructor(private readonly cart: CartService) {}

  @Get()
  async getCart(
    @Req() req: Request & { user?: AuthenticatedUser },
    @Res({ passthrough: true }) res: Response,
  ) {
    const user = req.user;
    const { anonId, hadInvalidCookie } = extractAnonymousSessionId(req);
    if (hadInvalidCookie) clearAnonymousSessionCookie(res);
    const data = await this.cart.getCart({
      userId: user?.id ?? null,
      anonymousSessionId: anonId,
    });
    return okResponse(data);
  }

  @Post('items')
  async addItem(
    @Req() req: Request & { user?: AuthenticatedUser },
    @Res({ passthrough: true }) res: Response,
    @Body() dto: AddCartItemDto,
  ) {
    const user = req.user;
    const { anonId } = extractAnonymousSessionId(req);
    const result = await this.cart.addItem(
      { userId: user?.id ?? null, anonymousSessionId: anonId },
      { sku_id: dto.sku_id, quantity: dto.quantity },
    );
    if (!user?.id && result.anonymous_session_id) {
      setAnonymousSessionCookie(res, result.anonymous_session_id);
    }
    return okResponse(result.cart);
  }

  @Patch('items/:itemId')
  async updateItem(
    @Req() req: Request & { user?: AuthenticatedUser },
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body() dto: UpdateCartItemDto,
  ) {
    const user = req.user;
    const { anonId } = extractAnonymousSessionId(req);
    const data = await this.cart.updateItem(
      { userId: user?.id ?? null, anonymousSessionId: anonId },
      itemId,
      { quantity: dto.quantity, is_selected: dto.is_selected },
    );
    return okResponse(data);
  }

  @Patch('items/:itemId/variant')
  async changeVariant(
    @Req() req: Request & { user?: AuthenticatedUser },
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body() dto: ChangeVariantDto,
  ) {
    const user = req.user;
    const { anonId } = extractAnonymousSessionId(req);
    const data = await this.cart.changeVariant(
      { userId: user?.id ?? null, anonymousSessionId: anonId },
      itemId,
      dto.target_sku_id,
    );
    return okResponse(data);
  }

  @Delete('items/:itemId')
  async removeItem(
    @Req() req: Request & { user?: AuthenticatedUser },
    @Param('itemId', ParseUUIDPipe) itemId: string,
  ) {
    const user = req.user;
    const { anonId } = extractAnonymousSessionId(req);
    const data = await this.cart.removeItem(
      { userId: user?.id ?? null, anonymousSessionId: anonId },
      itemId,
    );
    return okResponse(data);
  }

  @Delete('items')
  async bulkRemove(
    @Req() req: Request & { user?: AuthenticatedUser },
    @Query('ids') ids?: string,
    @Query('invalid_only') invalidOnly?: string,
  ) {
    const user = req.user;
    const { anonId } = extractAnonymousSessionId(req);
    const data = await this.cart.bulkRemove(
      { userId: user?.id ?? null, anonymousSessionId: anonId },
      {
        ids: ids
          ? ids
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : undefined,
        invalid_only: invalidOnly === 'true',
      },
    );
    return okResponse(data);
  }

  @Post('merge')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async merge(
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { anonId, hadInvalidCookie } = extractAnonymousSessionId(req);
    const result = await this.cart.mergeGuestCartToUser(user.id, anonId);
    if (anonId || hadInvalidCookie) clearAnonymousSessionCookie(res);
    return okResponse(result);
  }

  @Post('validate')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async validate(@CurrentUser() user: AuthenticatedUser) {
    const data = await this.cart.validateForCheckout({
      userId: user.id,
      anonymousSessionId: null,
    });
    return okResponse(data);
  }

  @Post('apply-coupon')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  async applyCoupon(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: ApplyCouponDto,
  ) {
    const data = await this.cart.applyCoupon(
      { userId: user.id, anonymousSessionId: null },
      body.code,
    );
    return okResponse(data);
  }

  @Delete('coupon')
  @UseGuards(JwtAuthGuard)
  async removeCoupon(
    @CurrentUser() user: AuthenticatedUser,
    @Query('code') code?: string,
  ) {
    const data = await this.cart.removeCoupon(
      { userId: user.id, anonymousSessionId: null },
      code,
    );
    return okResponse(data);
  }
}
