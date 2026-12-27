import { HttpStatus, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { BusinessException } from '../common/api-response';
import { uuidv7 } from '../common/uuidv7';
import type {
  CreateUploadSignatureInput,
  SignedUploadParams,
  StorageProvider,
  UploadFolder,
} from './storage-provider.interface';

export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

const FOLDER_RULES: Record<UploadFolder, { prefix: string; maxBytes: number }> = {
  products: { prefix: 'fawn/products', maxBytes: 5 * 1024 * 1024 },
  categories: { prefix: 'fawn/categories', maxBytes: 3 * 1024 * 1024 },
  avatars: { prefix: 'fawn/avatars', maxBytes: 5 * 1024 * 1024 },
  reviews: { prefix: 'fawn/reviews', maxBytes: 5 * 1024 * 1024 },
  returns: { prefix: 'fawn/returns', maxBytes: 5 * 1024 * 1024 },
};

/**
 * Cloudinary direct-upload signer implementing StorageProvider.
 * Backend never buffers or proxies file bytes through RAM.
 * Fails fast outside test/development if required Cloudinary env vars are missing (security_spec.md §8).
 */
@Injectable()
export class CloudinaryStorageAdapter implements StorageProvider {
  private getConfig() {
    const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim() || '';
    const apiKey = process.env.CLOUDINARY_API_KEY?.trim() || '';
    const apiSecret = process.env.CLOUDINARY_API_SECRET?.trim() || '';

    if (cloudName && apiKey && apiSecret) {
      return { cloudName, apiKey, apiSecret, isMock: false };
    }

    const env = process.env.NODE_ENV ?? 'development';
    if (env !== 'test' && env !== 'development') {
      throw new BusinessException(
        'INTERNAL_SERVER_ERROR',
        'Thiếu cấu hình Cloudinary (CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET).',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }

    // Explicit test/local mock mode (never used in production)
    return {
      cloudName: cloudName || 'fawn-local-mock',
      apiKey: apiKey || 'mock-api-key',
      apiSecret: apiSecret || `mock-${process.pid}`,
      isMock: true,
    };
  }

  createUploadSignature(input: CreateUploadSignatureInput): SignedUploadParams {
    const rule = FOLDER_RULES[input.folder];
    if (!rule) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Thư mục upload không hợp lệ.',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (!ALLOWED_IMAGE_MIME_TYPES.has(input.mimeType)) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Ảnh phải có định dạng JPG/PNG/WebP.',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (
      !Number.isInteger(input.fileSizeBytes) ||
      input.fileSizeBytes <= 0 ||
      input.fileSizeBytes > rule.maxBytes
    ) {
      const maxMb = Math.round(rule.maxBytes / (1024 * 1024));
      throw new BusinessException(
        'VALIDATION_ERROR',
        `Dung lượng ảnh phải lớn hơn 0 và tối đa ${maxMb}MB.`,
        HttpStatus.BAD_REQUEST,
      );
    }

    const { cloudName, apiKey, apiSecret, isMock } = this.getConfig();
    const timestamp = Math.floor(Date.now() / 1000);
    const folder = input.productId ? `${rule.prefix}/${input.productId}` : rule.prefix;
    const publicId = `${folder}/${uuidv7()}`;
    const allowedFormats = ['jpg', 'jpeg', 'png', 'webp'];

    // Cloudinary official signing algorithm: SHA-1 of alphabetically sorted params + api_secret
    const paramsToSign: Record<string, string | number> = {
      allowed_formats: allowedFormats.join(','),
      folder,
      public_id: publicId,
      timestamp,
    };
    const serialized = Object.keys(paramsToSign)
      .sort()
      .map((k) => `${k}=${paramsToSign[k]}`)
      .join('&');

    const signature = createHash('sha1').update(`${serialized}${apiSecret}`).digest('hex');

    return {
      provider: isMock ? 'mock' : 'cloudinary',
      upload_url: `https://api.cloudinary.com/v1_1/${cloudName}/image/upload`,
      cloud_name: cloudName,
      api_key: apiKey,
      timestamp,
      signature,
      folder,
      public_id: publicId,
      allowed_formats: allowedFormats,
      max_file_size_bytes: rule.maxBytes,
    };
  }

  validatePersistedMedia(params: {
    objectKey: string;
    imageUrl: string;
    mimeType?: string;
    fileSizeBytes?: number;
    folder?: UploadFolder;
  }): void {
    const folder = params.folder ?? 'products';
    const rule = FOLDER_RULES[folder];

    if (!params.objectKey.startsWith(`${rule.prefix}/`) || params.objectKey.includes('..')) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        `object_key không thuộc thư mục hợp lệ (${rule.prefix}/).`,
        HttpStatus.BAD_REQUEST,
      );
    }

    if (folder === 'returns' || folder === 'reviews') {
      const { cloudName } = this.getConfig();
      const expectedPrefix = `https://res.cloudinary.com/${cloudName}/image/upload/`;
      const suffix = params.imageUrl.startsWith(expectedPrefix)
        ? params.imageUrl.slice(expectedPrefix.length)
        : '';
      const normalizedPath = suffix.replace(/^v\d+\//, '');
      const hasUnsafeChars = /[?#\\]/.test(suffix) || suffix.includes('..');
      const matchesKey =
        folder === 'reviews'
          ? normalizedPath.startsWith(`${params.objectKey}.`) &&
            /^(jpg|jpeg|png|webp)$/i.test(
              normalizedPath.slice(params.objectKey.length + 1),
            )
          : normalizedPath === params.objectKey ||
            (normalizedPath.startsWith(`${params.objectKey}.`) &&
              /^(jpg|jpeg|png|webp)$/i.test(
                normalizedPath.slice(params.objectKey.length + 1),
              ));

      if (!suffix || hasUnsafeChars || !matchesKey) {
        throw new BusinessException(
          'VALIDATION_ERROR',
          `URL ảnh minh chứng phải thuộc đúng tài khoản Cloudinary của hệ thống, thư mục ${rule.prefix}/ và đuôi jpg/jpeg/png/webp.`,
          HttpStatus.BAD_REQUEST,
        );
      }
    } else {
      const isAllowedLocalAsset = params.imageUrl.startsWith('/images/');
      const isAllowedCloudinary = params.imageUrl.startsWith('https://res.cloudinary.com/');
      if (!isAllowedCloudinary && !isAllowedLocalAsset) {
        throw new BusinessException(
          'VALIDATION_ERROR',
          'URL ảnh phải thuộc Cloudinary CDN hợp lệ.',
          HttpStatus.BAD_REQUEST,
        );
      }
    }

    if (params.mimeType && !ALLOWED_IMAGE_MIME_TYPES.has(params.mimeType)) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Định dạng MIME ảnh không được hỗ trợ (chỉ nhận JPG/PNG/WebP).',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (
      params.fileSizeBytes !== undefined &&
      (params.fileSizeBytes <= 0 || params.fileSizeBytes > rule.maxBytes)
    ) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        `Dung lượng ảnh vượt quá giới hạn cho phép (${Math.round(rule.maxBytes / (1024 * 1024))}MB).`,
        HttpStatus.BAD_REQUEST,
      );
    }
  }
}
