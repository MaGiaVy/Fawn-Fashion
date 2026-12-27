import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser, RequirePermissions } from '../auth/decorators';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { PERMISSIONS, ROLE_CODES, type RoleCode } from '../auth/rbac.constants';
import { okResponse } from '../common/api-response';
import { AdminUsersService } from './admin-users.service';

const ALL_ROLE_CODES: RoleCode[] = Object.values(ROLE_CODES);

export class ListAdminUsersQueryDto {
  @IsOptional()
  @IsIn(['all', 'staff', 'customer'])
  scope?: 'all' | 'staff' | 'customer';

  @IsOptional()
  @IsIn(ALL_ROLE_CODES)
  role?: RoleCode;

  @IsOptional()
  @IsIn(['PENDING_VERIFICATION', 'ACTIVE', 'LOCKED'])
  status?: 'PENDING_VERIFICATION' | 'ACTIVE' | 'LOCKED';

  @IsOptional()
  @IsString()
  @MaxLength(120)
  q?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class CreateStaffUserDto {
  @IsEmail()
  @MaxLength(255)
  email!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(120)
  full_name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  phone?: string | null;

  @IsIn(ALL_ROLE_CODES)
  role_code!: RoleCode;
}

export class UpdateAdminUserDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  full_name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  phone?: string | null;

  // Strictly ACTIVE or LOCKED — never SUSPENDED (DESIGN.md & security_spec.md §2.6)
  @IsOptional()
  @IsIn(['ACTIVE', 'LOCKED'])
  status?: 'ACTIVE' | 'LOCKED';

  @IsOptional()
  @IsString()
  @MaxLength(500)
  lock_reason?: string | null;

  @IsOptional()
  @IsIn(ALL_ROLE_CODES)
  role_code?: RoleCode;
}

export class LockUserDto {
  @IsString()
  @MinLength(10)
  @MaxLength(500)
  reason!: string;
}

@Controller('admin/users')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class AdminUsersController {
  constructor(private readonly adminUsers: AdminUsersService) {}

  @Get()
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListAdminUsersQueryDto,
  ) {
    const result = await this.adminUsers.listUsers(user, query);
    return okResponse(result.items, result.meta);
  }

  @Get(':id')
  async detail(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return okResponse(await this.adminUsers.getUserById(user, id));
  }

  @Post()
  @RequirePermissions(PERMISSIONS.USERS_STAFF_MANAGE)
  async createStaff(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateStaffUserDto,
  ) {
    return okResponse(await this.adminUsers.createStaffUser(user, dto));
  }

  @Patch(':id')
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAdminUserDto,
  ) {
    return okResponse(await this.adminUsers.updateUser(user, id, dto));
  }

  @Patch(':id/lock')
  async lock(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: LockUserDto,
  ) {
    return okResponse(
      await this.adminUsers.updateUser(user, id, {
        status: 'LOCKED',
        lock_reason: dto.reason,
      }),
    );
  }

  @Patch(':id/unlock')
  async unlock(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return okResponse(
      await this.adminUsers.updateUser(user, id, {
        status: 'ACTIVE',
      }),
    );
  }
}
