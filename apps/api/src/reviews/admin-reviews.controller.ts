import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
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
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { resolvePrimaryRole } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser, RequirePermissions } from '../auth/decorators';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { PERMISSIONS } from '../auth/rbac.constants';
import { okResponse } from '../common/api-response';
import { ReviewsService } from './reviews.service';
import type { ReviewStatus } from './reviews.types';

export class AdminListReviewsQueryDto {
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
  @IsIn(['VISIBLE', 'HIDDEN', 'DELETED'])
  status?: ReviewStatus;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  rating?: number;

  @IsOptional()
  @IsUUID()
  product_id?: string;

  @IsOptional()
  @IsIn(['true', 'false'])
  has_reply?: string;
}

export class ModerateReviewDto {
  @IsIn(['VISIBLE', 'HIDDEN'])
  status!: 'VISIBLE' | 'HIDDEN';

  @IsOptional()
  @IsString()
  @MaxLength(500)
  moderation_reason?: string;
}

export class ReplyReviewDto {
  @IsString()
  @MinLength(5)
  @MaxLength(1000)
  reply_content!: string;
}

export class DeleteReviewDto {
  @IsString()
  @MinLength(10)
  @MaxLength(500)
  moderation_reason!: string;
}

@Controller('admin/reviews')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class AdminReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.REVIEWS_READ)
  async list(@Query() query: AdminListReviewsQueryDto) {
    const res = await this.reviews.listAdminReviews({
      page: query.page,
      limit: query.limit,
      status: query.status,
      rating: query.rating,
      product_id: query.product_id,
      has_reply:
        query.has_reply === 'true'
          ? true
          : query.has_reply === 'false'
            ? false
            : undefined,
    });
    return okResponse(res.items, res.meta);
  }

  @Patch(':id/moderate')
  @RequirePermissions(PERMISSIONS.REVIEWS_MODERATE)
  async moderate(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ModerateReviewDto,
  ) {
    const updated = await this.reviews.moderateReview(
      user.id,
      id,
      dto.status,
      dto.moderation_reason,
      resolvePrimaryRole(user.roles),
    );
    return okResponse(updated);
  }

  @Post(':id/reply')
  @RequirePermissions(PERMISSIONS.REVIEWS_MODERATE)
  async reply(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReplyReviewDto,
  ) {
    const updated = await this.reviews.replyToReview(
      user.id,
      id,
      dto.reply_content,
      resolvePrimaryRole(user.roles),
    );
    return okResponse(updated);
  }

  @Delete(':id')
  @RequirePermissions(PERMISSIONS.REVIEWS_DELETE)
  async remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DeleteReviewDto,
  ) {
    const updated = await this.reviews.softDeleteReview(
      user.id,
      id,
      dto.moderation_reason,
      resolvePrimaryRole(user.roles),
    );
    return okResponse(updated);
  }
}
