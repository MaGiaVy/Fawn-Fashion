import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { JobStatus, Prisma } from '@prisma/client';
import { hostname } from 'node:os';
import { uuidv7 } from '../common/uuidv7';
import { PrismaService } from '../prisma/prisma.service';
import type { EnqueueJobInput, JobHandler, JobQueue, JobRecord } from './job-queue.interface';

interface RawJobRow {
  id: string;
  job_type: string;
  dedupe_key: string | null;
  payload: Prisma.JsonValue;
  status: JobStatus;
  priority: number;
  attempts: number;
  max_attempts: number;
  run_at: Date;
  locked_at: Date | null;
  locked_by: string | null;
  last_error: string | null;
  completed_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

function mapRawRow(row: RawJobRow): JobRecord {
  return {
    id: row.id,
    jobType: row.job_type,
    dedupeKey: row.dedupe_key,
    payload: row.payload,
    status: row.status,
    priority: row.priority,
    attempts: row.attempts,
    maxAttempts: row.max_attempts,
    runAt: row.run_at,
    lockedAt: row.locked_at,
    lockedBy: row.locked_by,
    lastError: row.last_error,
    completedAt: row.completed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function redactError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg
    .replace(/(bearer\s+|api[_-]?key[=:\s]+|token[=:\s]+|password[=:\s]+)[^\s,;]+/gi, '$1[REDACTED]')
    .slice(0, 1000);
}

function redactEmailPayload(payload: Prisma.JsonValue): Prisma.InputJsonValue {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { redacted: true };
  }
  const rec = payload as Record<string, unknown>;
  return {
    redacted: true,
    subject: typeof rec.subject === 'string' ? rec.subject : null,
    recipient_count: Array.isArray(rec.to) ? rec.to.length : 0,
  };
}

// shortcut: in-process polling worker shares Render Free web dyno; upgrade to dedicated worker or managed queue when job volume grows
@Injectable()
export class PostgresJobQueueService implements JobQueue, OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PostgresJobQueueService.name);
  private readonly handlers = new Map<string, JobHandler>();
  private readonly workerId = `${hostname()}-${process.pid}`;
  private timer: NodeJS.Timeout | null = null;
  private polling = false;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit(): void {
    const enabled =
      process.env.JOB_WORKER_ENABLED !== 'false' &&
      process.env.NODE_ENV !== 'test' &&
      Boolean(process.env.DATABASE_URL);

    if (!enabled) return;

    const intervalMs = Number(process.env.JOB_POLL_INTERVAL_MS ?? 5000);
    this.timer = setInterval(() => {
      if (this.polling) return;
      this.polling = true;
      void this.runOnce()
        .catch((err) => this.logger.error(`Worker poll failed: ${redactError(err)}`))
        .finally(() => {
          this.polling = false;
        });
    }, intervalMs);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  registerHandler(jobType: string, handler: JobHandler): void {
    this.handlers.set(jobType, handler);
  }

  async enqueue(input: EnqueueJobInput): Promise<JobRecord> {
    const maxAttempts = input.maxAttempts ?? 5;
    if (maxAttempts < 1) {
      throw new Error('maxAttempts must be >= 1');
    }

    try {
      return await this.prisma.jobQueue.create({
        data: {
          id: uuidv7(),
          jobType: input.jobType,
          dedupeKey: input.dedupeKey ?? null,
          payload: input.payload ?? {},
          priority: input.priority ?? 5,
          maxAttempts,
          runAt: input.runAt ?? new Date(),
        },
      });
    } catch (err) {
      // Idempotent dedupe: return existing active job when partial unique index collides
      if (
        input.dedupeKey &&
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        const existing = await this.prisma.jobQueue.findFirst({
          where: {
            jobType: input.jobType,
            dedupeKey: input.dedupeKey,
            status: { in: ['QUEUED', 'PROCESSING', 'RETRY_WAITING'] },
          },
        });
        if (existing) return existing;
      }
      throw err;
    }
  }

  async reclaimStaleJobs(staleLockMs = Number(process.env.JOB_STALE_LOCK_MS ?? 300_000)): Promise<number> {
    const cutoff = new Date(Date.now() - staleLockMs);
    return this.prisma.$executeRaw`
      UPDATE job_queue
      SET
        status = CASE
          WHEN attempts >= max_attempts THEN 'DEAD_LETTER'::job_status_enum
          ELSE 'RETRY_WAITING'::job_status_enum
        END,
        locked_at = NULL,
        locked_by = NULL,
        last_error = COALESCE(last_error, 'Reclaimed stale processing lock'),
        updated_at = NOW()
      WHERE status = 'PROCESSING'
        AND locked_at IS NOT NULL
        AND locked_at < ${cutoff}
    `;
  }

  async claimBatch(batchSize = Number(process.env.JOB_BATCH_SIZE ?? 10)): Promise<JobRecord[]> {
    const rows = await this.prisma.$queryRaw<RawJobRow[]>`
      WITH claimed AS (
        SELECT id
        FROM job_queue
        WHERE status IN ('QUEUED', 'RETRY_WAITING')
          AND run_at <= NOW()
        ORDER BY priority ASC, run_at ASC, created_at ASC
        LIMIT ${batchSize}
        FOR UPDATE SKIP LOCKED
      )
      UPDATE job_queue
      SET
        status = 'PROCESSING'::job_status_enum,
        locked_at = NOW(),
        locked_by = ${this.workerId},
        attempts = attempts + 1,
        updated_at = NOW()
      FROM claimed
      WHERE job_queue.id = claimed.id
      RETURNING
        job_queue.id,
        job_queue.job_type,
        job_queue.dedupe_key,
        job_queue.payload,
        job_queue.status,
        job_queue.priority,
        job_queue.attempts,
        job_queue.max_attempts,
        job_queue.run_at,
        job_queue.locked_at,
        job_queue.locked_by,
        job_queue.last_error,
        job_queue.completed_at,
        job_queue.created_at,
        job_queue.updated_at
    `;
    return rows.map(mapRawRow);
  }

  async runOnce(batchSize = Number(process.env.JOB_BATCH_SIZE ?? 10)): Promise<number> {
    await this.reclaimStaleJobs();
    const jobs = await this.claimBatch(batchSize);

    for (const job of jobs) {
      const handler = this.handlers.get(job.jobType);
      if (!handler) {
        await this.markFailed(job, new Error(`No handler registered for job type "${job.jobType}"`));
        continue;
      }

      try {
        await handler(job);
        await this.prisma.jobQueue.update({
          where: { id: job.id },
          data: {
            status: 'SUCCEEDED',
            completedAt: new Date(),
            lockedAt: null,
            lockedBy: null,
            lastError: null,
            // Scrub email bodies containing raw single-use verify/reset tokens after delivery
            ...(job.jobType === 'email.send'
              ? { payload: redactEmailPayload(job.payload) }
              : {}),
          },
        });
      } catch (err) {
        await this.markFailed(job, err);
      }
    }

    return jobs.length;
  }

  private async markFailed(job: JobRecord, err: unknown): Promise<void> {
    const isDeadLetter = job.attempts >= job.maxAttempts;
    const backoffMs = Math.min(2 ** job.attempts * 1000, 300_000);

    await this.prisma.jobQueue.update({
      where: { id: job.id },
      data: {
        status: isDeadLetter ? 'DEAD_LETTER' : 'RETRY_WAITING',
        runAt: isDeadLetter ? job.runAt : new Date(Date.now() + backoffMs),
        lockedAt: null,
        lockedBy: null,
        lastError: redactError(err),
        ...(isDeadLetter && job.jobType === 'email.send'
          ? { payload: redactEmailPayload(job.payload) }
          : {}),
      },
    });
  }
}
