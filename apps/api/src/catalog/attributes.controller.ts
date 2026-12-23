import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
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

// shortcut: wait for #3 JwtAuthGuard/RBAC on admin attribute routes
@Controller('admin/attributes')
export class AdminAttributesController {
  constructor(private readonly attributes: AttributesService) {}

  @Get()
  async list() {
    return okResponse(await this.attributes.listAdminAttributes());
  }

  @Post()
  async create(@Body() dto: CreateAttributeDto) {
    return okResponse(await this.attributes.createAttribute(dto));
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() dto: UpdateAttributeDto) {
    return okResponse(await this.attributes.updateAttribute(id, dto));
  }

  @Post(':id/values')
  async createValue(@Param('id') id: string, @Body() dto: CreateAttributeValueDto) {
    return okResponse(await this.attributes.createAttributeValue(id, dto));
  }

  @Patch(':id/values/:valueId')
  async updateValue(
    @Param('id') id: string,
    @Param('valueId') valueId: string,
    @Body() dto: UpdateAttributeValueDto,
  ) {
    return okResponse(await this.attributes.updateAttributeValue(id, valueId, dto));
  }
}

// shortcut: wait for #3 JwtAuthGuard/RBAC on admin brand routes
@Controller('admin/brands')
export class AdminBrandsController {
  constructor(private readonly attributes: AttributesService) {}

  @Get()
  async list() {
    return okResponse(await this.attributes.listAdminBrands());
  }

  @Post()
  async create(@Body() dto: CreateBrandDto) {
    return okResponse(await this.attributes.createBrand(dto));
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() dto: UpdateBrandDto) {
    return okResponse(await this.attributes.updateBrand(id, dto));
  }
}

// shortcut: wait for #3 JwtAuthGuard/RBAC on admin size-guide routes
@Controller('admin/size-guides')
export class AdminSizeGuidesController {
  constructor(private readonly attributes: AttributesService) {}

  @Get()
  async list() {
    return okResponse(await this.attributes.listSizeGuides());
  }

  @Post()
  async create(@Body() dto: CreateSizeGuideDto) {
    return okResponse(await this.attributes.createSizeGuide(dto));
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() dto: UpdateSizeGuideDto) {
    return okResponse(await this.attributes.updateSizeGuide(id, dto));
  }
}
