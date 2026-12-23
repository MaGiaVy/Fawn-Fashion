import { Controller, Get, ServiceUnavailableException, VERSION_NEUTRAL } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

export interface HealthResponse {
  status: 'ok' | 'error';
  db: 'up' | 'down';
  timestamp: string;
  version: string;
}

@Controller({ path: 'health', version: VERSION_NEUTRAL })
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async check(): Promise<HealthResponse> {
    const timestamp = new Date().toISOString();
    const version = process.env.APP_VERSION ?? '0.1.0';

    try {
      // Lightweight real table query (creates genuine DB activity for Supabase & verifies connectivity)
      await this.prisma.jobQueue.count({ where: { status: 'QUEUED' } });
      return { status: 'ok', db: 'up', timestamp, version };
    } catch {
      throw new ServiceUnavailableException({
        status: 'error',
        db: 'down',
        timestamp,
        version,
      } satisfies HealthResponse);
    }
  }
}
