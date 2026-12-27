import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import type {
  OrderStatus,
  PaymentStatus,
  ReturnStatus,
  ShipmentStatus,
} from '@prisma/client';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { resolvePrimaryRole } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser, RequirePermissions } from '../auth/decorators';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { PERMISSIONS } from '../auth/rbac.constants';
import { okResponse } from '../common/api-response';
import { OrdersService } from './orders.service';

export class AdminCancelOrderDto {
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

const VALID_PAYMENT_STATUSES = new Set<string>([
  'UNPAID',
  'PENDING',
  'PAID',
  'FAILED',
  'EXPIRED',
  'REFUND_PENDING',
  'PARTIALLY_REFUNDED',
  'REFUNDED',
]);

const VALID_SHIPMENT_STATUSES = new Set<string>([
  'NOT_CREATED',
  'READY_TO_PICK',
  'PICKING',
  'PICKED_UP',
  'IN_TRANSIT',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'DELIVERY_FAILED',
  'RETURNING',
  'RETURNED',
  'CANCELLED',
]);

const VALID_RETURN_STATUSES = new Set<string>([
  'NONE',
  'REQUESTED',
  'APPROVED',
  'REJECTED',
  'RETURN_SHIPPING',
  'ITEM_RECEIVED',
  'REFUND_PENDING',
  'REFUNDED',
  'CANCELLED_BY_CUSTOMER',
]);

@Controller('admin/orders')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class AdminOrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.ORDERS_READ)
  async list(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('order_status') orderStatus?: string,
    @Query('payment_status') paymentStatus?: string,
    @Query('shipment_status') shipmentStatus?: string,
    @Query('return_status') returnStatus?: string,
    @Query('q') q?: string,
  ) {
    const result = await this.orders.listForAdmin({
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
      orderStatus:
        orderStatus && VALID_ORDER_STATUSES.has(orderStatus.toUpperCase())
          ? (orderStatus.toUpperCase() as OrderStatus)
          : undefined,
      paymentStatus:
        paymentStatus && VALID_PAYMENT_STATUSES.has(paymentStatus.toUpperCase())
          ? (paymentStatus.toUpperCase() as PaymentStatus)
          : undefined,
      shipmentStatus:
        shipmentStatus &&
        VALID_SHIPMENT_STATUSES.has(shipmentStatus.toUpperCase())
          ? (shipmentStatus.toUpperCase() as ShipmentStatus)
          : undefined,
      returnStatus:
        returnStatus && VALID_RETURN_STATUSES.has(returnStatus.toUpperCase())
          ? (returnStatus.toUpperCase() as ReturnStatus)
          : undefined,
      q,
    });
    return okResponse(result.items, result.meta);
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.ORDERS_READ)
  async getOne(@Param('id', ParseUUIDPipe) id: string) {
    const data = await this.orders.getForAdmin(id);
    return okResponse(data);
  }

  @Post(':id/confirm')
  @RequirePermissions(PERMISSIONS.ORDERS_CONFIRM)
  @HttpCode(HttpStatus.OK)
  async confirm(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const data = await this.orders.confirmOrderByAdmin(
      user.id,
      id,
      resolvePrimaryRole(user.roles),
    );
    return okResponse(data);
  }

  @Post(':id/pack')
  @RequirePermissions(PERMISSIONS.ORDERS_PROCESS)
  @HttpCode(HttpStatus.OK)
  async pack(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const data = await this.orders.packOrderByAdmin(
      user.id,
      id,
      resolvePrimaryRole(user.roles),
    );
    return okResponse(data);
  }

  @Post(':id/cancel')
  @RequirePermissions(PERMISSIONS.ORDERS_CANCEL)
  @HttpCode(HttpStatus.OK)
  async cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdminCancelOrderDto,
  ) {
    const data = await this.orders.cancelOrderByAdmin(
      user.id,
      id,
      dto.reason,
      resolvePrimaryRole(user.roles),
    );
    return okResponse(data);
  }
}
