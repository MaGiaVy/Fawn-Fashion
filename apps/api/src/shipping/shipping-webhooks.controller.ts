import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { IsNumber, IsOptional, IsString, MaxLength } from 'class-validator';
import { okResponse } from '../common/api-response';
import { ShippingService } from './shipping.service';

export class GhnWebhookDto {
  @IsOptional()
  @IsString()
  @MaxLength(64)
  OrderCode?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  order_code?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  ClientOrderCode?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  Status?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  status?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  Time?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  time?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  Description?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  Reason?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  Warehouse?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  Location?: string;

  @IsOptional()
  @IsNumber()
  ShopID?: number;

  @IsOptional()
  @IsNumber()
  CODAmount?: number;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  Type?: string;
}

/**
 * External Server-to-Server GHN Webhook Controller.
 * No JwtAuthGuard — authenticates exclusively via GHN webhook token + ShopID (security_spec.md §5.1).
 */
@Controller('webhooks')
@SkipThrottle()
export class ShippingWebhooksController {
  constructor(private readonly shipping: ShippingService) {}

  @Post('ghn')
  @HttpCode(HttpStatus.OK)
  async handleGhnWebhook(
    @Body() dto: GhnWebhookDto,
    @Headers() headers: Record<string, string | string[] | undefined>,
  ) {
    const result = await this.shipping.handleGhnWebhook(
      headers,
      dto as unknown as Record<string, unknown>,
    );
    return okResponse(result);
  }
}
