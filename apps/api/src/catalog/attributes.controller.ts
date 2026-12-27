import {
  Body,
  Controller,
  Get,
  Optional,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Length,
} from 'class-validator';
import { AuditService, resolvePrimaryRole } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser, RequirePermissions } from '../auth/decorators';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { PERMISSIONS } from '../auth/rbac.constants';
import { okResponse } from '../common/api-response';
import { AttributesService } from './attributes.service';

class CreateAttributeDto {
  @IsString()
  @Length(2, 50)
  code!: string;

  @IsString()
  @Length(2, 100)
  name!: string;

  @IsOptional()
  @IsIn(['COLOR_SWATCH', 'TEXT_PILL'])
  display_type?: 'COLOR_SWATCH' | 'TEXT_PILL';

  @IsOptional()
  @IsBoolean()
  is_filterable?: boolean;

  @IsOptional()
  @IsInt()
  sort_order?: number;
}

class UpdateAttributeDto {
  @IsOptional()
  @IsString()
  @Length(2, 100)
  name?: string;

  @IsOptional()
  @IsIn(['COLOR_SWATCH', 'TEXT_PILL'])
  display_type?: 'COLOR_SWATCH' | 'TEXT_PILL';

  @IsOptional()
  @IsBoolean()
  is_filterable?: boolean;

  @IsOptional()
  @IsInt()
  sort_order?: number;
}

class CreateAttributeValueDto {
  @IsString()
  @Length(1, 100)
  value!: string;

  @IsOptional()
  @IsString()
  slug?: string;

  @IsOptional()
  @IsString()
  code?: string;

  @IsOptional()
  @IsString()
  hex_color?: string | null;

  @IsOptional()
  @IsInt()
  sort_order?: number;
}

class UpdateAttributeValueDto {
  @IsOptional()
  @IsString()
  @Length(1, 100)
  value?: string;

  @IsOptional()
  @IsString()
  slug?: string;

  @IsOptional()
  @IsString()
  code?: string;

  @IsOptional()
  @IsString()
  hex_color?: string | null;

  @IsOptional()
  @IsInt()
  sort_order?: number;

  @IsOptional()
  @IsBoolean()
  is_active?: boolean;
}

class CreateBrandDto {
  @IsString()
  @Length(2, 120)
  name!: string;

  @IsOptional()
  @IsString()
  slug?: string;

  @IsOptional()
  @IsString()
  logo_url?: string | null;

  @IsOptional()
  @IsBoolean()
  is_active?: boolean;
}

class UpdateBrandDto {
  @IsOptional()
  @IsString()
  @Length(2, 120)
  name?: string;

  @IsOptional()
  @IsString()
  slug?: string;

  @IsOptional()
  @IsString()
  logo_url?: string | null;

  @IsOptional()
  @IsBoolean()
  is_active?: boolean;
}

class CreateSizeGuideDto {
  @IsString()
  @Length(2, 150)
  name!: string;

  @IsOptional()
  @IsObject()
  chart_data?: Prisma.InputJsonValue;

  @IsOptional()
  @IsString()
  image_url?: string | null;

  @IsOptional()
  @IsString()
  notes?: string | null;
}

class UpdateSizeGuideDto {
  @IsOptional()
  @IsString()
  @Length(2, 150)
  name?: string;

  @IsOptional()
  @IsObject()
  chart_data?: Prisma.InputJsonValue;

  @IsOptional()
  @IsString()
  image_url?: string | null;

  @IsOptional()
  @IsString()
  notes?: string | null;
}

@Controller('attributes')
export class PublicAttributesController {
  constructor(private readonly attributes: AttributesService) {}

  @Get()
  async list() {
    return okResponse(await this.attributes.listPublicAttributes());
  }
}

@Controller('brands')
export class PublicBrandsController {
  constructor(private readonly attributes: AttributesService) {}

  @Get()
  async list() {
    return okResponse(await this.attributes.listPublicBrands());
  }
}

