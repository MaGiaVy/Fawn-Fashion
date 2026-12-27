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
  UseGuards,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser, RequirePermissions } from '../auth/decorators';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { PERMISSIONS } from '../auth/rbac.constants';
import { okResponse } from '../common/api-response';
import { ReturnsService } from './returns.service';
import { RETURN_REASON_CODES, type ReturnReasonCode } from './returns.types';

export class CreateReturnItemDto {
  @IsUUID()
  order_item_id!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(20)
  quantity!: number;
}

export class ReturnEvidenceMediaDto {
  @IsOptional()
  @IsString()
  @MaxLength(300)
  public_id?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  object_key?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  secure_url?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  url?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  mime_type?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  file_size_bytes?: number;
}

export class RefundBankInfoDto {
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  bank_name!: string;

  @IsString()
  @Matches(/^[0-9]{6,20}$/, {
    message: 'Số tài khoản ngân hàng phải gồm 6 đến 20 chữ số.',
  })
  account_number!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(120)
  account_holder!: string;
}

export class CreateReturnRequestDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => CreateReturnItemDto)
  items!: CreateReturnItemDto[];

  @IsIn(RETURN_REASON_CODES as unknown as string[])
  reason_code!: ReturnReasonCode;

  @IsString()
  @MinLength(10)
  @MaxLength(1000)
  description!: string;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(5)
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  evidence_urls?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(5)
  @ValidateNested({ each: true })
  @Type(() => ReturnEvidenceMediaDto)
  evidence_media?: ReturnEvidenceMediaDto[];

  @IsOptional()
  @ValidateNested()
  @Type(() => RefundBankInfoDto)
  bank_info?: RefundBankInfoDto;
}

export class UpdateReturnTrackingDto {
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  carrier_name!: string;

  @IsString()
  @MinLength(3)
  @MaxLength(64)
  tracking_code!: string;
}

@Controller()
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class ReturnsController {
  constructor(private readonly returns: ReturnsService) {}

  @Post('orders/:orderCode/returns')
  @RequirePermissions(PERMISSIONS.CUSTOMER_SELF_WRITE)
  @HttpCode(HttpStatus.CREATED)
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderCode') orderCode: string,
    @Body() dto: CreateReturnRequestDto,
  ) {
    const data = await this.returns.createReturnRequest(user.id, orderCode, dto);
    return okResponse(data);
  }

  @Get('returns')
  @RequirePermissions(PERMISSIONS.CUSTOMER_SELF_READ)
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const result = await this.returns.listForCustomer(user.id, {
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
    });
    return okResponse(result.items, result.meta);
  }

  @Get('returns/:id')
  @RequirePermissions(PERMISSIONS.CUSTOMER_SELF_READ)
  async getOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const data = await this.returns.getForCustomer(user.id, id);
    return okResponse(data);
  }

  @Patch('returns/:id/tracking')
  @RequirePermissions(PERMISSIONS.CUSTOMER_SELF_WRITE)
  @HttpCode(HttpStatus.OK)
  async updateTracking(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateReturnTrackingDto,
  ) {
    const data = await this.returns.updateTrackingByCustomer(user.id, id, dto);
    return okResponse(data);
  }

  @Post('returns/:id/cancel')
  @RequirePermissions(PERMISSIONS.CUSTOMER_SELF_WRITE)
  @HttpCode(HttpStatus.OK)
  async cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const data = await this.returns.cancelByCustomer(user.id, id);
    return okResponse(data);
  }
}
