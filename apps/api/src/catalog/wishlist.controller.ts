import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpStatus,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { IsUUID } from 'class-validator';
import { BusinessException, okResponse } from '../common/api-response';
import { isValidUuid } from '../common/vietnamese';
import { WishlistService } from './wishlist.service';

class AddWishlistDto {
  @IsUUID()
  product_id!: string;
}

// shortcut: replace X-User-Id header with req.user.id from JwtAuthGuard when Auth (#3) lands
function resolveUserId(headerUserId?: string): string {
  if (!headerUserId || !isValidUuid(headerUserId)) {
    throw new BusinessException(
      'AUTH_TOKEN_INVALID',
      'Vui lòng đăng nhập để sử dụng danh sách yêu thích.',
      HttpStatus.UNAUTHORIZED,
    );
  }
  return headerUserId;
}

@Controller('wishlists')
export class WishlistController {
  constructor(private readonly wishlist: WishlistService) {}

  @Get()
  async list(
    @Headers('x-user-id') headerUserId?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const userId = resolveUserId(headerUserId);
    const result = await this.wishlist.list(
      userId,
      page ? Number(page) : 1,
      limit ? Number(limit) : 24,
    );
    return okResponse(result.items, result.meta);
  }

  @Post()
  async add(
    @Headers('x-user-id') headerUserId: string | undefined,
    @Body() dto: AddWishlistDto,
  ) {
    const userId = resolveUserId(headerUserId);
    return okResponse(await this.wishlist.add(userId, dto.product_id));
  }

  @Delete(':productId')
  async remove(
    @Headers('x-user-id') headerUserId: string | undefined,
    @Param('productId') productId: string,
  ) {
    const userId = resolveUserId(headerUserId);
    return okResponse(await this.wishlist.remove(userId, productId));
  }
}
