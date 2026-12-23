import { HttpStatus, Injectable } from '@nestjs/common';
import type { Attribute, AttributeValue, Brand, Prisma, SizeGuide } from '@prisma/client';
import { BusinessException } from '../common/api-response';
import { uuidv7 } from '../common/uuidv7';
import { toSlug } from '../common/vietnamese';
import { PrismaService } from '../prisma/prisma.service';

const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

@Injectable()
export class AttributesService {
  constructor(private readonly prisma: PrismaService) {}

  private serializeAttributeValue(v: AttributeValue) {
    return {
      id: v.id,
      attribute_id: v.attributeId,
      value: v.value,
      slug: v.slug,
      code: v.code,
      hex_color: v.hexColor,
      sort_order: v.sortOrder,
      is_active: v.isActive,
      created_at: v.createdAt.toISOString(),
    };
  }

  private serializeAttribute(a: Attribute & { values?: AttributeValue[] }) {
    return {
      id: a.id,
      code: a.code,
      name: a.name,
      display_type: a.displayType,
      is_filterable: a.isFilterable,
      sort_order: a.sortOrder,
      created_at: a.createdAt.toISOString(),
      ...(a.values ? { values: a.values.map((v) => this.serializeAttributeValue(v)) } : {}),
    };
  }

  private serializeBrand(b: Brand) {
    return {
      id: b.id,
      name: b.name,
      slug: b.slug,
      logo_url: b.logoUrl,
      is_active: b.isActive,
      created_at: b.createdAt.toISOString(),
      updated_at: b.updatedAt.toISOString(),
    };
  }

  private serializeSizeGuide(sg: SizeGuide) {
    return {
      id: sg.id,
      name: sg.name,
      chart_data: sg.chartData,
      image_url: sg.imageUrl,
      notes: sg.notes,
      created_at: sg.createdAt.toISOString(),
      updated_at: sg.updatedAt.toISOString(),
    };
  }

  async listPublicAttributes() {
    const attrs = await this.prisma.attribute.findMany({
      where: { isFilterable: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: {
        values: {
          where: { isActive: true },
          orderBy: [{ sortOrder: 'asc' }, { value: 'asc' }],
        },
      },
    });
    return attrs.map((a) => this.serializeAttribute(a));
  }

  async listAdminAttributes() {
    const attrs = await this.prisma.attribute.findMany({
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: {
        values: { orderBy: [{ sortOrder: 'asc' }, { value: 'asc' }] },
      },
    });
    return attrs.map((a) => this.serializeAttribute(a));
  }

  async createAttribute(input: {
    code: string;
    name: string;
    display_type?: 'COLOR_SWATCH' | 'TEXT_PILL';
    is_filterable?: boolean;
    sort_order?: number;
  }) {
    const code = toSlug(input.code).replace(/-/g, '_');
    const exists = await this.prisma.attribute.findUnique({ where: { code } });
    if (exists) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Mã thuộc tính đã tồn tại.',
        HttpStatus.CONFLICT,
      );
    }

