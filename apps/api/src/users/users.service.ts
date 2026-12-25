import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/auth.types';
import { BusinessException } from '../common/api-response';
import { PrismaService } from '../prisma/prisma.service';
import {
  STORAGE_PROVIDER,
  type SignedUploadParams,
  type StorageProvider,
} from '../storage/storage-provider.interface';

export const VN_PHONE_REGEX = /^(03|05|07|08|09)\d{8}$/;
export const ISO_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

export interface UserProfileResponse {
  id: string;
  email: string;
  full_name: string;
  phone: string | null;
  avatar_url: string | null;
  date_of_birth: string | null;
  gender: string | null;
  status: string;
  email_verified_at: string | null;
  has_password: boolean;
  google_linked: boolean;
  created_at: string;
  roles: AuthenticatedUser['roles'];
  permissions: AuthenticatedUser['permissions'];
}

export interface UpdateProfileInput {
  full_name?: string;
  phone?: string | null;
  date_of_birth?: string | null;
  gender?: 'MALE' | 'FEMALE' | 'OTHER' | null;
  avatar_key?: string | null;
  avatar_url?: string | null;
  avatar_mime_type?: string;
  avatar_file_size_bytes?: number;
}

function parseStrictDateOfBirth(raw: string): Date {
  const match = ISO_DATE_REGEX.exec(raw);
  if (!match) {
    throw new BusinessException(
      'VALIDATION_ERROR',
      'Ngày sinh phải có định dạng YYYY-MM-DD.',
      HttpStatus.BAD_REQUEST,
      [{ field: 'date_of_birth', reason: 'Định dạng không hợp lệ' }],
    );
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    throw new BusinessException(
      'VALIDATION_ERROR',
      'Ngày sinh không tồn tại trên lịch.',
      HttpStatus.BAD_REQUEST,
      [{ field: 'date_of_birth', reason: 'Ngày không hợp lệ' }],
    );
  }

  const now = new Date();
  if (year < 1900 || parsed.getTime() > now.getTime()) {
    throw new BusinessException(
      'VALIDATION_ERROR',
      'Ngày sinh phải từ năm 1900 đến hiện tại.',
      HttpStatus.BAD_REQUEST,
      [{ field: 'date_of_birth', reason: 'Ngày sinh ngoài phạm vi cho phép' }],
    );
  }

  return parsed;
}

