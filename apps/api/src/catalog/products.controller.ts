import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Optional,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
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
import {
  STORAGE_PROVIDER,
  type StorageProvider,
} from '../storage/storage-provider.interface';
import { ProductsService, type ProductStatus } from './products.service';
import {
  parseCatalogQueryParams,
  SearchService,
  type RawCatalogQueryParams,
} from './search.service';

class VariantInputDto {
  @IsString()
  @Length(3, 64)
  sku!: string;

  @IsOptional()
  @IsArray()
  @IsUUID('all', { each: true })
  attribute_value_ids?: string[];

  @IsOptional()
  @IsInt()
  @Min(1000)
  @Max(100_000_000)
  price_override?: number | null;

  @IsOptional()
  @IsInt()
  @Min(1000)
  @Max(100_000_000)
  compare_at_price_override?: number | null;

  @IsOptional()
  @IsInt()
  @Min(10)
  @Max(30_000)
  weight_grams?: number;

  @IsOptional()
  @IsBoolean()
  is_default?: boolean;

  @IsOptional()
  @IsBoolean()
  is_active?: boolean;
}

class CreateProductDto {
  @IsString()
  @Length(3, 200)
  name!: string;

  @IsString()
  @Length(2, 50)
  style_code!: string;

  @IsOptional()
  @IsString()
  @Length(3, 220)
  slug?: string;

  @IsUUID()
  category_id!: string;

  @IsOptional()
  @IsUUID()
  brand_id?: string | null;

  @IsOptional()
  @IsUUID()
  size_guide_id?: string | null;

  @IsOptional()
  @IsString()
  description?: string | null;

  @IsOptional()
  @IsString()
  material?: string | null;

  @IsOptional()
  @IsString()
  fit_style?: string | null;

  @IsOptional()
  @IsString()
  care_instructions?: string | null;

  @IsOptional()
  @IsString()
  video_url?: string | null;

  @IsInt()
  @Min(1000)
  @Max(100_000_000)
  base_price!: number;

  @IsOptional()
  @IsInt()
  @Min(1000)
  @Max(100_000_000)
  base_compare_at_price?: number | null;

  @IsOptional()
  @IsIn(['DRAFT', 'ACTIVE', 'HIDDEN', 'ARCHIVED'])
  status?: ProductStatus;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => VariantInputDto)
  variants?: VariantInputDto[];
}

class UpdateProductDto {
  @IsOptional()
  @IsString()
  @Length(3, 200)
  name?: string;

  @IsOptional()
  @IsString()
  @Length(3, 220)
  slug?: string;

  @IsOptional()
  @IsUUID()
  category_id?: string;

  @IsOptional()
  @IsUUID()
  brand_id?: string | null;

  @IsOptional()
  @IsUUID()
  size_guide_id?: string | null;

  @IsOptional()
  @IsString()
  description?: string | null;

  @IsOptional()
  @IsString()
  material?: string | null;

  @IsOptional()
  @IsString()
  fit_style?: string | null;

  @IsOptional()
  @IsString()
  care_instructions?: string | null;

  @IsOptional()
  @IsString()
  video_url?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1000)
  @Max(100_000_000)
  base_price?: number;

  @IsOptional()
  @IsInt()
  @Min(1000)
  @Max(100_000_000)
  base_compare_at_price?: number | null;
}

class ChangeProductStatusDto {
  @IsIn(['DRAFT', 'ACTIVE', 'HIDDEN', 'ARCHIVED'])
  status!: ProductStatus;
}

class UpdateVariantDto {
  @IsOptional()
  @IsString()
  @Length(3, 64)
  sku?: string;

  @IsOptional()
  @IsInt()
  @Min(1000)
  @Max(100_000_000)
  price_override?: number | null;

  @IsOptional()
  @IsInt()
  @Min(1000)
  @Max(100_000_000)
  compare_at_price_override?: number | null;

  @IsOptional()
  @IsInt()
  @Min(10)
  @Max(30_000)
  weight_grams?: number;

  @IsOptional()
  @IsBoolean()
  is_default?: boolean;

