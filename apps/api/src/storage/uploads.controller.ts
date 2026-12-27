import {
  Body,
  Controller,
  HttpStatus,
  Inject,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Min } from 'class-validator';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser, RequirePermissions } from '../auth/decorators';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { PERMISSIONS, ROLE_CODES } from '../auth/rbac.constants';
import { BusinessException, okResponse } from '../common/api-response';
import {
  STORAGE_PROVIDER,
  type StorageProvider,
  type UploadFolder,
} from './storage-provider.interface';

export class CreateUploadSignatureDto {
  @IsIn(['products', 'categories', 'avatars', 'reviews', 'returns'])
  folder!: UploadFolder;

  @IsString()
  mime_type!: string;

  @IsInt()
  @Min(1)
  file_size_bytes!: number;

  @IsOptional()
  @IsUUID()
  product_id?: string;
}

@Controller('uploads')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class UploadsController {
  constructor(
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
  ) {}

  @Post('signature')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @RequirePermissions(PERMISSIONS.UPLOADS_SIGN)
  createSignature(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateUploadSignatureDto,
  ) {
    // Only catalog managers / SUPER_ADMIN may sign uploads for products or categories
    if (
      (dto.folder === 'products' || dto.folder === 'categories') &&
      !user.roles.includes(ROLE_CODES.SUPER_ADMIN) &&
      !user.permissions.includes(PERMISSIONS.CATALOG_MANAGE)
    ) {
      throw new BusinessException(
        'AUTH_FORBIDDEN',
        'Bạn không có quyền tải ảnh lên thư mục sản phẩm hoặc danh mục.',
        HttpStatus.FORBIDDEN,
      );
    }

    const signed = this.storage.createUploadSignature({
      folder: dto.folder,
      mimeType: dto.mime_type,
      fileSizeBytes: dto.file_size_bytes,
      productId: dto.product_id,
    });
    return okResponse(signed);
  }
}
