import { forwardRef, Module } from '@nestjs/common';
import { CartModule } from '../cart/cart.module';
import { CatalogModule } from '../catalog/catalog.module';
import { CouponModule } from '../coupon/coupon.module';
import { InventoryModule } from '../inventory/inventory.module';
import { JobQueueModule } from '../job-queue/job-queue.module';
import { PaymentsModule } from '../payments/payments.module';
import { ShippingModule } from '../shipping/shipping.module';
import { UsersModule } from '../users/users.module';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';

@Module({
  imports: [
    forwardRef(() => CatalogModule),
    forwardRef(() => PaymentsModule),
    forwardRef(() => ShippingModule),
    InventoryModule,
    CouponModule,
    CartModule,
    UsersModule,
    JobQueueModule,
  ],
  controllers: [OrdersController],
  providers: [OrdersService],
  exports: [OrdersService],
})
export class OrdersModule {}