function formatDateOnly(date: Date | null): string | null {
  if (!date) return null;
  return date.toISOString().slice(0, 10);
}

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
  ) {}

  async getProfile(user: AuthenticatedUser): Promise<UserProfileResponse> {
    const dbUser = await this.prisma.user.findFirst({
      where: { id: user.id, deletedAt: null },
      select: {
        id: true,
        email: true,
        fullName: true,
        phone: true,
        avatarUrl: true,
        dateOfBirth: true,
        gender: true,
        status: true,
        emailVerifiedAt: true,
        passwordHash: true,
        googleId: true,
        createdAt: true,
      },
    });

    if (!dbUser) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy hồ sơ người dùng.',
        HttpStatus.NOT_FOUND,
      );
    }

    return {
      id: dbUser.id,
      email: dbUser.email,
      full_name: dbUser.fullName,
      phone: dbUser.phone,
      avatar_url: dbUser.avatarUrl,
      date_of_birth: formatDateOnly(dbUser.dateOfBirth),
      gender: dbUser.gender,
      status: dbUser.status,
      email_verified_at: dbUser.emailVerifiedAt
        ? dbUser.emailVerifiedAt.toISOString()
        : null,
      has_password: Boolean(dbUser.passwordHash),
      google_linked: Boolean(dbUser.googleId),
      created_at: dbUser.createdAt.toISOString(),
      roles: user.roles,
      permissions: user.permissions,
    };
  }

  async updateProfile(
    user: AuthenticatedUser,
    input: UpdateProfileInput,
  ): Promise<UserProfileResponse> {
    const data: {
      fullName?: string;
      phone?: string | null;
      dateOfBirth?: Date | null;
      gender?: string | null;
      avatarUrl?: string | null;
    } = {};

    if (input.full_name !== undefined) {
      const trimmed = input.full_name.trim();
      if (trimmed.length < 2 || trimmed.length > 100) {
        throw new BusinessException(
          'VALIDATION_ERROR',
          'Họ và tên phải từ 2 đến 100 ký tự.',
          HttpStatus.BAD_REQUEST,
          [{ field: 'full_name', reason: 'Độ dài 2–100 ký tự' }],
        );
      }
      data.fullName = trimmed;
    }

    if (input.phone !== undefined) {
      if (input.phone === null || input.phone.trim() === '') {
        data.phone = null;
      } else {
        const cleaned = input.phone.trim();
        if (!VN_PHONE_REGEX.test(cleaned)) {
          throw new BusinessException(
            'VALIDATION_ERROR',
            'Số điện thoại Việt Nam phải gồm 10 chữ số bắt đầu bằng 03, 05, 07, 08 hoặc 09.',
            HttpStatus.BAD_REQUEST,
            [{ field: 'phone', reason: 'Số điện thoại không hợp lệ' }],
          );
        }
        data.phone = cleaned;
      }
    }

    if (input.date_of_birth !== undefined) {
      if (input.date_of_birth === null || input.date_of_birth.trim() === '') {
        data.dateOfBirth = null;
      } else {
        data.dateOfBirth = parseStrictDateOfBirth(input.date_of_birth.trim());
      }
    }

    if (input.gender !== undefined) {
      data.gender = input.gender;
    }

    if (input.avatar_key !== undefined || input.avatar_url !== undefined) {
      if (
        input.avatar_url === null ||
        (input.avatar_key === null && input.avatar_url === undefined)
      ) {
        data.avatarUrl = null;
      } else {
        const objectKey = (input.avatar_key ?? '').trim();
        if (!objectKey) {
          throw new BusinessException(
            'VALIDATION_ERROR',
            'Thiếu mã ảnh đại diện (avatar_key) hợp lệ.',
            HttpStatus.BAD_REQUEST,
            [{ field: 'avatar_key', reason: 'Bắt buộc khi cập nhật ảnh đại diện' }],
          );
        }

        if (
          !input.avatar_mime_type ||
          input.avatar_file_size_bytes === undefined ||
          input.avatar_file_size_bytes === null
        ) {
          throw new BusinessException(
            'VALIDATION_ERROR',
            'Cập nhật ảnh đại diện yêu cầu cung cấp định dạng MIME và dung lượng tệp hợp lệ.',
            HttpStatus.BAD_REQUEST,
            [{ field: 'avatar_mime_type', reason: 'Bắt buộc kiểm tra MIME và dung lượng' }],
          );
        }

        const cloudName =
          process.env.CLOUDINARY_CLOUD_NAME?.trim() || 'fawn-local-mock';
        const expectedPrefix = `https://res.cloudinary.com/${cloudName}/image/upload/`;
        const imageUrl =
          input.avatar_url?.trim() || `${expectedPrefix}${objectKey}`;

        const suffix = imageUrl.startsWith(expectedPrefix)
          ? imageUrl.slice(expectedPrefix.length)
          : '';
        const normalizedPath = suffix.replace(/^v\d+\//, '');
        const hasUnsafeChars = /[?#\\]/.test(suffix) || suffix.includes('..');
        const matchesKey =
          normalizedPath === objectKey ||
          (normalizedPath.startsWith(`${objectKey}.`) &&
            /^(jpg|jpeg|png|webp)$/i.test(
              normalizedPath.slice(objectKey.length + 1),
            ));

        if (!suffix || hasUnsafeChars || !matchesKey) {
          throw new BusinessException(
            'VALIDATION_ERROR',
            'URL ảnh đại diện phải thuộc đúng tài khoản Cloudinary của hệ thống và khớp với avatar_key.',
            HttpStatus.BAD_REQUEST,
            [{ field: 'avatar_url', reason: 'URL không khớp cloud hoặc avatar_key' }],
          );
        }

        this.storage.validatePersistedMedia({
          objectKey,
          imageUrl,
          mimeType: input.avatar_mime_type,
          fileSizeBytes: input.avatar_file_size_bytes,
          folder: 'avatars',
        });
        data.avatarUrl = imageUrl;
      }
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data,
    });

    return this.getProfile(user);
  }

  createAvatarUploadSignature(input: {
    content_type: string;
    file_size_bytes: number;
  }): SignedUploadParams {
    return this.storage.createUploadSignature({
      folder: 'avatars',
      mimeType: input.content_type,
      fileSizeBytes: input.file_size_bytes,
    });
  }

  async listSessions(user: AuthenticatedUser) {
    const now = new Date();
    const sessions = await this.prisma.userSession.findMany({
      where: {
        userId: user.id,
        status: 'ACTIVE',
        expiresAt: { gt: now },
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        ipAddress: true,
        userAgent: true,
        createdAt: true,
        expiresAt: true,
      },
    });

    return sessions.map((s) => ({
      id: s.id,
      ip_address: s.ipAddress,
      user_agent: s.userAgent,
      created_at: s.createdAt.toISOString(),
      expires_at: s.expiresAt.toISOString(),
      is_current: s.id === user.sessionId,
    }));
  }

  async revokeSession(
    user: AuthenticatedUser,
    sessionId: string,
  ): Promise<{ revoked_session_id: string }> {
    const existing = await this.prisma.userSession.findFirst({
      where: {
        id: sessionId,
        userId: user.id,
      },
      select: { id: true, status: true },
    });

    if (!existing) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy phiên đăng nhập.',
        HttpStatus.NOT_FOUND,
      );
    }

    await this.prisma.userSession.updateMany({
      where: { id: sessionId, userId: user.id },
      data: { status: 'REVOKED' },
    });

    return { revoked_session_id: sessionId };
  }
}
