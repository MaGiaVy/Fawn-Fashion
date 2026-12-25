import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Min } from 'class-validator';
import { RequirePermissions } from '../auth/decorators';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { PERMISSIONS } from '../auth/rbac.constants';
import { okResponse } from '../common/api-response';
import { ShippingLocationsService } from './ghn-locations.service';

export class ListLocationsQueryDto {
  @IsIn(['province', 'district', 'ward'])
  level!: 'province' | 'district' | 'ward';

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
}

@Controller('shipping')
export class ShippingLocationsController {
  constructor(private readonly locations: ShippingLocationsService) {}

  @Get('provinces')
  async provinces() {
    const data = await this.locations.listProvinces();
    return okResponse(data);
  }

  @Get('locations')
  async listLocations(@Query() query: ListLocationsQueryDto) {
    const data = await this.locations.listLocations(query);
    return okResponse(data);
  }
}

@Controller('admin/shipping')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class AdminShippingLocationsController {
  constructor(private readonly locations: ShippingLocationsService) {}

  @Post('locations/sync')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.SHIPPING_CONFIG)
  async syncLocations() {
    const result = await this.locations.syncLocations();
    return okResponse(result);
  }
}
