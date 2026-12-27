import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { OrderStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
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
import type { Response } from 'express';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser, RequirePermissions } from '../auth/decorators';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { PERMISSIONS } from '../auth/rbac.constants';
import { okResponse } from '../common/api-response';
import { OrdersService } from './orders.service';

class CreateOrderItemDto {
  @IsUUID()
  sku_id!: string;

  @IsInt()
  @Min(1)
  @Max(20)
  quantity!: number;
}

class CreateOrderDto {
  @IsUUID()
  address_id!: string;

  @IsIn(['COD', 'ZALOPAY'])
  payment_method!: 'COD' | 'ZALOPAY';

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => CreateOrderItemDto)
  items?: CreateOrderItemDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(2)
  @IsString({ each: true })
  @MaxLength(32, { each: true })
  coupon_codes?: string[];

  @IsOptional()
  @IsInt()
  @Min(0)
  expected_total?: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  customer_note?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

class CancelOrderDto {
  @IsString()
  @MinLength(5)
  @MaxLength(500)
  reason!: string;
}

const VALID_ORDER_STATUSES = new Set<string>([
  'PENDING_PAYMENT',
  'PENDING_CONFIRMATION',
  'CONFIRMED',
  'PACKING',
  'DELIVERED',
  'COMPLETED',
  'CANCELLED',
]);

@Controller('orders')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Post()
  @RequirePermissions(PERMISSIONS.CUSTOMER_SELF_WRITE)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() dto: CreateOrderDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.orders.createOrder(user.id, idempotencyKey, {
      address_id: dto.address_id,
      payment_method: dto.payment_method,
      items: dto.items,
      coupon_codes: dto.coupon_codes,
      expected_total: dto.expected_total,
      customer_note: dto.customer_note ?? dto.note,
    });
    if (result.replayed) {
      res.setHeader('Idempotent-Replayed', 'true');
    }
    res.status(result.statusCode);
    return okResponse(result.order);
  }

  @Get()
  @RequirePermissions(PERMISSIONS.CUSTOMER_SELF_READ)
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('status') status?: string,
    @Query('q') q?: string,
  ) {
    const parsedStatus =
      status && VALID_ORDER_STATUSES.has(status.toUpperCase())
        ? (status.toUpperCase() as OrderStatus)
        : undefined;
    const result = await this.orders.listForCustomer(user.id, {
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
      status: parsedStatus,
      q,
    });
    return okResponse(result.items, result.meta);
  }

  @Get(':orderCode')
  @RequirePermissions(PERMISSIONS.CUSTOMER_SELF_READ)
  async getOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderCode') orderCode: string,
  ) {
    const data = await this.orders.getForCustomer(user.id, orderCode);
    return okResponse(data);
  }

  @Post(':orderCode/cancel')
  @RequirePermissions(PERMISSIONS.CUSTOMER_SELF_WRITE)
  @HttpCode(HttpStatus.OK)
  async cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderCode') orderCode: string,
    @Body() dto: CancelOrderDto,
  ) {
    const data = await this.orders.cancelOrderByCustomer(
      user.id,
      orderCode,
      dto.reason,
    );
    return okResponse(data);
  }

  @Post(':orderCode/confirm-received')
  @RequirePermissions(PERMISSIONS.CUSTOMER_SELF_WRITE)
  @HttpCode(HttpStatus.OK)
  async confirmReceived(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderCode') orderCode: string,
  ) {
    const data = await this.orders.confirmReceivedByCustomer(
      user.id,
      orderCode,
    );
    return okResponse(data);
  }
}
