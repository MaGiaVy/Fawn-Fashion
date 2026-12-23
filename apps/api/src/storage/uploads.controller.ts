import { Body, Controller, Inject, Post } from '@nestjs/common';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Min } from 'class-validator';
import { okResponse } from '../common/api-response';
import {
  STORAGE_PROVIDER,
  type StorageProvider,
  type UploadFolder,
} from './storage-provider.interface';

export class CreateUploadSignatureDto {
  @IsIn(['products', 'categories', 'avatars', 'reviews'])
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

// shortcut: wait for #3 JwtAuthGuard/RBAC + rate-limit on upload signature endpoint (security_spec.md §6.5)
@Controller('uploads')
export class UploadsController {
  constructor(
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
  ) {}

  @Post('signature')
  createSignature(@Body() dto: CreateUploadSignatureDto) {
    const signed = this.storage.createUploadSignature({
      folder: dto.folder,
      mimeType: dto.mime_type,
      fileSizeBytes: dto.file_size_bytes,
      productId: dto.product_id,
    });
    return okResponse(signed);
  }
}
