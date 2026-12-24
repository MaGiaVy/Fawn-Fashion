import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Optional,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  NotEquals,
  ValidateNested,
} from 'class-validator';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser, RequirePermissions } from '../auth/decorators';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { PERMISSIONS } from '../auth/rbac.constants';
import { okResponse } from '../common/api-response';
import { JOB_QUEUE, type JobQueue } from '../job-queue/job-queue.interface';
import { InventoryService } from './inventory.service';
import {
  ADJUSTMENT_REASON_CODES,
  type AdjustmentReasonCode,
  type InventoryTxType,
  type StockStatus,
} from './inventory.types';

export class StockInItemDto {
  @IsUUID()
  sku_id!: string;

  @IsInt()
  @Min(1)
  @Max(100_000)
  qty!: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  expected_version?: number;
}

export class StockInDto {
  @IsOptional()
  @IsUUID()
  warehouse_id?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  reference_code?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => StockInItemDto)
  items!: StockInItemDto[];
}

export class AdjustStockDto {
  @IsOptional()
  @IsUUID()
  warehouse_id?: string;

  @IsUUID()
  sku_id!: string;

  @IsInt()
  @NotEquals(0)
  @Min(-100_000)
  @Max(100_000)
  delta_qty!: number;

  @IsIn(ADJUSTMENT_REASON_CODES)
  reason_code!: AdjustmentReasonCode;

  @IsString()
  @MinLength(5)
  @MaxLength(500)
  note!: string;

  @IsInt()
  @Min(0)
  expected_version!: number;
}

export class UpdateThresholdDto {
  @IsInt()
  @Min(0)
  @Max(10_000)
  low_stock_threshold!: number;

  @IsInt()
  @Min(0)
  expected_version!: number;
}

export class RunDueJobsDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(500)
  batch_limit?: number;
}

// shortcut: stocktakes, transactions?export=csv, warehouse write CRUD deferred to #14 Admin Operations
@Controller('admin/inventory')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class AdminInventoryController {
  constructor(private readonly inventory: InventoryService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.INVENTORY_READ)
  async list(
    @Query('warehouse_id') warehouse_id?: string,
    @Query('sku') sku?: string,
    @Query('stock_status') stock_status?: StockStatus,
    @Query('category_id') category_id?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const res = await this.inventory.listInventory({
      warehouse_id,
      sku,
      stock_status,
      category_id,
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 20,
    });
    return okResponse(res.items, res.meta);
  }

  @Get('low-stock')
  @RequirePermissions(PERMISSIONS.INVENTORY_READ)
  async lowStock(
    @Query('warehouse_id') warehouse_id?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const res = await this.inventory.listLowStock(
      page ? Number(page) : 1,
      limit ? Number(limit) : 20,
      warehouse_id,
    );
    return okResponse(res.items, res.meta);
  }

  @Post('stock-in')
  @RequirePermissions(PERMISSIONS.INVENTORY_MANAGE)
  async stockIn(@Body() body: StockInDto, @CurrentUser() user: AuthenticatedUser) {
    return okResponse(await this.inventory.stockIn(body, user.id));
  }

  @Post('adjustments')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.INVENTORY_MANAGE)
  async adjust(@Body() body: AdjustStockDto, @CurrentUser() user: AuthenticatedUser) {
    return okResponse(await this.inventory.adjustStock(body, user.id));
  }

  @Patch(':inventoryItemId/threshold')
  @RequirePermissions(PERMISSIONS.INVENTORY_MANAGE)
  async updateThreshold(
    @Param('inventoryItemId') inventoryItemId: string,
    @Body() body: UpdateThresholdDto,
  ) {
    return okResponse(
      await this.inventory.updateThreshold(
        inventoryItemId,
        body.low_stock_threshold,
        body.expected_version,
      ),
    );
  }

  @Get('transactions')
  @RequirePermissions(PERMISSIONS.INVENTORY_READ)
  async transactions(
    @Query('warehouse_id') warehouse_id?: string,
    @Query('sku_id') sku_id?: string,
    @Query('type') type?: InventoryTxType,
    @Query('reference_id') reference_id?: string,
    @Query('actor_id') actor_id?: string,
    @Query('from_date') from_date?: string,
    @Query('to_date') to_date?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const res = await this.inventory.listTransactions({
      warehouse_id,
      sku_id,
      type,
      reference_id,
      actor_id,
      from_date,
      to_date,
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 20,
    });
    return okResponse(res.items, res.meta);
  }
}

@Controller('admin/warehouses')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class AdminWarehousesController {
  constructor(private readonly inventory: InventoryService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.INVENTORY_READ)
  async list() {
    return okResponse(await this.inventory.listWarehouses());
  }
}

@Controller('admin/jobs')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class AdminJobsController {
  constructor(
    private readonly inventory: InventoryService,
    @Optional() @Inject(JOB_QUEUE) private readonly jobQueue?: JobQueue,
  ) {}

  /**
   * Manual trigger for due background jobs & expired 15-min stock reservations.
   * Safe & idempotent on Render Free when cron/worker sleeps (Issue #6 AC).
   */
  @Post('run-due')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.SYSTEM_JOBS_MANAGE)
  async runDue(@Body() body: RunDueJobsDto) {
    const sweep = await this.inventory.sweepExpiredReservations(body?.batch_limit ?? 100);
    const queuedJobsProcessed = this.jobQueue ? await this.jobQueue.runOnce() : 0;
    return okResponse({
      ...sweep,
      queued_jobs_processed: queuedJobsProcessed,
    });
  }
}
