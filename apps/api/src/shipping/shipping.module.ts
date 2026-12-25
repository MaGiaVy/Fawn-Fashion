import { Module } from '@nestjs/common';
import {
  GHN_LOCATION_CLIENT,
  GhnSandboxLocationClient,
  ShippingLocationsService,
} from './ghn-locations.service';
import {
  AdminShippingLocationsController,
  ShippingLocationsController,
} from './shipping-locations.controller';

@Module({
  controllers: [ShippingLocationsController, AdminShippingLocationsController],
  providers: [
    GhnSandboxLocationClient,
    {
      provide: GHN_LOCATION_CLIENT,
      useExisting: GhnSandboxLocationClient,
    },
    ShippingLocationsService,
  ],
  exports: [ShippingLocationsService],
})
export class ShippingModule {}
