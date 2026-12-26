import { forwardRef, Module } from '@nestjs/common';
import { InventoryModule } from '../inventory/inventory.module';
import { OrdersModule } from '../orders/orders.module';
import { StorageModule } from '../storage/storage.module';
import {
  AdminAttributesController,
  AdminBrandsController,
  AdminSizeGuidesController,
  PublicAttributesController,
  PublicBrandsController,
} from './attributes.controller';
import { AttributesService } from './attributes.service';
import {
  AdminCategoriesController,
  PublicCategoriesController,
} from './categories.controller';
import { CategoriesService } from './categories.service';
import {
  AdminProductsController,
  PublicProductsController,
} from './products.controller';
import { ProductsService } from './products.service';
import { SearchController } from './search.controller';
import { SearchService } from './search.service';
import { WishlistController } from './wishlist.controller';
import { WishlistService } from './wishlist.service';

@Module({
  imports: [StorageModule, InventoryModule, forwardRef(() => OrdersModule)],
  controllers: [
    PublicCategoriesController,
    AdminCategoriesController,
    PublicAttributesController,
    PublicBrandsController,
    AdminAttributesController,
    AdminBrandsController,
    AdminSizeGuidesController,
    PublicProductsController,
    AdminProductsController,
    SearchController,
    WishlistController,
  ],
  providers: [
    CategoriesService,
    AttributesService,
    ProductsService,
    SearchService,
    WishlistService,
  ],
  exports: [
    CategoriesService,
    AttributesService,
    ProductsService,
    SearchService,
    WishlistService,
  ],
})
export class CatalogModule {}
