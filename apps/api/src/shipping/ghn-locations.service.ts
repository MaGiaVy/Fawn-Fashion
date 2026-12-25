import { HttpStatus, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { BusinessException } from '../common/api-response';
import { PrismaService } from '../prisma/prisma.service';

export type GhnAddressMode = 'NEW_2_LEVEL' | 'LEGACY_3_LEVEL';

export const GHN_LOCATION_CLIENT = Symbol('GHN_LOCATION_CLIENT');

export interface GhnRawProvince {
  ProvinceID: number;
  ProvinceName: string;
  Code?: string | null;
  Status?: number;
}

export interface GhnRawDistrict {
  DistrictID: number;
  ProvinceID: number;
  DistrictName: string;
  Status?: number;
}

export interface GhnRawWard {
  WardCode: string;
  DistrictID?: number | null;
  ProvinceID?: number | null;
  WardName: string;
  Status?: number;
}

export interface GhnLocationClient {
  fetchProvinces(): Promise<GhnRawProvince[]>;
  fetchDistricts(provinceId: number): Promise<GhnRawDistrict[]>;
  fetchWardsByProvince(provinceId: number): Promise<GhnRawWard[] | null>;
  fetchWardsByDistrict(districtId: number): Promise<GhnRawWard[]>;
}

export function getGhnAddressMode(): GhnAddressMode {
  const raw = (process.env.GHN_ADDRESS_MODE ?? '').trim().toUpperCase();
  if (raw === 'LEGACY_3_LEVEL' || raw === '3-LEVEL' || raw === '3_LEVEL') {
    return 'LEGACY_3_LEVEL';
  }
  return 'NEW_2_LEVEL';
}

interface GhnApiEnvelope<T> {
  code?: number;
  message?: string;
  data?: T | null;
}

/**
 * Real GHN Sandbox / Production Master-Data HTTP client.
 * Reusable by #09/#10 ShippingCarrierAdapter without re-implementing HTTP calls.
 */
@Injectable()
export class GhnSandboxLocationClient implements GhnLocationClient {
  private readonly logger = new Logger(GhnSandboxLocationClient.name);

  private getConfig(): { endpoint: string; token: string } {
    const endpoint = (
      process.env.GHN_ENDPOINT ??
      'https://dev-online-gateway.ghn.vn/shiip/public-api'
    ).replace(/\/+$/, '');
    const token = process.env.GHN_TOKEN?.trim() ?? '';
    if (!token) {
      throw new BusinessException(
        'INTERNAL_SERVER_ERROR',
        'Thiếu cấu hình GHN_TOKEN để đồng bộ địa giới từ GHN Sandbox.',
        HttpStatus.BAD_GATEWAY,
      );
    }
    return { endpoint, token };
  }

  private async requestGhn<T>(
    path: string,
    method: 'GET' | 'POST',
    body?: Record<string, unknown>,
  ): Promise<GhnApiEnvelope<T>> {
    const { endpoint, token } = this.getConfig();
    const res = await fetch(`${endpoint}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Token: token,
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(8_000),
    });

    const json = (await res.json().catch(() => ({}))) as GhnApiEnvelope<T>;
    if (!res.ok || (json.code !== undefined && json.code !== 200)) {
      throw new Error(
        `GHN API ${path} failed (${res.status}): ${json.message ?? 'unknown error'}`,
      );
    }
    return json;
  }

  async fetchProvinces(): Promise<GhnRawProvince[]> {
    const res = await this.requestGhn<GhnRawProvince[]>(
      '/master-data/province',
      'GET',
    );
    return Array.isArray(res.data) ? res.data : [];
  }

  async fetchDistricts(provinceId: number): Promise<GhnRawDistrict[]> {
    const res = await this.requestGhn<GhnRawDistrict[]>(
      '/master-data/district',
      'POST',
      { province_id: provinceId },
    );
    return Array.isArray(res.data) ? res.data : [];
  }

  async fetchWardsByProvince(provinceId: number): Promise<GhnRawWard[] | null> {
    try {
      const res = await this.requestGhn<GhnRawWard[]>(
        '/master-data/ward',
        'POST',
        { province_id: provinceId },
      );
      if (Array.isArray(res.data) && res.data.length > 0) {
        return res.data;
      }
      return null;
    } catch (err) {
      // GHN Sandbox may still require district_id for /master-data/ward; caller falls back cleanly
      this.logger.warn(
        `GHN 2-level ward endpoint unavailable for province ${provinceId}, falling back via districts: ${err instanceof Error ? err.message : String(err)}`,
      );
      return null;
    }
  }

  async fetchWardsByDistrict(districtId: number): Promise<GhnRawWard[]> {
    const res = await this.requestGhn<GhnRawWard[]>(
      '/master-data/ward',
      'POST',
      { district_id: districtId },
    );
    return Array.isArray(res.data) ? res.data : [];
  }
}

export interface ValidatedLocation {
  mode: GhnAddressMode;
  province: { id: number; name: string };
  district: { id: number; name: string } | null;
  ward: { code: string; name: string; provinceId: number; districtId: number | null };
}

@Injectable()
export class ShippingLocationsService {
  private readonly logger = new Logger(ShippingLocationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    @Inject(GHN_LOCATION_CLIENT)
    private readonly ghnClient?: GhnLocationClient,
  ) {}

  getCurrentMode(): GhnAddressMode {
    return getGhnAddressMode();
  }

  async listProvinces() {
    const items = await this.prisma.shippingProvince.findMany({
      where: { isActive: true },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, code: true },
    });
    return {
      address_mode: this.getCurrentMode(),
      items,
    };
  }

  async listLocations(query: {
    level: 'province' | 'district' | 'ward';
    province_id?: number;
    district_id?: number;
  }) {
    const mode = this.getCurrentMode();

    if (query.level === 'province') {
      const items = await this.prisma.shippingProvince.findMany({
        where: { isActive: true },
        orderBy: { name: 'asc' },
        select: { id: true, name: true, code: true },
      });
      return { address_mode: mode, level: 'province' as const, items };
    }

    if (query.level === 'district') {
      if (mode !== 'LEGACY_3_LEVEL') {
        throw new BusinessException(
          'VALIDATION_ERROR',
          'Hệ thống đang chạy chế độ địa giới 2 cấp (NEW_2_LEVEL), không yêu cầu cấp Quận/Huyện.',
          HttpStatus.BAD_REQUEST,
        );
      }
      if (!query.province_id) {
        throw new BusinessException(
          'VALIDATION_ERROR',
          'Thiếu tham số province_id để tra cứu Quận/Huyện.',
          HttpStatus.BAD_REQUEST,
        );
      }
      const items = await this.prisma.shippingDistrict.findMany({
        where: { provinceId: query.province_id, isActive: true },
        orderBy: { name: 'asc' },
        select: { id: true, provinceId: true, name: true },
      });
      return {
        address_mode: mode,
        level: 'district' as const,
        items: items.map((d) => ({
          id: d.id,
          province_id: d.provinceId,
          name: d.name,
        })),
      };
    }

    // level === 'ward'
    if (mode === 'NEW_2_LEVEL') {
      if (!query.province_id) {
        throw new BusinessException(
          'VALIDATION_ERROR',
          'Thiếu tham số province_id để tra cứu Phường/Xã theo chế độ 2 cấp.',
          HttpStatus.BAD_REQUEST,
        );
      }
      const items = await this.prisma.shippingWard.findMany({
        where: { provinceId: query.province_id, isActive: true },
        orderBy: { name: 'asc' },
        select: { code: true, provinceId: true, districtId: true, name: true },
      });
      return {
        address_mode: mode,
        level: 'ward' as const,
        items: items.map((w) => ({
          code: w.code,
          province_id: w.provinceId,
          district_id: w.districtId,
          name: w.name,
        })),
      };
    }

    // LEGACY_3_LEVEL ward lookup
    if (!query.district_id) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Thiếu tham số district_id để tra cứu Phường/Xã theo chế độ 3 cấp.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const items = await this.prisma.shippingWard.findMany({
      where: {
        districtId: query.district_id,
        ...(query.province_id ? { provinceId: query.province_id } : {}),
        isActive: true,
      },
      orderBy: { name: 'asc' },
      select: { code: true, provinceId: true, districtId: true, name: true },
    });
    return {
      address_mode: mode,
      level: 'ward' as const,
      items: items.map((w) => ({
        code: w.code,
        province_id: w.provinceId,
        district_id: w.districtId,
        name: w.name,
      })),
    };
  }

  /**
   * Mode-aware GHN location hierarchy validation (BR-01-10, FR-08-02).
   * Shared by Address Book (#04) and Checkout/Shipping (#09/#10).
   */
  async validateAddressLocation(
    input: {
      provinceId: number;
      districtId?: number | null;
      wardCode: string;
    },
    mode: GhnAddressMode = this.getCurrentMode(),
  ): Promise<ValidatedLocation> {
    const province = await this.prisma.shippingProvince.findFirst({
      where: { id: input.provinceId, isActive: true },
      select: { id: true, name: true },
    });
    if (!province) {
      throw new BusinessException(
        'ADDRESS_INVALID_LOCATION',
        'Địa chỉ Tỉnh/Thành phố không hợp lệ hoặc không còn hỗ trợ giao hàng.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const ward = await this.prisma.shippingWard.findFirst({
      where: { code: input.wardCode, isActive: true },
      select: { code: true, name: true, provinceId: true, districtId: true },
    });
    if (!ward || ward.provinceId !== province.id) {
      throw new BusinessException(
        'ADDRESS_INVALID_LOCATION',
        'Địa chỉ Phường/Xã không hợp lệ hoặc không thuộc Tỉnh/Thành phố đã chọn.',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (mode === 'LEGACY_3_LEVEL') {
      if (input.districtId === null || input.districtId === undefined) {
        throw new BusinessException(
          'ADDRESS_INVALID_LOCATION',
          'Chế độ địa chỉ 3 cấp (LEGACY_3_LEVEL) yêu cầu chọn Quận/Huyện hợp lệ.',
          HttpStatus.BAD_REQUEST,
        );
      }

      const district = await this.prisma.shippingDistrict.findFirst({
        where: {
          id: input.districtId,
          provinceId: province.id,
          isActive: true,
        },
        select: { id: true, name: true },
      });
      if (!district || ward.districtId !== district.id) {
        throw new BusinessException(
          'ADDRESS_INVALID_LOCATION',
          'Địa chỉ Tỉnh/Quận/Phường không khớp quan hệ hành chính GHN.',
          HttpStatus.BAD_REQUEST,
        );
      }

      return { mode, province, district, ward };
    }

    // NEW_2_LEVEL default: district_id is optional; if supplied, verify consistency
    let district: { id: number; name: string } | null = null;
    if (input.districtId !== null && input.districtId !== undefined) {
      const foundDistrict = await this.prisma.shippingDistrict.findFirst({
        where: {
          id: input.districtId,
          provinceId: province.id,
          isActive: true,
        },
        select: { id: true, name: true },
      });
      if (
        !foundDistrict ||
        (ward.districtId !== null && ward.districtId !== foundDistrict.id)
      ) {
        throw new BusinessException(
          'ADDRESS_INVALID_LOCATION',
          'Mã Quận/Huyện không khớp với Tỉnh/Phường đã chọn.',
          HttpStatus.BAD_REQUEST,
        );
      }
      district = foundDistrict;
    }

    return { mode, province, district, ward };
  }

  /**
   * Synchronize GHN Master Data into shipping_provinces, shipping_districts, shipping_wards.
   * Upserts active units and soft-deactivates removed units (is_active = false, never hard-deleted — BR-08-09).
   */
  async syncLocations(overrideMode?: GhnAddressMode): Promise<{
    mode: GhnAddressMode;
    provinces_synced: number;
    districts_synced: number;
    wards_synced: number;
    synced_at: string;
  }> {
    const mode = overrideMode ?? this.getCurrentMode();
    const client = this.ghnClient ?? new GhnSandboxLocationClient();
    const syncedAt = new Date();

    let rawProvinces: GhnRawProvince[];
    try {
      rawProvinces = await client.fetchProvinces();
    } catch (err) {
      if (err instanceof BusinessException) throw err;
      this.logger.error(
        `GHN province sync failed: ${err instanceof Error ? err.message : String(err)}`,
      );
      throw new BusinessException(
        'INTERNAL_SERVER_ERROR',
        'Không thể đồng bộ danh mục địa giới từ GHN Sandbox. Dữ liệu hiện có được giữ nguyên.',
        HttpStatus.BAD_GATEWAY,
      );
    }

    const activeProvinces = rawProvinces.filter(
      (p) => Number.isInteger(p.ProvinceID) && p.ProvinceName && p.Status !== 2,
    );
    if (activeProvinces.length === 0) {
      throw new BusinessException(
        'INTERNAL_SERVER_ERROR',
        'GHN Sandbox trả về danh sách Tỉnh/Thành rỗng. Giữ nguyên dữ liệu hiện có.',
        HttpStatus.BAD_GATEWAY,
      );
    }

    const collectedDistricts: GhnRawDistrict[] = [];
    const collectedWards: Array<{
      code: string;
      provinceId: number;
      districtId: number | null;
      name: string;
    }> = [];

    try {
      for (const province of activeProvinces) {
        let resolved2LevelWards: GhnRawWard[] | null = null;
        if (mode === 'NEW_2_LEVEL') {
          resolved2LevelWards = await client.fetchWardsByProvince(
            province.ProvinceID,
          );
        }

        if (resolved2LevelWards && resolved2LevelWards.length > 0) {
          for (const w of resolved2LevelWards) {
            if (!w.WardCode || !w.WardName || w.Status === 2) continue;
            collectedWards.push({
              code: String(w.WardCode),
              provinceId: province.ProvinceID,
              // NEW_2_LEVEL does not sync shipping_districts; keep NULL to satisfy fk_shipping_wards_district (database_spec.md §7.1)
              districtId: null,
              name: w.WardName,
            });
          }
          continue;
        }

        // Fallback / LEGACY_3_LEVEL: fetch districts -> wards and persist both provinceId & districtId
        const districts = await client.fetchDistricts(province.ProvinceID);
        const activeDistricts = districts.filter(
          (d) => Number.isInteger(d.DistrictID) && d.DistrictName && d.Status !== 2,
        );
        for (const d of activeDistricts) {
          collectedDistricts.push({
            DistrictID: d.DistrictID,
            ProvinceID: province.ProvinceID,
            DistrictName: d.DistrictName,
            Status: d.Status,
          });
          const wards = await client.fetchWardsByDistrict(d.DistrictID);
          for (const w of wards) {
            if (!w.WardCode || !w.WardName || w.Status === 2) continue;
            collectedWards.push({
              code: String(w.WardCode),
              provinceId: province.ProvinceID,
              districtId: d.DistrictID,
              name: w.WardName,
            });
          }
        }
      }
    } catch (err) {
      if (err instanceof BusinessException) throw err;
      this.logger.error(
        `GHN location sync interrupted: ${err instanceof Error ? err.message : String(err)}`,
      );
      throw new BusinessException(
        'INTERNAL_SERVER_ERROR',
        'Đồng bộ địa giới GHN bị gián đoạn giữa chừng. Dữ liệu hiện có được giữ nguyên.',
        HttpStatus.BAD_GATEWAY,
      );
    }

    // Deduplicate by primary key so bulk INSERT ... ON CONFLICT never hits the same key twice in a batch
    const uniqueProvinces = Array.from(
      new Map(activeProvinces.map((p) => [p.ProvinceID, p])).values(),
    );
    const uniqueDistricts = Array.from(
      new Map(collectedDistricts.map((d) => [d.DistrictID, d])).values(),
    );
    const syncedDistrictIds = new Set(uniqueDistricts.map((d) => d.DistrictID));
    const uniqueWards = Array.from(
      new Map(
        collectedWards.map((w) => [
          w.code,
          {
            ...w,
            districtId:
              w.districtId !== null && syncedDistrictIds.has(w.districtId)
                ? w.districtId
                : null,
          },
        ]),
      ).values(),
    );

    const activeProvinceIds = uniqueProvinces.map((p) => p.ProvinceID);
    const activeDistrictIds = uniqueDistricts.map((d) => d.DistrictID);
    const activeWardCodes = uniqueWards.map((w) => w.code);
    const chunkSize = 500;

    await this.prisma.$transaction(
      async (tx) => {
        const useBulkSql = typeof tx.$executeRaw === 'function';

        if (useBulkSql) {
          for (let i = 0; i < uniqueProvinces.length; i += chunkSize) {
            const chunk = uniqueProvinces.slice(i, i + chunkSize);
            const values = chunk.map(
              (p) =>
                Prisma.sql`(${p.ProvinceID}, ${p.ProvinceName.slice(0, 120)}, CAST(${p.Code ? String(p.Code).slice(0, 20) : null} AS VARCHAR(20)), TRUE, ${syncedAt})`,
            );
            await tx.$executeRaw(Prisma.sql`
              INSERT INTO shipping_provinces (id, name, code, is_active, synced_at)
              VALUES ${Prisma.join(values)}
              ON CONFLICT (id) DO UPDATE SET
                name = EXCLUDED.name,
                code = EXCLUDED.code,
                is_active = TRUE,
                synced_at = EXCLUDED.synced_at
            `);
          }
        } else {
          for (let i = 0; i < uniqueProvinces.length; i += chunkSize) {
            const chunk = uniqueProvinces.slice(i, i + chunkSize);
            await Promise.all(
              chunk.map((p) =>
                tx.shippingProvince.upsert({
                  where: { id: p.ProvinceID },
                  update: {
                    name: p.ProvinceName.slice(0, 120),
                    code: p.Code ? String(p.Code).slice(0, 20) : null,
                    isActive: true,
                    syncedAt,
                  },
                  create: {
                    id: p.ProvinceID,
                    name: p.ProvinceName.slice(0, 120),
                    code: p.Code ? String(p.Code).slice(0, 20) : null,
                    isActive: true,
                    syncedAt,
                  },
                }),
              ),
            );
          }
        }

        await tx.shippingProvince.updateMany({
          where: { id: { notIn: activeProvinceIds }, isActive: true },
          data: { isActive: false, syncedAt },
        });

        if (uniqueDistricts.length > 0) {
          if (useBulkSql) {
            for (let i = 0; i < uniqueDistricts.length; i += chunkSize) {
              const chunk = uniqueDistricts.slice(i, i + chunkSize);
              const values = chunk.map(
                (d) =>
                  Prisma.sql`(${d.DistrictID}, ${d.ProvinceID}, ${d.DistrictName.slice(0, 120)}, TRUE, ${syncedAt})`,
              );
              await tx.$executeRaw(Prisma.sql`
                INSERT INTO shipping_districts (id, province_id, name, is_active, synced_at)
                VALUES ${Prisma.join(values)}
                ON CONFLICT (id) DO UPDATE SET
                  province_id = EXCLUDED.province_id,
                  name = EXCLUDED.name,
                  is_active = TRUE,
                  synced_at = EXCLUDED.synced_at
              `);
            }
          } else {
            for (let i = 0; i < uniqueDistricts.length; i += chunkSize) {
              const chunk = uniqueDistricts.slice(i, i + chunkSize);
              await Promise.all(
                chunk.map((d) =>
                  tx.shippingDistrict.upsert({
                    where: { id: d.DistrictID },
                    update: {
                      provinceId: d.ProvinceID,
                      name: d.DistrictName.slice(0, 120),
                      isActive: true,
                      syncedAt,
                    },
                    create: {
                      id: d.DistrictID,
                      provinceId: d.ProvinceID,
                      name: d.DistrictName.slice(0, 120),
                      isActive: true,
                      syncedAt,
                    },
                  }),
                ),
              );
            }
          }

          await tx.shippingDistrict.updateMany({
            where: { id: { notIn: activeDistrictIds }, isActive: true },
            data: { isActive: false, syncedAt },
          });
        }

        if (uniqueWards.length > 0) {
          if (useBulkSql) {
            for (let i = 0; i < uniqueWards.length; i += chunkSize) {
              const chunk = uniqueWards.slice(i, i + chunkSize);
              const values = chunk.map(
                (w) =>
                  Prisma.sql`(${w.code}, ${w.provinceId}, CAST(${w.districtId} AS INTEGER), ${w.name.slice(0, 120)}, TRUE, ${syncedAt})`,
              );
              await tx.$executeRaw(Prisma.sql`
                INSERT INTO shipping_wards (code, province_id, district_id, name, is_active, synced_at)
                VALUES ${Prisma.join(values)}
                ON CONFLICT (code) DO UPDATE SET
                  province_id = EXCLUDED.province_id,
                  district_id = EXCLUDED.district_id,
                  name = EXCLUDED.name,
                  is_active = TRUE,
                  synced_at = EXCLUDED.synced_at
              `);
            }
          } else {
            for (let i = 0; i < uniqueWards.length; i += chunkSize) {
              const chunk = uniqueWards.slice(i, i + chunkSize);
              await Promise.all(
                chunk.map((w) =>
                  tx.shippingWard.upsert({
                    where: { code: w.code },
                    update: {
                      provinceId: w.provinceId,
                      districtId: w.districtId,
                      name: w.name.slice(0, 120),
                      isActive: true,
                      syncedAt,
                    },
                    create: {
                      code: w.code,
                      provinceId: w.provinceId,
                      districtId: w.districtId,
                      name: w.name.slice(0, 120),
                      isActive: true,
                      syncedAt,
                    },
                  }),
                ),
              );
            }
          }

          await tx.shippingWard.updateMany({
            where: { code: { notIn: activeWardCodes }, isActive: true },
            data: { isActive: false, syncedAt },
          });
        }
      },
      { maxWait: 10_000, timeout: 30_000 },
    );

    return {
      mode,
      provinces_synced: uniqueProvinces.length,
      districts_synced: uniqueDistricts.length,
      wards_synced: uniqueWards.length,
      synced_at: syncedAt.toISOString(),
    };
  }
}
