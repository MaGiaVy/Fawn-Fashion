import { forwardRef, Module } from '@nestjs/common';
import { ShippingModule } from '../shipping/shipping.module';
import { AddressesController } from './addresses.controller';
import { AddressesService } from './addresses.service';
import { AdminRbacController } from './admin-rbac.controller';
import { AdminUsersController } from './admin-users.controller';
import { AdminUsersService } from './admin-users.service';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

@Module({
  imports: [forwardRef(() => ShippingModule)],
  controllers: [
    UsersController,
    AddressesController,
    AdminUsersController,
    AdminRbacController,
  ],
  providers: [UsersService, AddressesService, AdminUsersService],
  exports: [UsersService, AddressesService, AdminUsersService],
})
export class UsersModule {}
