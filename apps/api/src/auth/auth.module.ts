import { Global, Module, forwardRef } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './jwt-auth.guard';
import { PermissionsGuard } from './permissions.guard';
import { OptionalJwtAuthGuard } from './optional-jwt-auth.guard';
import { CartModule } from '../cart/cart.module';

@Global()
@Module({
  imports: [forwardRef(() => CartModule)],
  controllers: [AuthController],
  providers: [AuthService, JwtAuthGuard, PermissionsGuard, OptionalJwtAuthGuard],
  exports: [AuthService, JwtAuthGuard, PermissionsGuard, OptionalJwtAuthGuard],
})
export class AuthModule {}
