import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { okResponse } from '../common/api-response';
import { CategoriesService } from './categories.service';

export class CreateCategoryDto {
  @IsString()
  @Length(2, 100)
  name!: string;

  @IsOptional()
  @IsString()
  @Length(2, 150)
  slug?: string;

  @IsOptional()
  @IsUUID()
  parent_id?: string | null;

  @IsOptional()
  @IsString()
  description?: string | null;

  @IsOptional()
  @IsString()
  image_url?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(9999)
  sort_order?: number;

  @IsOptional()
  @IsBoolean()
  is_active?: boolean;
}

export class UpdateCategoryDto {
  @IsOptional()
  @IsString()
  @Length(2, 100)
  name?: string;

  @IsOptional()
  @IsString()
  @Length(2, 150)
  slug?: string;

  @IsOptional()
  @IsUUID()
  parent_id?: string | null;

  @IsOptional()
  @IsString()
  description?: string | null;

  @IsOptional()
  @IsString()
  image_url?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(9999)
  sort_order?: number;

  @IsOptional()
  @IsBoolean()
  is_active?: boolean;
}

class ReorderItemDto {
  @IsUUID()
  id!: string;

  @IsInt()
  @Min(0)
  @Max(9999)
  sort_order!: number;
}

export class ReorderCategoriesDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ReorderItemDto)
  items!: ReorderItemDto[];
}

@Controller('categories')
export class PublicCategoriesController {
  constructor(private readonly categories: CategoriesService) {}

  @Get()
  async list() {
    return okResponse(await this.categories.getPublicTree());
  }

  @Get(':slug')
  async detail(@Param('slug') slug: string) {
    return okResponse(await this.categories.getPublicBySlug(slug));
  }
}

// shortcut: wait for #3 JwtAuthGuard/RBAC on admin category routes
@Controller('admin/categories')
export class AdminCategoriesController {
  constructor(private readonly categories: CategoriesService) {}

  @Get()
  async listAdmin() {
    return okResponse(await this.categories.getAdminTree());
  }

  @Post()
  async create(@Body() dto: CreateCategoryDto) {
    return okResponse(await this.categories.create(dto));
  }

  @Patch('reorder')
  async reorder(@Body() dto: ReorderCategoriesDto) {
    await this.categories.reorder(dto.items);
    return okResponse({ reordered: dto.items.length });
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() dto: UpdateCategoryDto) {
    return okResponse(await this.categories.update(id, dto));
  }

  @Delete(':id')
  async remove(@Param('id') id: string) {
    return okResponse(await this.categories.remove(id));
  }
}
