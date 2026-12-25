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
  UseGuards,
} from '@nestjs/common';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser, RequirePermissions } from '../auth/decorators';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { PERMISSIONS } from '../auth/rbac.constants';
import { okResponse } from '../common/api-response';
import { AddressesService } from './addresses.service';
import { VN_PHONE_REGEX } from './users.service';

const trimString = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class CreateAddressDto {
  @Transform(trimString)
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  recipient_name!: string;

  @Transform(trimString)
  @IsString()
  @Matches(VN_PHONE_REGEX, {
    message: 'Số điện thoại người nhận không hợp lệ (10 chữ số Việt Nam).',
  })
  recipient_phone!: string;

  @IsInt()
  @Min(1)
  province_id!: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  district_id?: number | null;

  @Transform(trimString)
  @IsString()
  @MinLength(1)
  @MaxLength(20)
  ward_code!: string;

  @Transform(trimString)
  @IsString()
  @MinLength(5)
  @MaxLength(255)
  street_address!: string;

  @IsOptional()
  @IsIn(['HOME', 'OFFICE'])
  address_type?: 'HOME' | 'OFFICE';

  @IsOptional()
  @IsBoolean()
  is_default?: boolean;
}

export class UpdateAddressDto {
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  recipient_name?: string;

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @Matches(VN_PHONE_REGEX, {
    message: 'Số điện thoại người nhận không hợp lệ (10 chữ số Việt Nam).',
  })
  recipient_phone?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  province_id?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  district_id?: number | null;

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MinLength(1)
  @MaxLength(20)
  ward_code?: string;

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MinLength(5)
  @MaxLength(255)
  street_address?: string;

  @IsOptional()
  @IsIn(['HOME', 'OFFICE'])
  address_type?: 'HOME' | 'OFFICE';

  @IsOptional()
  @IsBoolean()
  is_default?: boolean;
}

@Controller('addresses')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class AddressesController {
  constructor(private readonly addresses: AddressesService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.CUSTOMER_SELF_READ)
  async list(@CurrentUser() user: AuthenticatedUser) {
    const result = await this.addresses.list(user.id);
    return okResponse(result);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.CUSTOMER_SELF_WRITE)
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateAddressDto,
  ) {
    const created = await this.addresses.create(user.id, dto);
    return okResponse(created);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.CUSTOMER_SELF_WRITE)
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAddressDto,
  ) {
    const updated = await this.addresses.update(user.id, id, dto);
    return okResponse(updated);
  }

  @Patch(':id/default')
  @RequirePermissions(PERMISSIONS.CUSTOMER_SELF_WRITE)
  async setDefault(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const updated = await this.addresses.setDefault(user.id, id);
    return okResponse(updated);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.CUSTOMER_SELF_WRITE)
  async remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const result = await this.addresses.remove(user.id, id);
    return okResponse(result);
  }
}
