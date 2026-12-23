import { Global, Module } from '@nestjs/common';
import { JOB_QUEUE } from './job-queue.interface';
import { PostgresJobQueueService } from './postgres-job-queue.service';

@Global()
@Module({
  providers: [
    PostgresJobQueueService,
    {
      provide: JOB_QUEUE,
      useExisting: PostgresJobQueueService,
    },
  ],
  exports: [JOB_QUEUE, PostgresJobQueueService],
})
export class JobQueueModule {}
