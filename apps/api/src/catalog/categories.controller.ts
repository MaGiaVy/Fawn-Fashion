import {
  Body,
  Controller,
  Delete,
  Get,
  Optional,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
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
import { AuditService, resolvePrimaryRole } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser, RequirePermissions } from '../auth/decorators';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { PERMISSIONS } from '../auth/rbac.constants';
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

@Controller('admin/categories')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class AdminCategoriesController {
  constructor(
    private readonly categories: CategoriesService,
    @Optional() private readonly audit?: AuditService,
  ) {}

  @Get()
  @RequirePermissions(PERMISSIONS.CATALOG_READ)
  async listAdmin() {
    return okResponse(await this.categories.getAdminTree());
  }

  @Post()
  @RequirePermissions(PERMISSIONS.CATALOG_MANAGE)
  async create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateCategoryDto) {
    const created = await this.categories.create(dto);
    await this.audit?.recordBestEffort({
      actorId: user.id,
      actorRole: resolvePrimaryRole(user.roles),
      action: 'CATEGORY_CREATED',
      entityType: 'CATEGORY',
      entityId: created.id,
      newValues: { name: created.name, slug: created.slug, parent_id: created.parent_id },
    });
    return okResponse(created);
  }

  @Patch('reorder')
  @RequirePermissions(PERMISSIONS.CATALOG_MANAGE)
  async reorder(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ReorderCategoriesDto,
  ) {
    await this.categories.reorder(dto.items);
    await this.audit?.recordBestEffort({
      actorId: user.id,
      actorRole: resolvePrimaryRole(user.roles),
      action: 'CATEGORY_REORDERED',
      entityType: 'CATEGORY',
      entityId: 'BULK',
      newValues: { count: dto.items.length },
    });
    return okResponse({ reordered: dto.items.length });
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.CATALOG_MANAGE)
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCategoryDto,
  ) {
    const before = await this.categories.findById(id);
    const updated = await this.categories.update(id, dto);
    await this.audit?.recordBestEffort({
      actorId: user.id,
      actorRole: resolvePrimaryRole(user.roles),
      action: 'CATEGORY_UPDATED',
      entityType: 'CATEGORY',
      entityId: id,
      oldValues: before
        ? { name: before.name, slug: before.slug, is_active: before.isActive }
        : null,
      newValues: {
        name: updated.name,
        slug: updated.slug,
        is_active: updated.is_active,
        parent_id: updated.parent_id,
        sort_order: updated.sort_order,
      },
    });
    return okResponse(updated);
  }

  @Delete(':id')
  @RequirePermissions(PERMISSIONS.CATALOG_MANAGE)
  async remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const removed = await this.categories.remove(id);
    await this.audit?.recordBestEffort({
      actorId: user.id,
      actorRole: resolvePrimaryRole(user.roles),
      action: 'CATEGORY_DELETED',
      entityType: 'CATEGORY',
      entityId: id,
      newValues: { deleted: true },
    });
    return okResponse(removed);
  }
}