    const created = await this.prisma.attribute.create({
      data: {
        id: uuidv7(),
        code,
        name: input.name.trim(),
        displayType: input.display_type ?? 'TEXT_PILL',
        isFilterable: input.is_filterable ?? true,
        sortOrder: input.sort_order ?? 0,
      },
    });
    return this.serializeAttribute(created);
  }

  async updateAttribute(
    id: string,
    input: {
      name?: string;
      display_type?: 'COLOR_SWATCH' | 'TEXT_PILL';
      is_filterable?: boolean;
      sort_order?: number;
    },
  ) {
    const existing = await this.prisma.attribute.findUnique({ where: { id } });
    if (!existing) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy thuộc tính.',
        HttpStatus.NOT_FOUND,
      );
    }

    const updated = await this.prisma.attribute.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.display_type !== undefined ? { displayType: input.display_type } : {}),
        ...(input.is_filterable !== undefined ? { isFilterable: input.is_filterable } : {}),
        ...(input.sort_order !== undefined ? { sortOrder: input.sort_order } : {}),
      },
    });
    return this.serializeAttribute(updated);
  }

  async createAttributeValue(
    attributeId: string,
    input: {
      value: string;
      slug?: string;
      code?: string;
      hex_color?: string | null;
      sort_order?: number;
    },
  ) {
    const attr = await this.prisma.attribute.findUnique({ where: { id: attributeId } });
    if (!attr) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy thuộc tính.',
        HttpStatus.NOT_FOUND,
      );
    }

    if (attr.displayType === 'COLOR_SWATCH') {
      if (!input.hex_color || !HEX_COLOR_RE.test(input.hex_color)) {
        throw new BusinessException(
          'VALIDATION_ERROR',
          'Mã màu phải theo định dạng HEX chuẩn (ví dụ: #000000).',
          HttpStatus.BAD_REQUEST,
        );
      }
    }

    const slug = toSlug(input.slug ?? input.value);
    const dup = await this.prisma.attributeValue.findUnique({
      where: { attributeId_slug: { attributeId, slug } },
    });
    if (dup) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Giá trị thuộc tính đã tồn tại.',
        HttpStatus.CONFLICT,
      );
    }

    const code = (input.code ?? slug.replace(/-/g, '').slice(0, 6)).toUpperCase();
    const created = await this.prisma.attributeValue.create({
      data: {
        id: uuidv7(),
        attributeId,
        value: input.value.trim(),
        slug,
        code,
        hexColor: input.hex_color ?? null,
        sortOrder: input.sort_order ?? 0,
      },
    });
    return this.serializeAttributeValue(created);
  }

  async updateAttributeValue(
    attributeId: string,
    valueId: string,
    input: {
      value?: string;
      slug?: string;
      code?: string;
      hex_color?: string | null;
      sort_order?: number;
      is_active?: boolean;
    },
  ) {
    const attr = await this.prisma.attribute.findUnique({ where: { id: attributeId } });
    if (!attr) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy thuộc tính.',
        HttpStatus.NOT_FOUND,
      );
    }
    const existing = await this.prisma.attributeValue.findFirst({
      where: { id: valueId, attributeId },
    });
    if (!existing) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy giá trị thuộc tính.',
        HttpStatus.NOT_FOUND,
      );
    }

    const nextHex = input.hex_color !== undefined ? input.hex_color : existing.hexColor;
    if (attr.displayType === 'COLOR_SWATCH' && (!nextHex || !HEX_COLOR_RE.test(nextHex))) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Mã màu phải theo định dạng HEX chuẩn (ví dụ: #000000).',
        HttpStatus.BAD_REQUEST,
      );
    }

    const nextSlug = input.slug !== undefined ? toSlug(input.slug) : existing.slug;
    if (nextSlug !== existing.slug) {
      const dup = await this.prisma.attributeValue.findFirst({
        where: { attributeId, slug: nextSlug, NOT: { id: valueId } },
      });
      if (dup) {
        throw new BusinessException(
          'VALIDATION_ERROR',
          'Giá trị thuộc tính đã tồn tại.',
          HttpStatus.CONFLICT,
        );
      }
    }

    const updated = await this.prisma.attributeValue.update({
      where: { id: valueId },
      data: {
        ...(input.value !== undefined ? { value: input.value.trim() } : {}),
        slug: nextSlug,
        ...(input.code !== undefined ? { code: input.code.trim().toUpperCase() } : {}),
        hexColor: nextHex,
        ...(input.sort_order !== undefined ? { sortOrder: input.sort_order } : {}),
        ...(input.is_active !== undefined ? { isActive: input.is_active } : {}),
      },
    });
    return this.serializeAttributeValue(updated);
  }

  async listPublicBrands() {
    const rows = await this.prisma.brand.findMany({
      where: { deletedAt: null, isActive: true },
      orderBy: { name: 'asc' },
    });
    return rows.map((b) => this.serializeBrand(b));
  }

  async listAdminBrands() {
    const rows = await this.prisma.brand.findMany({
      where: { deletedAt: null },
      orderBy: { name: 'asc' },
    });
    return rows.map((b) => this.serializeBrand(b));
  }

  async createBrand(input: {
    name: string;
    slug?: string;
    logo_url?: string | null;
    is_active?: boolean;
  }) {
    const slug = toSlug(input.slug ?? input.name);
    const exists = await this.prisma.brand.findFirst({
      where: { OR: [{ slug }, { name: input.name.trim() }], deletedAt: null },
    });
    if (exists) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Thương hiệu đã tồn tại.',
        HttpStatus.CONFLICT,
      );
    }
    const created = await this.prisma.brand.create({
      data: {
        id: uuidv7(),
        name: input.name.trim(),
        slug,
        logoUrl: input.logo_url ?? null,
        isActive: input.is_active ?? true,
      },
    });
    return this.serializeBrand(created);
  }

  async updateBrand(
    id: string,
    input: { name?: string; slug?: string; logo_url?: string | null; is_active?: boolean },
  ) {
    const existing = await this.prisma.brand.findFirst({ where: { id, deletedAt: null } });
    if (!existing) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy thương hiệu.',
        HttpStatus.NOT_FOUND,
      );
    }
    const nextName = input.name !== undefined ? input.name.trim() : existing.name;
    const nextSlug = input.slug !== undefined ? toSlug(input.slug) : existing.slug;
    if (nextName !== existing.name || nextSlug !== existing.slug) {
      const dup = await this.prisma.brand.findFirst({
        where: {
          deletedAt: null,
          NOT: { id },
          OR: [{ slug: nextSlug }, { name: nextName }],
        },
      });
      if (dup) {
        throw new BusinessException(
          'VALIDATION_ERROR',
          'Thương hiệu đã tồn tại.',
          HttpStatus.CONFLICT,
        );
      }
    }
    const updated = await this.prisma.brand.update({
      where: { id },
      data: {
        name: nextName,
        slug: nextSlug,
        ...(input.logo_url !== undefined ? { logoUrl: input.logo_url } : {}),
        ...(input.is_active !== undefined ? { isActive: input.is_active } : {}),
      },
    });
    return this.serializeBrand(updated);
  }

  async listSizeGuides() {
    const rows = await this.prisma.sizeGuide.findMany({ orderBy: { name: 'asc' } });
    return rows.map((sg) => this.serializeSizeGuide(sg));
  }

  async createSizeGuide(input: {
    name: string;
    chart_data?: Prisma.InputJsonValue;
    image_url?: string | null;
    notes?: string | null;
  }) {
    const created = await this.prisma.sizeGuide.create({
      data: {
        id: uuidv7(),
        name: input.name.trim(),
        chartData: input.chart_data,
        imageUrl: input.image_url ?? null,
        notes: input.notes ?? null,
      },
    });
    return this.serializeSizeGuide(created);
  }

  async updateSizeGuide(
    id: string,
    input: {
      name?: string;
      chart_data?: Prisma.InputJsonValue;
      image_url?: string | null;
      notes?: string | null;
    },
  ) {
    const existing = await this.prisma.sizeGuide.findUnique({ where: { id } });
    if (!existing) {
      throw new BusinessException(
        'RESOURCE_NOT_FOUND',
        'Không tìm thấy bảng hướng dẫn chọn size.',
        HttpStatus.NOT_FOUND,
      );
    }
    const updated = await this.prisma.sizeGuide.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.chart_data !== undefined ? { chartData: input.chart_data } : {}),
        ...(input.image_url !== undefined ? { imageUrl: input.image_url } : {}),
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
      },
    });
    return this.serializeSizeGuide(updated);
  }
}
