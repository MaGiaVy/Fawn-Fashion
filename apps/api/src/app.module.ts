import { Module } from '@nestjs/common';
import { CatalogModule } from './catalog/catalog.module';
import { EmailModule } from './email/email.module';
import { HealthModule } from './health/health.module';
import { JobQueueModule } from './job-queue/job-queue.module';
import { PrismaModule } from './prisma/prisma.module';
import { StorageModule } from './storage/storage.module';

@Module({
  imports: [
    PrismaModule,
    HealthModule,
    JobQueueModule,
    EmailModule,
    StorageModule,
    CatalogModule,
  ],
})
export class AppModule {}
