import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import type { Response } from 'express';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser, RequirePermissions } from '../auth/decorators';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { PERMISSIONS } from '../auth/rbac.constants';
import { okResponse } from '../common/api-response';
import { PaymentsService } from './payments.service';

export class InitPaymentDto {
  @IsString()
  @MaxLength(32)
  order_code!: string;

  @IsIn(['ZALOPAY', 'COD'])
  payment_method!: 'ZALOPAY' | 'COD';

  @IsOptional()
  @IsString()
  @MaxLength(500)
  return_url?: string;
}

export class RetryPaymentDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  return_url?: string;
}

@Controller()
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Post('payments/init')
  @RequirePermissions(PERMISSIONS.CUSTOMER_SELF_WRITE)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async init(
    @CurrentUser() user: AuthenticatedUser,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() dto: InitPaymentDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.payments.initPayment(user.id, idempotencyKey, dto);
    if (result.replayed) {
      res.setHeader('Idempotent-Replayed', 'true');
    }
    res.status(result.statusCode);
    return okResponse(result.data);
  }

  @Get('orders/:orderCode/payment-status')
  @RequirePermissions(PERMISSIONS.CUSTOMER_SELF_READ)
  async getStatus(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderCode') orderCode: string,
    @Query('sync') sync?: string,
  ) {
    const data = await this.payments.getPaymentStatusForCustomer(
      user.id,
      orderCode,
      sync === 'true' || sync === '1',
    );
    return okResponse(data);
  }

  @Post('orders/:orderCode/payments/retry')
  @RequirePermissions(PERMISSIONS.CUSTOMER_SELF_WRITE)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async retry(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderCode') orderCode: string,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() dto: RetryPaymentDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.payments.retryPayment(
      user.id,
      orderCode,
      idempotencyKey,
      dto.return_url,
    );
    if (result.replayed) {
      res.setHeader('Idempotent-Replayed', 'true');
    }
    res.status(result.statusCode);
    return okResponse(result.data);
  }
}