  @IsOptional()
  @IsBoolean()
  is_active?: boolean;
}

class MediaSignatureDto {
  @IsString()
  mime_type!: string;

  @IsInt()
  @Min(1)
  file_size_bytes!: number;
}

class AttachMediaDto {
  @IsString()
  object_key!: string;

  @IsString()
  image_url!: string;

  @IsOptional()
  @IsUUID()
  color_attribute_value_id?: string | null;

  @IsOptional()
  @IsString()
  alt_text?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  sort_order?: number;

  @IsOptional()
  @IsBoolean()
  is_primary?: boolean;

  @IsOptional()
  @IsInt()
  @Min(1)
  width?: number | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  height?: number | null;

  @IsOptional()
  @IsString()
  mime_type?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  file_size_bytes?: number | null;
}

@Controller('products')
export class PublicProductsController {
  constructor(
    private readonly products: ProductsService,
    private readonly search: SearchService,
  ) {}

  @Get()
  async list(@Query() query: RawCatalogQueryParams) {
    const result = await this.search.searchProducts(parseCatalogQueryParams(query));
    return okResponse({ items: result.items, facets: result.facets }, result.meta);
  }

  @Get(':slug')
  async detail(@Param('slug') slug: string) {
    return okResponse(await this.products.getPublicBySlug(slug));
  }
}

