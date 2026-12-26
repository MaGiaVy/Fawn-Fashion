import { Body, Controller, Headers, Post, Res } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { IsInt, IsOptional, IsString, MaxLength } from 'class-validator';
import type { Response } from 'express';
import { PaymentsService } from './payments.service';

export class ZaloPayWebhookDto {
  @IsString()
  @MaxLength(16_384)
  data!: string;

  @IsString()
  @MaxLength(256)
  mac!: string;

  @IsOptional()
  @IsInt()
  type?: number;
}

/**
 * External Server-to-Server Webhook Controller.
 * Intentionally has NO JwtAuthGuard — authenticates exclusively via HMAC-SHA256 MAC (BR-07-04).
 */
@Controller('webhooks')
@SkipThrottle()
export class PaymentWebhooksController {
  constructor(private readonly payments: PaymentsService) {}

  @Post('zalopay')
  async handleZaloPayCallback(
    @Body() dto: ZaloPayWebhookDto,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.payments.handleZaloPayWebhook(dto, headers);
    res.status(result.httpStatus);
    return result.body;
  }
}
