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
import type { ReturnStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { resolvePrimaryRole } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser, RequirePermissions } from '../auth/decorators';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { PERMISSIONS } from '../auth/rbac.constants';
import { okResponse } from '../common/api-response';
import { ReturnsService } from './returns.service';

export class RejectReturnDto {
  @IsString()
  @MinLength(10)
  @MaxLength(500)
  rejection_reason!: string;
}

export class ReceiveInspectItemDto {
  @IsOptional()
  @IsUUID()
  return_item_id?: string;

  @IsOptional()
  @IsUUID()
  order_item_id?: string;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  resellable_qty!: number;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  damaged_qty!: number;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  inspection_note?: string;
}

export class ReceiveInspectReturnDto {
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ReceiveInspectItemDto)
  items!: ReceiveInspectItemDto[];

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

const VALID_RETURN_STATUSES = new Set<string>([
  'REQUESTED',
  'APPROVED',
  'REJECTED',
  'RETURN_SHIPPING',
  'ITEM_RECEIVED',
  'REFUND_PENDING',
  'REFUNDED',
  'CANCELLED_BY_CUSTOMER',
]);

@Controller('admin/returns')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class AdminReturnsController {
  constructor(private readonly returns: ReturnsService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.RETURNS_READ)
  async list(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('status') status?: string,
  ) {
    const parsedStatus =
      status && VALID_RETURN_STATUSES.has(status.toUpperCase())
        ? (status.toUpperCase() as ReturnStatus)
        : undefined;
    const result = await this.returns.listForAdmin({
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
      status: parsedStatus,
    });
    return okResponse(result.items, result.meta);
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.RETURNS_READ)
  async getOne(@Param('id', ParseUUIDPipe) id: string) {
    const data = await this.returns.getForAdmin(id);
    return okResponse(data);
  }

  @Post(':id/approve')
  @RequirePermissions(PERMISSIONS.RETURNS_REVIEW)
  @HttpCode(HttpStatus.OK)
  async approve(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const data = await this.returns.approveByAdmin(
      user.id,
      id,
      resolvePrimaryRole(user.roles),
    );
    return okResponse(data);
  }

  @Post(':id/reject')
  @RequirePermissions(PERMISSIONS.RETURNS_REVIEW)
  @HttpCode(HttpStatus.OK)
  async reject(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RejectReturnDto,
  ) {
    const data = await this.returns.rejectByAdmin(
      user.id,
      id,
      dto.rejection_reason,
      resolvePrimaryRole(user.roles),
    );
    return okResponse(data);
  }

  @Post(':id/receive-inspect')
  @RequirePermissions(PERMISSIONS.RETURNS_INSPECT)
  @HttpCode(HttpStatus.OK)
  async receiveInspect(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReceiveInspectReturnDto,
  ) {
    const data = await this.returns.receiveAndInspectByAdmin(
      user.id,
      id,
      dto,
      resolvePrimaryRole(user.roles),
    );
    return okResponse(data);
  }
}
