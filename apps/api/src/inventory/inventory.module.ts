import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { JobQueueModule } from '../job-queue/job-queue.module';
import {
  AdminInventoryController,
  AdminJobsController,
  AdminWarehousesController,
} from './inventory.controller';
import { InventoryService } from './inventory.service';

@Module({
  imports: [AuthModule, JobQueueModule],
  controllers: [
    AdminInventoryController,
    AdminWarehousesController,
    AdminJobsController,
  ],
  providers: [InventoryService],
  exports: [InventoryService],
})
export class InventoryModule {}
