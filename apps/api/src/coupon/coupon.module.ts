import { forwardRef, Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module';
import { PrismaModule } from '../prisma/prisma.module';
import { AdminCouponController, CouponController } from './coupon.controller';
import { CouponService } from './coupon.service';

@Module({
  imports: [PrismaModule, forwardRef(() => CatalogModule)],
  controllers: [CouponController, AdminCouponController],
  providers: [CouponService],
  exports: [CouponService],
})
export class CouponModule {}
