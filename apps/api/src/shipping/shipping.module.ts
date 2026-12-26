import { forwardRef, Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module';
import { InventoryModule } from '../inventory/inventory.module';
import { JobQueueModule } from '../job-queue/job-queue.module';
import { OrdersModule } from '../orders/orders.module';
import { isProductionEnvironment } from '../payments/payments.types';
import { PaymentsModule } from '../payments/payments.module';
import { UsersModule } from '../users/users.module';
import { GhnSandboxAdapter } from './adapters/ghn-sandbox.adapter';
import { MockGhnAdapter } from './adapters/mock-ghn.adapter';
import { AdminShipmentsController } from './admin-shipments.controller';
import {
  GHN_LOCATION_CLIENT,
  GhnSandboxLocationClient,
  ShippingLocationsService,
} from './ghn-locations.service';
import { SHIPPING_CARRIER_ADAPTER } from './shipping-carrier-adapter.interface';
import {
  AdminShippingLocationsController,
  ShippingLocationsController,
} from './shipping-locations.controller';
import { ShippingWebhooksController } from './shipping-webhooks.controller';
import { ShippingController } from './shipping.controller';
import { ShippingService } from './shipping.service';
import { assertShippingSecurityConfig } from './shipping.types';

@Module({
  imports: [
    forwardRef(() => CatalogModule),
    forwardRef(() => UsersModule),
    forwardRef(() => OrdersModule),
    forwardRef(() => PaymentsModule),
    InventoryModule,
    JobQueueModule,
  ],
  controllers: [
    ShippingLocationsController,
    AdminShippingLocationsController,
    ShippingController,
    ShippingWebhooksController,
    AdminShipmentsController,
  ],
  providers: [
    GhnSandboxLocationClient,
    {
      provide: GHN_LOCATION_CLIENT,
      useExisting: GhnSandboxLocationClient,
    },
    ShippingLocationsService,
    {
      provide: SHIPPING_CARRIER_ADAPTER,
      useFactory: () => {
        assertShippingSecurityConfig();
        const provider = (process.env.SHIPPING_PROVIDER ?? '').trim().toLowerCase();
        const hasRealKeys = Boolean(
          process.env.GHN_TOKEN?.trim() && process.env.GHN_SHOP_ID?.trim(),
        );
        if (provider === 'ghn' || (isProductionEnvironment() && provider !== 'mock')) {
          return new GhnSandboxAdapter();
        }
        if (provider !== 'mock' && hasRealKeys && process.env.NODE_ENV !== 'test') {
          return new GhnSandboxAdapter();
        }
        return new MockGhnAdapter();
      },
    },
    ShippingService,
  ],
  exports: [ShippingLocationsService, ShippingService, SHIPPING_CARRIER_ADAPTER],
})
export class ShippingModule {}
