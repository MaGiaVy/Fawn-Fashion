import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ArrayMaxSize, IsArray, IsString, MaxLength } from 'class-validator';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser, RequirePermissions } from '../auth/decorators';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { PERMISSIONS } from '../auth/rbac.constants';
import { okResponse } from '../common/api-response';
import { AdminUsersService } from './admin-users.service';

export class UpdateRolePermissionsDto {
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  permission_keys!: string[];
}

@Controller('admin')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class AdminRbacController {
  constructor(private readonly adminUsers: AdminUsersService) {}

  @Get('roles')
  @RequirePermissions(PERMISSIONS.RBAC_READ)
  async listRoles() {
    return okResponse(await this.adminUsers.listRoles());
  }

  @Get('permissions')
  @RequirePermissions(PERMISSIONS.RBAC_READ)
  async listPermissions() {
    return okResponse(await this.adminUsers.listPermissions());
  }

  @Put('roles/:id/permissions')
  @RequirePermissions(PERMISSIONS.RBAC_MANAGE)
  async updateRolePermissions(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateRolePermissionsDto,
  ) {
    return okResponse(
      await this.adminUsers.updateRolePermissions(user, id, dto.permission_keys),
    );
  }
}
