import {
  Controller,
  Get,
  HttpStatus,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { IsIn, IsOptional } from 'class-validator';
import type { Response } from 'express';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser, RequirePermissions } from '../auth/decorators';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import {
  PERMISSIONS,
  ROLE_CODES,
  type PermissionKey,
} from '../auth/rbac.constants';
import { BusinessException, okResponse } from '../common/api-response';
import { DashboardService } from './dashboard.service';
import { DASHBOARD_RANGES, type DashboardRange } from './dashboard.types';

const DASHBOARD_READ_PERMISSIONS: readonly PermissionKey[] = [
  PERMISSIONS.DASHBOARD_SALES_READ,
  PERMISSIONS.DASHBOARD_ORDERS_READ,
  PERMISSIONS.DASHBOARD_INVENTORY_READ,
];

export class DashboardSummaryQueryDto {
  @IsOptional()
  @IsIn(DASHBOARD_RANGES)
  range?: DashboardRange;
}

export class RevenueReportQueryDto {
  @IsOptional()
  @IsIn(DASHBOARD_RANGES)
  range?: DashboardRange;

  @IsOptional()
  @IsIn(['csv', 'json'])
  export?: 'csv' | 'json';
}

@Controller('admin')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class AdminDashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  private assertCanReadDashboard(user: AuthenticatedUser): void {
    if (user.roles.includes(ROLE_CODES.SUPER_ADMIN)) return;
    const allowed = DASHBOARD_READ_PERMISSIONS.some((perm) =>
      user.permissions.includes(perm),
    );
    if (!allowed) {
      throw new BusinessException(
        'AUTH_FORBIDDEN',
        'Bạn không có quyền xem bảng điều khiển quản trị.',
        HttpStatus.FORBIDDEN,
      );
    }
  }

  @Get('dashboard/summary')
  async summary(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: DashboardSummaryQueryDto,
  ) {
    this.assertCanReadDashboard(user);
    const data = await this.dashboard.getSummary(
      { roles: user.roles, permissions: user.permissions },
      query.range ?? '30d',
    );
    return okResponse(data);
  }

  @Get('dashboard/overview')
  async overview(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: DashboardSummaryQueryDto,
  ) {
    this.assertCanReadDashboard(user);
    const data = await this.dashboard.getSummary(
      { roles: user.roles, permissions: user.permissions },
      query.range ?? '30d',
    );
    return okResponse(data);
  }

  @Get('reports/revenue')
  @RequirePermissions(PERMISSIONS.DASHBOARD_SALES_READ)
  async revenueReport(
    @Query() query: RevenueReportQueryDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const range = query.range ?? '30d';
    const report = await this.dashboard.getRevenueReport(range);
    if (query.export === 'csv') {
      const csv = this.dashboard.formatRevenueCsv(report);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="fawn-revenue-${range}.csv"`,
      );
      return csv;
    }
    return okResponse(report);
  }
}
