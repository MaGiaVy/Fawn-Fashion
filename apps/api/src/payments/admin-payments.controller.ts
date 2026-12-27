import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { PaymentStatus } from '@prisma/client';
import {
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import type { Response } from 'express';
import { resolvePrimaryRole } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser, RequirePermissions } from '../auth/decorators';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { PERMISSIONS } from '../auth/rbac.constants';
import { okResponse } from '../common/api-response';
import { PaymentsService } from './payments.service';
import type { ReconciliationStatus } from './payments.types';

export class ReconcileSinglePaymentDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class ConfirmCodPaymentDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class BatchReconcilePaymentsDto {
  @IsArray()
  @ArrayMinSize(1)
  @IsUUID('all', { each: true })
  payment_ids!: string[];

  @IsIn(['UNRECONCILED', 'MATCHED', 'DISCREPANCY'])
  reconciliation_status!: ReconciliationStatus;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  batch_note?: string;
}

export class CreateRefundDto {
  @IsUUID()
  payment_id!: string;

  @IsOptional()
  @IsUUID()
  return_request_id?: string;

  @IsInt()
  @Min(1000)
  refund_amount!: number;

  @IsIn(['ZALOPAY_API', 'MANUAL_BANK_TRANSFER'])
  channel!: 'ZALOPAY_API' | 'MANUAL_BANK_TRANSFER';

  @IsString()
  @MinLength(10)
  @MaxLength(500)
  reason!: string;

  @IsOptional()
  @IsString()
  @MinLength(4)
  @MaxLength(100)
  bank_transfer_ref?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  refund_proof_url?: string;
}

export class SimulateZaloPayWebhookDto {
  @IsString()
  @MaxLength(64)
  app_trans_id!: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  zp_trans_id?: string;

  @IsInt()
  @Min(1000)
  amount!: number;
}

const VALID_PAYMENT_STATUSES = new Set<string>([
  'UNPAID',
  'PENDING',
  'PAID',
  'FAILED',
  'EXPIRED',
  'REFUND_PENDING',
  'PARTIALLY_REFUNDED',
  'REFUNDED',
]);

const VALID_RECONCILE_STATUSES = new Set<string>([
  'UNRECONCILED',
  'MATCHED',
  'DISCREPANCY',
]);

@Controller('admin')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class AdminPaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Get('payments')
  @RequirePermissions(PERMISSIONS.PAYMENTS_READ)
  async list(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('method') method?: string,
    @Query('status') status?: string,
    @Query('reconciliation_status') reconciliationStatus?: string,
  ) {
    const parsedStatus =
      status && VALID_PAYMENT_STATUSES.has(status.toUpperCase())
        ? (status.toUpperCase() as PaymentStatus)
        : undefined;
    const parsedRecon =
      reconciliationStatus &&
      VALID_RECONCILE_STATUSES.has(reconciliationStatus.toUpperCase())
        ? (reconciliationStatus.toUpperCase() as ReconciliationStatus)
        : undefined;

    const result = await this.payments.listAdminPayments({
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
      method,
      status: parsedStatus,
      reconciliation_status: parsedRecon,
    });
    return okResponse(result.items, result.meta);
  }

  @Post('payments/:id/reconcile-zalopay')
  @RequirePermissions(PERMISSIONS.PAYMENTS_RECONCILE)
  @HttpCode(HttpStatus.OK)
  async reconcileZaloPay(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') paymentId: string,
    @Body() dto: ReconcileSinglePaymentDto,
  ) {
    const data = await this.payments.reconcilePaymentWithZaloPay(
      paymentId,
      user.id,
      dto.note,
      resolvePrimaryRole(user.roles),
    );
    return okResponse(data);
  }

  @Post('payments/:id/reconcile')
  @RequirePermissions(PERMISSIONS.PAYMENTS_RECONCILE)
  @HttpCode(HttpStatus.OK)
  async reconcileAlias(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') paymentId: string,
    @Body() dto: ReconcileSinglePaymentDto,
  ) {
    const data = await this.payments.reconcilePaymentWithZaloPay(
      paymentId,
      user.id,
      dto.note,
      resolvePrimaryRole(user.roles),
    );
    return okResponse(data);
  }

  @Post('payments/:id/confirm-cod')
  @RequirePermissions(PERMISSIONS.PAYMENTS_RECONCILE)
  @HttpCode(HttpStatus.OK)
  async confirmCod(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') paymentId: string,
    @Body() dto: ConfirmCodPaymentDto,
  ) {
    const data = await this.payments.confirmCodPayment(
      paymentId,
      user.id,
      dto.note,
      resolvePrimaryRole(user.roles),
    );
    return okResponse(data);
  }

  @Patch('payments/reconcile')
  @RequirePermissions(PERMISSIONS.PAYMENTS_RECONCILE)
  async batchReconcile(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: BatchReconcilePaymentsDto,
  ) {
    const data = await this.payments.batchUpdateReconciliation(
      dto,
      user.id,
      resolvePrimaryRole(user.roles),
    );
    return okResponse(data);
  }

  @Post('refunds')
  @RequirePermissions(PERMISSIONS.PAYMENTS_REFUND)
  async createRefund(
    @CurrentUser() user: AuthenticatedUser,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() dto: CreateRefundDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.payments.createRefund(
      user.id,
      idempotencyKey,
      dto,
      resolvePrimaryRole(user.roles),
    );
    if (result.replayed) {
      res.setHeader('Idempotent-Replayed', 'true');
    }
    res.status(result.statusCode);
    return okResponse(result.data);
  }

  @Post('webhooks/zalopay/simulate')
  @RequirePermissions(PERMISSIONS.SYSTEM_WEBHOOKS_SIMULATE)
  @HttpCode(HttpStatus.OK)
  async simulateZaloPayWebhook(
    @CurrentUser() user: AuthenticatedUser,
    @Headers('x-webhook-sim-secret') simSecret: string | undefined,
    @Body() dto: SimulateZaloPayWebhookDto,
  ) {
    const data = await this.payments.simulateZaloPayWebhook(
      user.id,
      simSecret,
      dto,
      resolvePrimaryRole(user.roles),
    );
    return okResponse(data);
  }
}
