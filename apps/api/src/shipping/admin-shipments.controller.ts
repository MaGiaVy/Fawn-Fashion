import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import type { ShipmentStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { resolvePrimaryRole } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser, RequirePermissions } from '../auth/decorators';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { PERMISSIONS } from '../auth/rbac.constants';
import { okResponse } from '../common/api-response';
import { ShippingService } from './shipping.service';
import type { ShipmentLabelFormat } from './shipping.types';

export class CreateShipmentDto {
  @IsUUID()
  order_id!: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(50)
  @Max(30_000)
  weight_gram?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(150)
  length_cm?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(150)
  width_cm?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(150)
  height_cm?: number;

  @IsOptional()
  @IsIn(['CHOTHUHANG', 'CHOXEMHANGKHONGTHU', 'KHONGCHOXEMHANG'])
  required_note?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class CancelShipmentDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class SyncShipmentDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class ReconcileOrderShipmentDto {
  @IsOptional()
  @IsUUID()
  shipment_id?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class RestockReturnedItemDto {
  @IsUUID()
  sku_id!: string;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  restock_qty!: number;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  damaged_qty!: number;
}

export class RestockReturnedDto {
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => RestockReturnedItemDto)
  items!: RestockReturnedItemDto[];

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class SimulateGhnWebhookDto {
  @IsString()
  @MaxLength(64)
  tracking_code!: string;

  @IsString()
  @MaxLength(50)
  status!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  location?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  occurred_at?: string;
}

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

@Controller('admin')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class AdminShipmentsController {
  constructor(private readonly shipping: ShippingService) {}

  @Get('shipments')
  @RequirePermissions(PERMISSIONS.SHIPMENTS_READ)
  async list(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('status') status?: string,
    @Query('tracking_code') trackingCode?: string,
    @Query('pending_restock') pendingRestock?: string,
  ) {
    const parsedStatus =
      status && VALID_SHIPMENT_STATUSES.has(status.toUpperCase())
        ? (status.toUpperCase() as ShipmentStatus)
        : undefined;
    const parsedPendingRestock =
      pendingRestock === 'true'
        ? true
        : pendingRestock === 'false'
          ? false
          : undefined;

    const result = await this.shipping.listAdminShipments({
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
      status: parsedStatus,
      tracking_code: trackingCode,
      pending_restock: parsedPendingRestock,
    });
    return okResponse(result.items, result.meta);
  }

  @Post('shipments')
  @RequirePermissions(PERMISSIONS.SHIPMENTS_MANAGE)
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateShipmentDto,
  ) {
    const data = await this.shipping.createShipment(
      user.id,
      dto,
      resolvePrimaryRole(user.roles),
    );
    return okResponse(data);
  }

  @Post('shipments/:id/cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.SHIPMENTS_MANAGE)
  async cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) shipmentId: string,
    @Body() dto: CancelShipmentDto,
  ) {
    const data = await this.shipping.cancelShipment(
      user.id,
      shipmentId,
      dto.reason,
      resolvePrimaryRole(user.roles),
    );
    return okResponse(data);
  }

  @Get('shipments/:id/label')
  @RequirePermissions(PERMISSIONS.SHIPMENTS_READ)
  async getLabel(
    @Param('id', new ParseUUIDPipe()) shipmentId: string,
    @Query('format') format?: string,
  ) {
    const parsedFormat: ShipmentLabelFormat =
      format === '80x80' ? '80x80' : 'A5';
    const data = await this.shipping.getPrintLabel(shipmentId, parsedFormat);
    return okResponse(data);
  }

  @Post('shipments/:id/sync-ghn')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.SHIPMENTS_MANAGE)
  async syncGhn(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) shipmentId: string,
    @Body() dto: SyncShipmentDto,
  ) {
    const data = await this.shipping.syncShipmentWithGhn(
      shipmentId,
      user.id,
      dto.note,
      resolvePrimaryRole(user.roles),
    );
    return okResponse(data);
  }

  @Post('orders/:id/reconcile-shipment')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.SHIPMENTS_MANAGE)
  async reconcileOrderShipment(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) orderId: string,
    @Body() dto: ReconcileOrderShipmentDto,
  ) {
    const data = await this.shipping.reconcileOrderShipment(
      orderId,
      user.id,
      dto.shipment_id,
      dto.note,
      resolvePrimaryRole(user.roles),
    );
    return okResponse(data);
  }

  @Post('shipments/:id/restock-returned')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.INVENTORY_RESTOCK)
  async restockReturned(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) shipmentId: string,
    @Body() dto: RestockReturnedDto,
  ) {
    const data = await this.shipping.restockReturnedShipment(
      shipmentId,
      user.id,
      dto,
      resolvePrimaryRole(user.roles),
    );
    return okResponse(data);
  }

  @Post('webhooks/ghn/simulate')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.SYSTEM_WEBHOOKS_SIMULATE)
  async simulateGhnWebhook(
    @CurrentUser() user: AuthenticatedUser,
    @Headers('x-webhook-sim-secret') simSecret: string | undefined,
    @Body() dto: SimulateGhnWebhookDto,
  ) {
    const data = await this.shipping.simulateGhnWebhook(
      user.id,
      simSecret,
      dto,
      resolvePrimaryRole(user.roles),
    );
    return okResponse(data);
  }
}
