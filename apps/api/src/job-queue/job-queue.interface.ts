import type { JobStatus, Prisma } from '@prisma/client';

export const JOB_QUEUE = Symbol('JOB_QUEUE');

export interface EnqueueJobInput {
  jobType: string;
  payload?: Prisma.InputJsonValue;
  dedupeKey?: string;
  priority?: number;
  maxAttempts?: number;
  runAt?: Date;
}

export interface JobRecord {
  id: string;
  jobType: string;
  dedupeKey: string | null;
  payload: Prisma.JsonValue;
  status: JobStatus;
  priority: number;
  attempts: number;
  maxAttempts: number;
  runAt: Date;
  lockedAt: Date | null;
  lockedBy: string | null;
  lastError: string | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export type JobHandler = (job: JobRecord) => Promise<void>;

export interface JobQueue {
  enqueue(input: EnqueueJobInput): Promise<JobRecord>;
  registerHandler(jobType: string, handler: JobHandler): void;
  reclaimStaleJobs(staleLockMs?: number): Promise<number>;
  runOnce(batchSize?: number): Promise<number>;
}