@Controller('admin/products')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class AdminProductsController {
  constructor(
    private readonly products: ProductsService,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
    @Optional() private readonly audit?: AuditService,
  ) {}

  @Get()
  @RequirePermissions(PERMISSIONS.CATALOG_READ)
  async list(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('status') status?: string,
    @Query('category_id') categoryId?: string,
    @Query('sku') sku?: string,
  ) {
    const result = await this.products.listAdmin({
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 20,
      status,
      category_id: categoryId,
      sku,
    });
    return okResponse(result.items, result.meta);
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.CATALOG_READ)
  async detail(@Param('id', ParseUUIDPipe) id: string) {
    return okResponse(await this.products.getAdminById(id));
  }

  @Post()
  @RequirePermissions(PERMISSIONS.CATALOG_MANAGE)
  async create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateProductDto) {
    const created = await this.products.create(dto);
    await this.audit?.recordBestEffort({
      actorId: user.id,
      actorRole: resolvePrimaryRole(user.roles),
      action: 'PRODUCT_CREATED',
      entityType: 'PRODUCT',
      entityId: created.id,
      newValues: {
        name: dto.name,
        style_code: created.style_code,
        base_price: dto.base_price,
        status: created.status,
      },
    });
    return okResponse(created);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.CATALOG_MANAGE)
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateProductDto,
  ) {
    const before = await this.products.getAdminById(id);
    const updated = await this.products.update(id, dto);
    await this.audit?.recordBestEffort({
      actorId: user.id,
      actorRole: resolvePrimaryRole(user.roles),
      action:
        dto.base_price !== undefined && dto.base_price !== before.base_price
          ? 'PRODUCT_PRICE_UPDATED'
          : 'PRODUCT_UPDATED',
      entityType: 'PRODUCT',
      entityId: id,
      oldValues: {
        name: before.name,
        base_price: before.base_price,
        base_compare_at_price: before.base_compare_at_price,
        category_id: before.category_id,
      },
      newValues: {
        name: updated.name,
        base_price: updated.base_price,
        base_compare_at_price: updated.base_compare_at_price,
        category_id: updated.category_id,
      },
    });
    return okResponse(updated);
  }

  @Patch(':id/status')
  @RequirePermissions(PERMISSIONS.CATALOG_MANAGE)
  async changeStatus(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ChangeProductStatusDto,
  ) {
    const before = await this.products.getAdminById(id);
    const updated = await this.products.changeStatus(id, dto.status);
    await this.audit?.recordBestEffort({
      actorId: user.id,
      actorRole: resolvePrimaryRole(user.roles),
      action: 'PRODUCT_STATUS_CHANGED',
      entityType: 'PRODUCT',
      entityId: id,
      oldValues: { status: before.status },
      newValues: { status: updated.status },
    });
    return okResponse(updated);
  }

  @Delete(':id')
  @RequirePermissions(PERMISSIONS.CATALOG_HARD_DELETE)
  async remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const result = await this.products.softDeleteProduct(id);
    await this.audit?.recordBestEffort({
      actorId: user.id,
      actorRole: resolvePrimaryRole(user.roles),
      action: 'PRODUCT_DELETED',
      entityType: 'PRODUCT',
      entityId: id,
      newValues: { deleted: true },
    });
    return okResponse(result);
  }

  @Post(':id/variants')
  @RequirePermissions(PERMISSIONS.CATALOG_MANAGE)
  async addVariant(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: VariantInputDto,
  ) {
    const created = await this.products.addVariant(id, dto);
    await this.audit?.recordBestEffort({
      actorId: user.id,
      actorRole: resolvePrimaryRole(user.roles),
      action: 'VARIANT_CREATED',
      entityType: 'PRODUCT_VARIANT',
      entityId: created.id,
      newValues: { product_id: id, sku: created.sku, price_override: created.price_override },
    });
    return okResponse(created);
  }

  @Patch(':id/variants/:variantId')
  @RequirePermissions(PERMISSIONS.CATALOG_MANAGE)
  async updateVariant(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('variantId', ParseUUIDPipe) variantId: string,
    @Body() dto: UpdateVariantDto,
  ) {
    const beforeProduct = await this.products.getAdminById(id);
    const beforeVariant = beforeProduct.variants.find((v) => v.id === variantId);
    const updated = await this.products.updateVariant(id, variantId, dto);
    await this.audit?.recordBestEffort({
      actorId: user.id,
      actorRole: resolvePrimaryRole(user.roles),
      action: 'VARIANT_UPDATED',
      entityType: 'PRODUCT_VARIANT',
      entityId: variantId,
      oldValues: beforeVariant
        ? {
            sku: beforeVariant.sku,
            price_override: beforeVariant.price_override,
            compare_at_price_override: beforeVariant.compare_at_price_override,
            weight_grams: beforeVariant.weight_grams,
            is_default: beforeVariant.is_default,
            is_active: beforeVariant.is_active,
          }
        : null,
      newValues: {
        sku: updated.sku,
        price_override: updated.price_override,
        compare_at_price_override: updated.compare_at_price_override,
        weight_grams: updated.weight_grams,
        is_default: updated.is_default,
        is_active: updated.is_active,
      },
    });
    return okResponse(updated);
  }

  @Post(':id/media/upload-signature')
  @RequirePermissions(PERMISSIONS.CATALOG_MANAGE)
  async createMediaSignature(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MediaSignatureDto,
  ) {
    const signed = this.storage.createUploadSignature({
      folder: 'products',
      mimeType: dto.mime_type,
      fileSizeBytes: dto.file_size_bytes,
      productId: id,
    });
    return okResponse(signed);
  }

  @Post(':id/media')
  @RequirePermissions(PERMISSIONS.CATALOG_MANAGE)
  async attachMedia(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AttachMediaDto,
  ) {
    const created = await this.products.attachImage(id, dto);
    await this.audit?.recordBestEffort({
      actorId: user.id,
      actorRole: resolvePrimaryRole(user.roles),
      action: 'PRODUCT_MEDIA_ATTACHED',
      entityType: 'PRODUCT',
      entityId: id,
      newValues: { media_id: created.id, object_key: dto.object_key, is_primary: dto.is_primary },
    });
    return okResponse(created);
  }

  @Delete(':id/media/:mediaId')
  @RequirePermissions(PERMISSIONS.CATALOG_MANAGE)
  async deleteMedia(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('mediaId', ParseUUIDPipe) mediaId: string,
  ) {
    const result = await this.products.deleteImage(id, mediaId);
    await this.audit?.recordBestEffort({
      actorId: user.id,
      actorRole: resolvePrimaryRole(user.roles),
      action: 'PRODUCT_MEDIA_DELETED',
      entityType: 'PRODUCT',
      entityId: id,
      oldValues: { media_id: mediaId },
    });
    return okResponse(result);
  }
}
