import { HttpStatus, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { BusinessException } from '../common/api-response';
import { uuidv7 } from '../common/uuidv7';
import { PrismaService } from '../prisma/prisma.service';
import {
  ShippingLocationsService,
  type GhnAddressMode,
} from '../shipping/ghn-locations.service';

export const MAX_ADDRESSES_PER_USER = 10; // BR-01-09

export interface CreateAddressInput {
  recipient_name: string;
  recipient_phone: string;
  province_id: number;
  district_id?: number | null;
  ward_code: string;
  street_address: string;
  address_type?: 'HOME' | 'OFFICE';
  is_default?: boolean;
}

export interface UpdateAddressInput {
  recipient_name?: string;
  recipient_phone?: string;
  province_id?: number;
  district_id?: number | null;
  ward_code?: string;
  street_address?: string;
  address_type?: 'HOME' | 'OFFICE';
  is_default?: boolean;
}

export interface AddressResponse {
  id: string;
  recipient_name: string;
  recipient_phone: string;
  province_id: number;
  province_name: string;
  district_id: number | null;
  district_name: string | null;
  ward_code: string;
  ward_name: string;
  street_address: string;
  address_type: 'HOME' | 'OFFICE';
  address_mode: GhnAddressMode;
  is_default: boolean;
  created_at: string;
  updated_at: string;
}

interface AddressRowWithLocations {
  id: string;
  recipientName: string;
  recipientPhone: string;
  provinceId: number;
  districtId: number | null;
  wardCode: string;
  streetAddress: string;
  addressType: string;
  isDefault: boolean;
  createdAt: Date;
  updatedAt: Date;
  province: { id: number; name: string };
  district: { id: number; name: string } | null;
  ward: { code: string; name: string };
}

function formatAddress(
  row: AddressRowWithLocations,
  mode: GhnAddressMode,
): AddressResponse {
  return {
    id: row.id,
    recipient_name: row.recipientName,
    recipient_phone: row.recipientPhone,
    province_id: row.provinceId,
    province_name: row.province.name,
    district_id: row.districtId,
    district_name: row.district?.name ?? null,
    ward_code: row.wardCode,
    ward_name: row.ward.name,
    street_address: row.streetAddress,
    address_type: row.addressType as 'HOME' | 'OFFICE',
    address_mode: mode,
    is_default: row.isDefault,
    created_at: row.createdAt.toISOString(),
    updated_at: row.updatedAt.toISOString(),
  };
}

const ADDRESS_INCLUDE = {
  province: { select: { id: true, name: true } },
  district: { select: { id: true, name: true } },
  ward: { select: { code: true, name: true } },
} as const;

@Injectable()
export class AddressesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly locations: ShippingLocationsService,
  ) {}

  async list(userId: string): Promise<{
    address_mode: GhnAddressMode;
    max_addresses: number;
    items: AddressResponse[];
  }> {
    const mode = this.locations.getCurrentMode();
    const rows = await this.prisma.userAddress.findMany({
      where: { userId },
      orderBy: [{ isDefault: 'desc' }, { updatedAt: 'desc' }],
      include: ADDRESS_INCLUDE,
    });

    return {
      address_mode: mode,
      max_addresses: MAX_ADDRESSES_PER_USER,
      items: rows.map((row) => formatAddress(row, mode)),
    };
  }

  async create(
    userId: string,
    input: CreateAddressInput,
  ): Promise<AddressResponse> {
    const recipientName = input.recipient_name.trim();
    const streetAddress = input.street_address.trim();
    if (recipientName.length < 2 || recipientName.length > 100) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Vui lòng nhập họ tên người nhận từ 2 đến 100 ký tự.',
        HttpStatus.BAD_REQUEST,
        [{ field: 'recipient_name', reason: 'Độ dài 2–100 ký tự sau khi bỏ khoảng trắng' }],
      );
    }
    if (streetAddress.length < 5 || streetAddress.length > 255) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Vui lòng nhập địa chỉ chi tiết từ 5 đến 255 ký tự.',
        HttpStatus.BAD_REQUEST,
        [{ field: 'street_address', reason: 'Độ dài 5–255 ký tự sau khi bỏ khoảng trắng' }],
      );
    }

    const validated = await this.locations.validateAddressLocation({
      provinceId: input.province_id,
      districtId: input.district_id ?? null,
      wardCode: input.ward_code.trim(),
    });

    const created = await this.prisma.$transaction(async (tx) => {
      const existingCount = await tx.userAddress.count({
        where: { userId },
      });
      if (existingCount >= MAX_ADDRESSES_PER_USER) {
        throw new BusinessException(
          'ADDRESS_LIMIT_EXCEEDED',
          `Bạn chỉ được lưu tối đa ${MAX_ADDRESSES_PER_USER} địa chỉ giao hàng. Vui lòng xóa bớt địa chỉ cũ.`,
          HttpStatus.BAD_REQUEST,
        );
      }

      const shouldBeDefault =
        existingCount === 0 ? true : Boolean(input.is_default);

      if (shouldBeDefault) {
        await tx.userAddress.updateMany({
          where: { userId, isDefault: true },
          data: { isDefault: false },
        });
      }

      return tx.userAddress.create({
        data: {
          id: uuidv7(),
          userId,
          recipientName,
          recipientPhone: input.recipient_phone.trim(),
          provinceId: validated.province.id,
          districtId: validated.district?.id ?? null,
          wardCode: validated.ward.code,
          streetAddress,
          addressType: input.address_type ?? 'HOME',
          isDefault: shouldBeDefault,
        },
        include: ADDRESS_INCLUDE,
      });
    });

    return formatAddress(created, validated.mode);
  }

  async update(
    userId: string,
    addressId: string,
    input: UpdateAddressInput,
  ): Promise<AddressResponse> {
    const mode = this.locations.getCurrentMode();

    const trimmedRecipientName =
      input.recipient_name !== undefined ? input.recipient_name.trim() : undefined;
    if (
      trimmedRecipientName !== undefined &&
      (trimmedRecipientName.length < 2 || trimmedRecipientName.length > 100)
    ) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Vui lòng nhập họ tên người nhận từ 2 đến 100 ký tự.',
        HttpStatus.BAD_REQUEST,
        [{ field: 'recipient_name', reason: 'Độ dài 2–100 ký tự sau khi bỏ khoảng trắng' }],
      );
    }

    const trimmedStreetAddress =
      input.street_address !== undefined ? input.street_address.trim() : undefined;
    if (
      trimmedStreetAddress !== undefined &&
      (trimmedStreetAddress.length < 5 || trimmedStreetAddress.length > 255)
    ) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Vui lòng nhập địa chỉ chi tiết từ 5 đến 255 ký tự.',
        HttpStatus.BAD_REQUEST,
        [{ field: 'street_address', reason: 'Độ dài 5–255 ký tự sau khi bỏ khoảng trắng' }],
      );
    }

    const locationChanged =
      input.province_id !== undefined ||
      input.district_id !== undefined ||
      input.ward_code !== undefined;

    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.userAddress.findFirst({
        where: { id: addressId, userId },
      });
      if (!existing) {
        throw new BusinessException(
          'RESOURCE_NOT_FOUND',
          'Không tìm thấy địa chỉ giao hàng.',
          HttpStatus.NOT_FOUND,
        );
      }

      let nextProvinceId = existing.provinceId;
      let nextDistrictId = existing.districtId;
      let nextWardCode = existing.wardCode;

      if (locationChanged) {
        const targetProvinceId = input.province_id ?? existing.provinceId;
        const targetDistrictId =
          input.district_id !== undefined
            ? input.district_id
            : mode === 'LEGACY_3_LEVEL'
              ? existing.districtId
              : null;
        const targetWardCode = (input.ward_code ?? existing.wardCode).trim();

        const validated = await this.locations.validateAddressLocation(
          {
            provinceId: targetProvinceId,
            districtId: targetDistrictId,
            wardCode: targetWardCode,
          },
          mode,
        );
        nextProvinceId = validated.province.id;
        nextDistrictId = validated.district?.id ?? null;
        nextWardCode = validated.ward.code;
      }

      let nextIsDefault = existing.isDefault;

      if (input.is_default === true) {
        await tx.userAddress.updateMany({
          where: { userId, isDefault: true, id: { not: addressId } },
          data: { isDefault: false },
        });
        nextIsDefault = true;
      } else if (input.is_default === false && existing.isDefault) {
        // Never leave a non-empty address book without a default address (BR-01-09)
        const fallback = await tx.userAddress.findFirst({
          where: { userId, id: { not: addressId } },
          orderBy: { updatedAt: 'desc' },
          select: { id: true },
        });
        if (fallback) {
          await tx.userAddress.update({
            where: { id: addressId, userId },
            data: { isDefault: false },
          });
          await tx.userAddress.update({
            where: { id: fallback.id, userId },
            data: { isDefault: true },
          });
          nextIsDefault = false;
        } else {
          nextIsDefault = true;
        }
      }

      return tx.userAddress.update({
        where: { id: addressId, userId },
        data: {
          ...(trimmedRecipientName !== undefined
            ? { recipientName: trimmedRecipientName }
            : {}),
          ...(input.recipient_phone !== undefined
            ? { recipientPhone: input.recipient_phone.trim() }
            : {}),
          ...(locationChanged
            ? {
                provinceId: nextProvinceId,
                districtId: nextDistrictId,
                wardCode: nextWardCode,
              }
            : {}),
          ...(trimmedStreetAddress !== undefined
            ? { streetAddress: trimmedStreetAddress }
            : {}),
          ...(input.address_type !== undefined
            ? { addressType: input.address_type }
            : {}),
          isDefault: nextIsDefault,
        },
        include: ADDRESS_INCLUDE,
      });
    });

    return formatAddress(updated, mode);
  }

  async setDefault(
    userId: string,
    addressId: string,
  ): Promise<AddressResponse> {
    const mode = this.locations.getCurrentMode();

    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.userAddress.findFirst({
        where: { id: addressId, userId },
        select: { id: true },
      });
      if (!existing) {
        throw new BusinessException(
          'RESOURCE_NOT_FOUND',
          'Không tìm thấy địa chỉ giao hàng.',
          HttpStatus.NOT_FOUND,
        );
      }

      await tx.userAddress.updateMany({
        where: { userId, isDefault: true, id: { not: addressId } },
        data: { isDefault: false },
      });

      return tx.userAddress.update({
        where: { id: addressId, userId },
        data: { isDefault: true },
        include: ADDRESS_INCLUDE,
      });
    });

    return formatAddress(updated, mode);
  }

  async remove(
    userId: string,
    addressId: string,
  ): Promise<{ deleted: true; id: string; promoted_default_id: string | null }> {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.userAddress.findFirst({
        where: { id: addressId, userId },
        select: { id: true, isDefault: true },
      });
      if (!existing) {
        throw new BusinessException(
          'RESOURCE_NOT_FOUND',
          'Không tìm thấy địa chỉ giao hàng.',
          HttpStatus.NOT_FOUND,
        );
      }

      await tx.userAddress.delete({ where: { id: addressId, userId } });

      let promotedDefaultId: string | null = null;
      if (existing.isDefault) {
        const nextDefault = await tx.userAddress.findFirst({
          where: { userId },
          orderBy: { updatedAt: 'desc' },
          select: { id: true },
        });
        if (nextDefault) {
          await tx.userAddress.update({
            where: { id: nextDefault.id, userId },
            data: { isDefault: true },
          });
          promotedDefaultId = nextDefault.id;
        }
      }

      return {
        deleted: true,
        id: addressId,
        promoted_default_id: promotedDefaultId,
      };
    });
  }

  /**
   * Public cross-module lookup for OrdersModule (anti-IDOR + Table Ownership).
   * Always scopes by userId and returns 404 when missing or owned by another user.
   */
  async findAddressSnapshotForUser(
    userId: string,
    addressId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<{
    id: string;
    recipient_name: string;
    recipient_phone: string;
    province_id: number;
    province_name: string;
    district_id: number | null;
    district_name: string | null;
    ward_code: string;
    ward_name: string;
    street_address: string;
    address_type: 'HOME' | 'OFFICE';
    address_mode: GhnAddressMode;
  }> {
    const client = tx ?? this.prisma;
    const mode = this.locations.getCurrentMode();
    const row = await client.userAddress.findFirst({
      where: { id: addressId, userId },
      include: ADDRESS_INCLUDE,
    });
    if (!row) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy địa chỉ giao hàng.',
        HttpStatus.NOT_FOUND,
      );
    }
    return {
      id: row.id,
      recipient_name: row.recipientName,
      recipient_phone: row.recipientPhone,
      province_id: row.provinceId,
      province_name: row.province.name,
      district_id: row.districtId,
      district_name: row.district?.name ?? null,
      ward_code: row.wardCode,
      ward_name: row.ward.name,
      street_address: row.streetAddress,
      address_type: row.addressType as 'HOME' | 'OFFICE',
      address_mode: mode,
    };
  }
}
