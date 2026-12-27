import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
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
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser, RequirePermissions } from '../auth/decorators';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { PERMISSIONS } from '../auth/rbac.constants';
import { okResponse } from '../common/api-response';
import {
  STORAGE_PROVIDER,
  type StorageProvider,
} from '../storage/storage-provider.interface';
import { ReviewsService } from './reviews.service';

export class ReviewMediaDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  object_key?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  public_id?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  image_url?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  secure_url?: string;
}

export class CreateReviewDto {
  @IsUUID()
  order_id!: string;

  @IsUUID()
  sku_id!: string;

  @IsInt()
  @Min(1)
  @Max(5)
  rating!: number;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  comment?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @ValidateNested({ each: true })
  @Type(() => ReviewMediaDto)
  media?: ReviewMediaDto[];

  @IsOptional()
  @IsBoolean()
  is_anonymous?: boolean;
}

export class UpdateReviewDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  rating?: number;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  comment?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @ValidateNested({ each: true })
  @Type(() => ReviewMediaDto)
  media?: ReviewMediaDto[];

  @IsOptional()
  @IsBoolean()
  is_anonymous?: boolean;
}

export class ReviewUploadSignatureDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  mime_type?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  content_type?: string;

  @IsInt()
  @Min(1)
  file_size_bytes!: number;
}

export class ListProductReviewsQueryDto {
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
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  rating?: number;

  @IsOptional()
  @IsIn(['true', 'false'])
  has_images?: string;

  @IsOptional()
  @IsIn(['newest', 'rating_desc', 'rating_asc'])
  sort?: 'newest' | 'rating_desc' | 'rating_asc';
}

@Controller('products')
export class PublicProductReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Get(':slug/reviews')
  async listByProduct(
    @Param('slug') slug: string,
    @Query() query: ListProductReviewsQueryDto,
  ) {
    const res = await this.reviews.listPublicProductReviews(slug, {
      page: query.page,
      limit: query.limit,
      rating: query.rating,
      has_images: query.has_images === 'true',
      sort: query.sort,
    });
    return okResponse({ summary: res.summary, items: res.items }, res.meta);
  }
}

@Controller('reviews')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class ReviewsController {
  constructor(
    private readonly reviews: ReviewsService,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
  ) {}

  @Get('pending')
  @RequirePermissions(PERMISSIONS.CUSTOMER_SELF_READ)
  async listPending(@CurrentUser() user: AuthenticatedUser) {
    const items = await this.reviews.listPendingReviewsForCustomer(user.id);
    return okResponse(items);
  }

  @Get('my')
  @RequirePermissions(PERMISSIONS.CUSTOMER_SELF_READ)
  async listMine(
    @CurrentUser() user: AuthenticatedUser,
    @Query('order_id', new ParseUUIDPipe({ optional: true })) orderId?: string,
  ) {
    const items = await this.reviews.listMyReviews(user.id, orderId);
    return okResponse(items);
  }

  @Post('upload-signature')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @RequirePermissions(PERMISSIONS.UPLOADS_SIGN)
  createUploadSignature(@Body() dto: ReviewUploadSignatureDto) {
    const signed = this.storage.createUploadSignature({
      folder: 'reviews',
      mimeType: dto.mime_type ?? dto.content_type ?? '',
      fileSizeBytes: dto.file_size_bytes,
    });
    return okResponse(signed);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @RequirePermissions(PERMISSIONS.CUSTOMER_SELF_WRITE)
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateReviewDto,
  ) {
    const created = await this.reviews.createReview(user.id, dto);
    return okResponse(created);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.CUSTOMER_SELF_WRITE)
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateReviewDto,
  ) {
    const updated = await this.reviews.updateReview(user.id, id, dto);
    return okResponse(updated);
  }
}
