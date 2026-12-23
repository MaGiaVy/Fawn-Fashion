import { Module } from '@nestjs/common';
import { EmailModule } from './email/email.module';
import { HealthModule } from './health/health.module';
import { JobQueueModule } from './job-queue/job-queue.module';
import { PrismaModule } from './prisma/prisma.module';

@Module({
  imports: [PrismaModule, HealthModule, JobQueueModule, EmailModule],
})
export class AppModule {}
