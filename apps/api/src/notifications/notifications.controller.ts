import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { okResponse } from '../common/api-response';
import { NotificationsService } from './notifications.service';

export class ListNotificationsQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;

  @IsOptional()
  @IsIn(['true', 'false'])
  is_read?: string;
}

export class UpdateNotificationPreferencesDto {
  @IsOptional()
  @IsBoolean()
  email_enabled?: boolean;

  @IsOptional()
  @IsBoolean()
  in_app_enabled?: boolean;

  @IsOptional()
  @IsBoolean()
  order_updates?: boolean;

  @IsOptional()
  @IsBoolean()
  review_replies?: boolean;
}

@Controller('notifications')
@UseGuards(JwtAuthGuard)
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListNotificationsQueryDto,
  ) {
    const res = await this.notifications.listForUser(user.id, {
      page: query.page,
      limit: query.limit,
      is_read:
        query.is_read === 'true'
          ? true
          : query.is_read === 'false'
            ? false
            : undefined,
    });
    return okResponse(res.items, res.meta);
  }

  @Get('unread-count')
  async unreadCount(@CurrentUser() user: AuthenticatedUser) {
    const data = await this.notifications.getUnreadCount(user.id);
    return okResponse(data);
  }

  @Get('preferences')
  async getPreferences(@CurrentUser() user: AuthenticatedUser) {
    const data = await this.notifications.getPreferences(user.id);
    return okResponse(data);
  }

  @Patch('preferences')
  async updatePreferences(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateNotificationPreferencesDto,
  ) {
    const data = await this.notifications.updatePreferences(user.id, dto);
    return okResponse(data);
  }

  @Patch('read-all')
  async markAllRead(@CurrentUser() user: AuthenticatedUser) {
    const data = await this.notifications.markAllRead(user.id);
    return okResponse(data);
  }

  @Patch(':id/read')
  async markRead(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const data = await this.notifications.markRead(user.id, id);
    return okResponse(data);
  }
}
