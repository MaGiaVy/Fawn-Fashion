import {
  Body,
  Controller,
  Get,
  Param,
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
import { RequirePermissions } from '../auth/decorators';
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
  constructor(private readonly attributes: AttributesService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.CATALOG_READ)
  async list() {
    return okResponse(await this.attributes.listAdminAttributes());
  }

  @Post()
  @RequirePermissions(PERMISSIONS.CATALOG_MANAGE)
  async create(@Body() dto: CreateAttributeDto) {
    return okResponse(await this.attributes.createAttribute(dto));
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.CATALOG_MANAGE)
  async update(@Param('id') id: string, @Body() dto: UpdateAttributeDto) {
    return okResponse(await this.attributes.updateAttribute(id, dto));
  }

  @Post(':id/values')
  @RequirePermissions(PERMISSIONS.CATALOG_MANAGE)
  async createValue(@Param('id') id: string, @Body() dto: CreateAttributeValueDto) {
    return okResponse(await this.attributes.createAttributeValue(id, dto));
  }

  @Patch(':id/values/:valueId')
  @RequirePermissions(PERMISSIONS.CATALOG_MANAGE)
  async updateValue(
    @Param('id') id: string,
    @Param('valueId') valueId: string,
    @Body() dto: UpdateAttributeValueDto,
  ) {
    return okResponse(await this.attributes.updateAttributeValue(id, valueId, dto));
  }
}

@Controller('admin/brands')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class AdminBrandsController {
  constructor(private readonly attributes: AttributesService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.CATALOG_READ)
  async list() {
    return okResponse(await this.attributes.listAdminBrands());
  }

  @Post()
  @RequirePermissions(PERMISSIONS.CATALOG_MANAGE)
  async create(@Body() dto: CreateBrandDto) {
    return okResponse(await this.attributes.createBrand(dto));
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.CATALOG_MANAGE)
  async update(@Param('id') id: string, @Body() dto: UpdateBrandDto) {
    return okResponse(await this.attributes.updateBrand(id, dto));
  }
}

@Controller('admin/size-guides')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class AdminSizeGuidesController {
  constructor(private readonly attributes: AttributesService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.CATALOG_READ)
  async list() {
    return okResponse(await this.attributes.listSizeGuides());
  }

  @Post()
  @RequirePermissions(PERMISSIONS.CATALOG_MANAGE)
  async create(@Body() dto: CreateSizeGuideDto) {
    return okResponse(await this.attributes.createSizeGuide(dto));
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.CATALOG_MANAGE)
  async update(@Param('id') id: string, @Body() dto: UpdateSizeGuideDto) {
    return okResponse(await this.attributes.updateSizeGuide(id, dto));
  }
}
