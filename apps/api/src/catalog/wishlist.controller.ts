import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { IsUUID } from 'class-validator';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser, RequirePermissions } from '../auth/decorators';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { PERMISSIONS } from '../auth/rbac.constants';
import { okResponse } from '../common/api-response';
import { WishlistService } from './wishlist.service';

class AddWishlistDto {
  @IsUUID()
  product_id!: string;
}

@Controller('wishlists')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class WishlistController {
  constructor(private readonly wishlist: WishlistService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.CUSTOMER_SELF_READ)
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const result = await this.wishlist.list(
      user.id,
      page ? Number(page) : 1,
      limit ? Number(limit) : 24,
    );
    return okResponse(result.items, result.meta);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.CUSTOMER_SELF_WRITE)
  async add(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: AddWishlistDto,
  ) {
    return okResponse(await this.wishlist.add(user.id, dto.product_id));
  }

  @Delete(':productId')
  @RequirePermissions(PERMISSIONS.CUSTOMER_SELF_WRITE)
  async remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('productId') productId: string,
  ) {
    return okResponse(await this.wishlist.remove(user.id, productId));
  }
}
