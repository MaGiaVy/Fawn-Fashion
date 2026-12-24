import { HttpStatus } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { BusinessException } from '../common/api-response';

export const MIN_PASSWORD_LENGTH = 10;
export const MAX_PASSWORD_LENGTH = 128;

// Denylist of common/weak passwords (docs/security_spec.md §2.2)
const COMMON_PASSWORDS = new Set([
  '1234567890',
  '0123456789',
  '12345678901',
  '123456789012',
  'password12',
  'password123',
  'password1234',
  'qwerty1234',
  'qwerty12345',
  'qwertyuiop',
  'abcdefghij',
  'abc1234567',
  'admin12345',
  'admin123456',
  'iloveyou12',
  'welcome123',
  'letmein123',
  'football12',
  'princess12',
  'sunshine12',
  'dragon1234',
  'monkey1234',
  'shadow1234',
  'master1234',
  'superman12',
  'matkhau123',
  'matkhau1234',
  'vietnam123',
  'vietnam1234',
  'saigon1968',
  'fawn123456',
  'fawnfashion',
  '0000000000',
  '1111111111',
  '9999999999',
  'aaaaaaaaaa',
]);

// Pre-computed dummy bcrypt hash to equalize timing when email is not found
const DUMMY_BCRYPT_HASH =
  '$2a$12$C6UzMDM.H6dfI/f/IKxGhu6pA0.o/X9S0dL8V5V2x9k9s8Q7Z0l3m';

export function getBcryptCost(): number {
  const parsed = Number(process.env.BCRYPT_COST ?? 12);
  if (process.env.NODE_ENV === 'test' && Number.isFinite(parsed) && parsed >= 4) {
    return parsed;
  }
  return Number.isFinite(parsed) && parsed >= 12 ? parsed : 12;
}

export function validatePasswordPolicy(password: string, email?: string): void {
  if (!password || password.length < MIN_PASSWORD_LENGTH) {
    throw new BusinessException(
      'VALIDATION_ERROR',
      `Mật khẩu phải có tối thiểu ${MIN_PASSWORD_LENGTH} ký tự.`,
      HttpStatus.BAD_REQUEST,
      [{ field: 'password', reason: `Tối thiểu ${MIN_PASSWORD_LENGTH} ký tự` }],
    );
  }

  if (password.length > MAX_PASSWORD_LENGTH) {
    throw new BusinessException(
      'VALIDATION_ERROR',
      `Mật khẩu không được vượt quá ${MAX_PASSWORD_LENGTH} ký tự.`,
      HttpStatus.BAD_REQUEST,
      [{ field: 'password', reason: `Tối đa ${MAX_PASSWORD_LENGTH} ký tự` }],
    );
  }

  const lower = password.trim().toLowerCase();
  if (COMMON_PASSWORDS.has(lower)) {
    throw new BusinessException(
      'VALIDATION_ERROR',
      'Mật khẩu quá phổ biến, vui lòng chọn mật khẩu khác an toàn hơn.',
      HttpStatus.BAD_REQUEST,
      [{ field: 'password', reason: 'Mật khẩu thuộc danh sách phổ biến' }],
    );
  }

  if (email) {
    const normalizedEmail = email.trim().toLowerCase();
    const localPart = normalizedEmail.split('@')[0] ?? '';
    if (lower === normalizedEmail || (localPart.length >= 4 && lower === localPart)) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Mật khẩu không được trùng với địa chỉ email của bạn.',
        HttpStatus.BAD_REQUEST,
        [{ field: 'password', reason: 'Mật khẩu trùng email' }],
      );
    }
  }
}

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, getBcryptCost());
}

export async function verifyPassword(plain: string, hash: string | null): Promise<boolean> {
  const target = hash ?? DUMMY_BCRYPT_HASH;
  const matched = await bcrypt.compare(plain, target);
  return Boolean(hash && matched);
}
