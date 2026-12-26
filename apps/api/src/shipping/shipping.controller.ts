import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser, RequirePermissions } from '../auth/decorators';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { PERMISSIONS } from '../auth/rbac.constants';
import { okResponse } from '../common/api-response';
import { ShippingService } from './shipping.service';

export class CalculateFeeItemDto {
  @IsUUID()
  sku_id!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(20)
  quantity!: number;
}

export class CalculateShippingFeeDto {
  @IsOptional()
  @IsUUID()
  address_id?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  province_id?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  district_id?: number;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  ward_code?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => CalculateFeeItemDto)
  items!: CalculateFeeItemDto[];
}

@Controller()
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class ShippingController {
  constructor(private readonly shipping: ShippingService) {}

  @Post('shipping/fee')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.CUSTOMER_SELF_READ)
  async calculateFee(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CalculateShippingFeeDto,
  ) {
    const data = await this.shipping.calculateFeeForCustomer(user.id, dto);
    return okResponse(data);
  }

  @Get('orders/:orderCode/tracking')
  @RequirePermissions(PERMISSIONS.CUSTOMER_SELF_READ)
  async getOrderTracking(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderCode') orderCode: string,
  ) {
    const data = await this.shipping.getTrackingForCustomer(user.id, orderCode);
    return okResponse(data);
  }
}
