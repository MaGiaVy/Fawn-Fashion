import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import type { Request } from 'express';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser, RequirePermissions } from '../auth/decorators';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { OptionalJwtAuthGuard } from '../auth/optional-jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { PERMISSIONS } from '../auth/rbac.constants';
import { okResponse } from '../common/api-response';
import { CouponService } from './coupon.service';

class CouponPreviewItemDto {
  @IsUUID()
  sku_id!: string;

  @IsInt()
  @Min(1)
  @Max(20)
  quantity!: number;
}

export class CouponPreviewDto {
  @IsArray()
  @ArrayMaxSize(2)
  @IsString({ each: true })
  @MinLength(4, { each: true })
  @MaxLength(32, { each: true })
  codes!: string[];

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CouponPreviewItemDto)
  items!: CouponPreviewItemDto[];

  @IsOptional()
  @IsInt()
  @Min(0)
  shipping_fee?: number;
}

class CouponScopeDto {
  @IsIn(['CATEGORY', 'PRODUCT'])
  target_type!: 'CATEGORY' | 'PRODUCT';

  @IsUUID()
  target_id!: string;
}

export class CreateCouponDto {
  @IsString()
  @MinLength(4)
  @MaxLength(32)
  code!: string;

  @IsString()
  @MinLength(3)
  @MaxLength(150)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsIn(['PERCENTAGE', 'FIXED_AMOUNT', 'FREE_SHIPPING'])
  discount_type!: 'PERCENTAGE' | 'FIXED_AMOUNT' | 'FREE_SHIPPING';

  @IsInt()
  @Min(0)
  @Max(100_000_000)
  discount_value!: number;

  @IsOptional()
  @IsInt()
  @Min(1000)
  @Max(100_000_000)
  max_discount_amount?: number | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1_000_000_000)
  min_order_amount?: number;

  @IsOptional()
  @IsIn(['ALL_SHOP', 'SPECIFIC_CATEGORIES', 'SPECIFIC_PRODUCTS'])
  scope_type?: 'ALL_SHOP' | 'SPECIFIC_CATEGORIES' | 'SPECIFIC_PRODUCTS';

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CouponScopeDto)
  scopes?: CouponScopeDto[];

  @IsOptional()
  @IsInt()
  @Min(1)
  max_uses?: number | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  max_uses_per_customer?: number;

  @IsOptional()
  @IsBoolean()
  is_public?: boolean;

  @IsOptional()
  @IsIn(['DRAFT', 'SCHEDULED', 'ACTIVE'])
  status?: 'DRAFT' | 'SCHEDULED' | 'ACTIVE';

  @IsDateString()
  starts_at!: string;

  @IsDateString()
  ends_at!: string;
}

export class UpdateCouponDto {
  @IsOptional()
  @IsString()
  @MinLength(4)
  @MaxLength(32)
  code?: string;

  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(150)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string | null;

  @IsOptional()
  @IsIn(['PERCENTAGE', 'FIXED_AMOUNT', 'FREE_SHIPPING'])
  discount_type?: 'PERCENTAGE' | 'FIXED_AMOUNT' | 'FREE_SHIPPING';

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100_000_000)
  discount_value?: number;

  @IsOptional()
  @IsInt()
  @Min(1000)
  @Max(100_000_000)
  max_discount_amount?: number | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1_000_000_000)
  min_order_amount?: number;

  @IsOptional()
  @IsIn(['ALL_SHOP', 'SPECIFIC_CATEGORIES', 'SPECIFIC_PRODUCTS'])
  scope_type?: 'ALL_SHOP' | 'SPECIFIC_CATEGORIES' | 'SPECIFIC_PRODUCTS';

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CouponScopeDto)
  scopes?: CouponScopeDto[];

  @IsOptional()
  @IsInt()
  @Min(1)
  max_uses?: number | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  max_uses_per_customer?: number;

  @IsOptional()
  @IsBoolean()
  is_public?: boolean;

  @IsOptional()
  @IsDateString()
  starts_at?: string;

  @IsOptional()
  @IsDateString()
  ends_at?: string;
}

export class UpdateCouponStatusDto {
  @IsIn(['DRAFT', 'SCHEDULED', 'ACTIVE', 'PAUSED', 'CANCELLED'])
  status!: 'DRAFT' | 'SCHEDULED' | 'ACTIVE' | 'PAUSED' | 'CANCELLED';
}

@Controller('coupons')
export class CouponController {
  constructor(private readonly coupons: CouponService) {}

  @Get('available')
  @UseGuards(OptionalJwtAuthGuard)
  async available(
    @Req() req: Request & { user?: AuthenticatedUser },
    @Query('subtotal') subtotal?: string,
  ) {
    const userId = req.user?.id ?? null;
    const parsedSubtotal = subtotal ? Number(subtotal) : 0;
    const data = await this.coupons.listAvailable(userId, parsedSubtotal);
    return okResponse({ items: data });
  }

  @Post('preview')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  async preview(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CouponPreviewDto,
  ) {
    const result = await this.coupons.preview(
      {
        codes: dto.codes,
        items: dto.items.map((i) => ({
          sku_id: i.sku_id,
          quantity: i.quantity,
        })),
        shipping_fee: dto.shipping_fee ?? 0,
      },
      { userId: user.id },
    );
    return okResponse(result);
  }
}

@Controller('admin/coupons')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class AdminCouponController {
  constructor(private readonly coupons: CouponService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.COUPONS_READ)
  async list(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('status') status?: string,
    @Query('type') type?: string,
    @Query('q') q?: string,
  ) {
    const result = await this.coupons.adminList({
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 20,
      status,
      type,
      q,
    });
    return okResponse(result.items, result.meta);
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.COUPONS_READ)
  async get(@Param('id', ParseUUIDPipe) id: string) {
    return okResponse(await this.coupons.adminGet(id));
  }

  @Post()
  @RequirePermissions(PERMISSIONS.COUPONS_MANAGE)
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateCouponDto,
  ) {
    const created = await this.coupons.adminCreate(dto, user.id);
    return okResponse(created);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.COUPONS_MANAGE)
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCouponDto,
  ) {
    const updated = await this.coupons.adminUpdate(id, dto);
    return okResponse(updated);
  }

  @Patch(':id/status')
  @RequirePermissions(PERMISSIONS.COUPONS_MANAGE)
  async updateStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCouponStatusDto,
  ) {
    const updated = await this.coupons.adminUpdateStatus(id, dto.status);
    return okResponse(updated);
  }

  @Get(':id/usages')
  @RequirePermissions(PERMISSIONS.COUPONS_READ)
  async usages(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const result = await this.coupons.adminUsages(id, {
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 20,
    });
    return okResponse(result.items, result.meta);
  }
}
