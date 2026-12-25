import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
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
import { CurrentUser } from '../auth/decorators';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { okResponse } from '../common/api-response';
import { UsersService } from './users.service';

export class UpdateMeDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  full_name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  phone?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  date_of_birth?: string | null;

  @IsOptional()
  @IsIn(['MALE', 'FEMALE', 'OTHER'])
  gender?: 'MALE' | 'FEMALE' | 'OTHER' | null;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  avatar_key?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  avatar_url?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  avatar_mime_type?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5 * 1024 * 1024)
  avatar_file_size_bytes?: number;
}

export class AvatarUploadSignatureDto {
  @IsIn(['image/jpeg', 'image/png', 'image/webp'])
  content_type!: string;

  @IsInt()
  @Min(1)
  @Max(5 * 1024 * 1024)
  file_size_bytes!: number;
}

@Controller('users')
@UseGuards(JwtAuthGuard)
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get('me')
  async me(@CurrentUser() user: AuthenticatedUser) {
    const profile = await this.users.getProfile(user);
    return okResponse(profile);
  }

  @Patch('me')
  async updateMe(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateMeDto,
  ) {
    const profile = await this.users.updateProfile(user, dto);
    return okResponse(profile);
  }

  @Post('me/avatar/upload-signature')
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  createAvatarUploadSignature(@Body() dto: AvatarUploadSignatureDto) {
    const signed = this.users.createAvatarUploadSignature(dto);
    return okResponse(signed);
  }

  @Get('me/sessions')
  async listSessions(@CurrentUser() user: AuthenticatedUser) {
    const sessions = await this.users.listSessions(user);
    return okResponse(sessions);
  }

  @Delete('me/sessions/:sessionId')
  @HttpCode(HttpStatus.OK)
  async revokeSession(
    @CurrentUser() user: AuthenticatedUser,
    @Param('sessionId', ParseUUIDPipe) sessionId: string,
  ) {
    const result = await this.users.revokeSession(user, sessionId);
    return okResponse(result);
  }
}
