import {
  Controller,
  Get,
  HttpStatus,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser, RequirePermissions } from '../auth/decorators';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { PERMISSIONS } from '../auth/rbac.constants';
import { BusinessException, okResponse } from '../common/api-response';
import { NotificationsService } from './notifications.service';

export class ListDeliveryLogsQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @IsOptional()
  @IsIn(['QUEUED', 'PROCESSING', 'SENT', 'RETRYING', 'FAILED_PERMANENT', 'DEAD_LETTER'])
  delivery_status?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  event_type?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  recipient_email?: string;
}

@Controller('admin/notifications')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class AdminNotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get('delivery-logs')
  @RequirePermissions(PERMISSIONS.NOTIFICATIONS_LOGS_READ)
  async listLogs(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListDeliveryLogsQueryDto,
  ) {
    const res = await this.notifications.listDeliveryLogs(query, user.roles);
    return okResponse(res.items, res.meta);
  }

  @Post('dlq/:logId/retry')
  @RequirePermissions(PERMISSIONS.NOTIFICATIONS_DLQ_RETRY)
  async retryDlq(@Param('logId') logIdRaw: string) {
    if (!/^\d+$/.test(logIdRaw)) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'logId phải là số nguyên dương.',
        HttpStatus.BAD_REQUEST,
      );
    }
    const data = await this.notifications.retryDeadLetterLog(BigInt(logIdRaw));
    return okResponse(data);
  }
}
