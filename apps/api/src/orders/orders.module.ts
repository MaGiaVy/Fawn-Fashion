import { forwardRef, Module } from '@nestjs/common';
import { CartModule } from '../cart/cart.module';
import { CatalogModule } from '../catalog/catalog.module';
import { CouponModule } from '../coupon/coupon.module';
import { InventoryModule } from '../inventory/inventory.module';
import { JobQueueModule } from '../job-queue/job-queue.module';
import { PaymentsModule } from '../payments/payments.module';
import { ShippingModule } from '../shipping/shipping.module';
import { StorageModule } from '../storage/storage.module';
import { UsersModule } from '../users/users.module';
import { AdminOrdersController } from './admin-orders.controller';
import { AdminReturnsController } from './admin-returns.controller';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { ReturnsController } from './returns.controller';
import { ReturnsService } from './returns.service';

@Module({
  imports: [
    forwardRef(() => CatalogModule),
    forwardRef(() => PaymentsModule),
    forwardRef(() => ShippingModule),
    InventoryModule,
    forwardRef(() => CouponModule),
    forwardRef(() => CartModule),
    UsersModule,
    JobQueueModule,
    StorageModule,
  ],
  controllers: [
    OrdersController,
    AdminOrdersController,
    ReturnsController,
    AdminReturnsController,
  ],
  providers: [OrdersService, ReturnsService],
  exports: [OrdersService, ReturnsService],
})
export class OrdersModule {}