@Controller('admin/attributes')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class AdminAttributesController {
  constructor(
    private readonly attributes: AttributesService,
    @Optional() private readonly audit?: AuditService,
  ) {}

  @Get()
  @RequirePermissions(PERMISSIONS.CATALOG_READ)
  async list() {
    return okResponse(await this.attributes.listAdminAttributes());
  }

  @Post()
  @RequirePermissions(PERMISSIONS.CATALOG_MANAGE)
  async create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateAttributeDto) {
    const created = await this.attributes.createAttribute(dto);
    await this.audit?.recordBestEffort({
      actorId: user.id,
      actorRole: resolvePrimaryRole(user.roles),
      action: 'ATTRIBUTE_CREATED',
      entityType: 'ATTRIBUTE',
      entityId: created.id,
      newValues: { code: created.code, name: created.name },
    });
    return okResponse(created);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.CATALOG_MANAGE)
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAttributeDto,
  ) {
    const updated = await this.attributes.updateAttribute(id, dto);
    await this.audit?.recordBestEffort({
      actorId: user.id,
      actorRole: resolvePrimaryRole(user.roles),
      action: 'ATTRIBUTE_UPDATED',
      entityType: 'ATTRIBUTE',
      entityId: id,
      newValues: dto as unknown as Record<string, unknown>,
    });
    return okResponse(updated);
  }

  @Post(':id/values')
  @RequirePermissions(PERMISSIONS.CATALOG_MANAGE)
  async createValue(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateAttributeValueDto,
  ) {
    const created = await this.attributes.createAttributeValue(id, dto);
    await this.audit?.recordBestEffort({
      actorId: user.id,
      actorRole: resolvePrimaryRole(user.roles),
      action: 'ATTRIBUTE_VALUE_CREATED',
      entityType: 'ATTRIBUTE_VALUE',
      entityId: created.id,
      newValues: { attribute_id: id, value: created.value, hex_color: created.hex_color },
    });
    return okResponse(created);
  }

  @Patch(':id/values/:valueId')
  @RequirePermissions(PERMISSIONS.CATALOG_MANAGE)
  async updateValue(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('valueId', ParseUUIDPipe) valueId: string,
    @Body() dto: UpdateAttributeValueDto,
  ) {
    const updated = await this.attributes.updateAttributeValue(id, valueId, dto);
    await this.audit?.recordBestEffort({
      actorId: user.id,
      actorRole: resolvePrimaryRole(user.roles),
      action: 'ATTRIBUTE_VALUE_UPDATED',
      entityType: 'ATTRIBUTE_VALUE',
      entityId: valueId,
      newValues: dto as unknown as Record<string, unknown>,
    });
    return okResponse(updated);
  }
}

@Controller('admin/brands')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class AdminBrandsController {
  constructor(
    private readonly attributes: AttributesService,
    @Optional() private readonly audit?: AuditService,
  ) {}

  @Get()
  @RequirePermissions(PERMISSIONS.CATALOG_READ)
  async list() {
    return okResponse(await this.attributes.listAdminBrands());
  }

  @Post()
  @RequirePermissions(PERMISSIONS.CATALOG_MANAGE)
  async create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateBrandDto) {
    const created = await this.attributes.createBrand(dto);
    await this.audit?.recordBestEffort({
      actorId: user.id,
      actorRole: resolvePrimaryRole(user.roles),
      action: 'BRAND_CREATED',
      entityType: 'BRAND',
      entityId: created.id,
      newValues: { name: created.name, slug: created.slug },
    });
    return okResponse(created);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.CATALOG_MANAGE)
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateBrandDto,
  ) {
    const updated = await this.attributes.updateBrand(id, dto);
    await this.audit?.recordBestEffort({
      actorId: user.id,
      actorRole: resolvePrimaryRole(user.roles),
      action: 'BRAND_UPDATED',
      entityType: 'BRAND',
      entityId: id,
      newValues: dto as unknown as Record<string, unknown>,
    });
    return okResponse(updated);
  }
}

@Controller('admin/size-guides')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class AdminSizeGuidesController {
  constructor(
    private readonly attributes: AttributesService,
    @Optional() private readonly audit?: AuditService,
  ) {}

  @Get()
  @RequirePermissions(PERMISSIONS.CATALOG_READ)
  async list() {
    return okResponse(await this.attributes.listSizeGuides());
  }

  @Post()
  @RequirePermissions(PERMISSIONS.CATALOG_MANAGE)
  async create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateSizeGuideDto) {
    const created = await this.attributes.createSizeGuide(dto);
    await this.audit?.recordBestEffort({
      actorId: user.id,
      actorRole: resolvePrimaryRole(user.roles),
      action: 'SIZE_GUIDE_CREATED',
      entityType: 'SIZE_GUIDE',
      entityId: created.id,
      newValues: { name: created.name },
    });
    return okResponse(created);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.CATALOG_MANAGE)
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSizeGuideDto,
  ) {
    const updated = await this.attributes.updateSizeGuide(id, dto);
    await this.audit?.recordBestEffort({
      actorId: user.id,
      actorRole: resolvePrimaryRole(user.roles),
      action: 'SIZE_GUIDE_UPDATED',
      entityType: 'SIZE_GUIDE',
      entityId: id,
      newValues: dto as unknown as Record<string, unknown>,
    });
    return okResponse(updated);
  }
}
