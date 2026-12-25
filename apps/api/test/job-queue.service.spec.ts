import { PostgresJobQueueService } from '../src/job-queue/postgres-job-queue.service';
import type { PrismaService } from '../src/prisma/prisma.service';

describe('PostgresJobQueueService (unit)', () => {
  it('enqueues a job with UUIDv7 and default priority/maxAttempts', async () => {
    const create = jest.fn().mockImplementation(async ({ data }) => ({
      ...data,
      status: 'QUEUED',
      attempts: 0,
      lockedAt: null,
      lockedBy: null,
      lastError: null,
      completedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    }));
    const prisma = { jobQueue: { create } } as unknown as PrismaService;
    const queue = new PostgresJobQueueService(prisma);

    const job = await queue.enqueue({ jobType: 'email.send', payload: { to: [] } });

    expect(job.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(job.priority).toBe(5);
    expect(job.maxAttempts).toBe(5);
  });

  it('rejects maxAttempts < 1', async () => {
    const queue = new PostgresJobQueueService({} as PrismaService);
    await expect(queue.enqueue({ jobType: 'x', maxAttempts: 0 })).rejects.toThrow('maxAttempts');
  });

  it('runs reclaimStaleJobs + FOR UPDATE SKIP LOCKED claim and marks job SUCCEEDED', async () => {
    const now = new Date();
    const update = jest.fn().mockResolvedValue({});
    const $executeRaw = jest.fn().mockResolvedValue(1);
    const $queryRaw = jest.fn().mockResolvedValue([
      {
        id: '01900000-0000-7000-8000-000000000001',
        job_type: 'demo.job',
        dedupe_key: null,
        payload: { ok: true },
        status: 'PROCESSING',
        priority: 5,
        attempts: 1,
        max_attempts: 3,
        run_at: now,
        locked_at: now,
        locked_by: 'worker-1',
        last_error: null,
        completed_at: null,
        created_at: now,
        updated_at: now,
      },
    ]);

    const prisma = {
      jobQueue: { update },
      $executeRaw,
      $queryRaw,
    } as unknown as PrismaService;

    const queue = new PostgresJobQueueService(prisma);
    const handled: string[] = [];
    queue.registerHandler('demo.job', async (job) => {
      handled.push(job.id);
    });

    const processed = await queue.runOnce(5);
    expect(processed).toBe(1);
    expect(handled).toEqual(['01900000-0000-7000-8000-000000000001']);
    expect($executeRaw).toHaveBeenCalledTimes(1);
    expect($queryRaw).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: '01900000-0000-7000-8000-000000000001' },
        data: expect.objectContaining({ status: 'SUCCEEDED', lockedAt: null, lockedBy: null }),
      }),
    );
  });

  it('moves job to DEAD_LETTER when attempts >= maxAttempts on error', async () => {
    const now = new Date();
    const update = jest.fn().mockResolvedValue({});
    const prisma = {
      jobQueue: { update },
      $executeRaw: jest.fn().mockResolvedValue(0),
      $queryRaw: jest.fn().mockResolvedValue([
        {
          id: '01900000-0000-7000-8000-000000000002',
          job_type: 'fail.job',
          dedupe_key: null,
          payload: {},
          status: 'PROCESSING',
          priority: 5,
          attempts: 3,
          max_attempts: 3,
          run_at: now,
          locked_at: now,
          locked_by: 'worker-1',
          last_error: null,
          completed_at: null,
          created_at: now,
          updated_at: now,
        },
      ]),
    } as unknown as PrismaService;

    const queue = new PostgresJobQueueService(prisma);
    queue.registerHandler('fail.job', async () => {
      throw new Error('upstream failed api_key=supersecret');
    });

    await queue.runOnce(1);
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'DEAD_LETTER',
          lastError: expect.stringContaining('[REDACTED]'),
        }),
      }),
    );
  });

  it('scrubs raw token from job_queue.payload after email.send succeeds', async () => {
    const now = new Date();
    const update = jest.fn().mockResolvedValue({});
    const rawToken = 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';
    const prisma = {
      jobQueue: { update },
      $executeRaw: jest.fn().mockResolvedValue(0),
      $queryRaw: jest.fn().mockResolvedValue([
        {
          id: '01900000-0000-7000-8000-000000000003',
          job_type: 'email.send',
          dedupe_key: 'email-verify:1',
          payload: {
            to: [{ email: 'user@fawn.vn', name: 'User' }],
            subject: 'Xác thực Email',
            htmlContent: `<a href="http://localhost:3000/verify-email?token=${rawToken}">Verify</a>`,
            textContent: `http://localhost:3000/verify-email?token=${rawToken}`,
          },
          status: 'PROCESSING',
          priority: 5,
          attempts: 1,
          max_attempts: 5,
          run_at: now,
          locked_at: now,
          locked_by: 'worker-1',
          last_error: null,
          completed_at: null,
          created_at: now,
          updated_at: now,
        },
      ]),
    } as unknown as PrismaService;

    const queue = new PostgresJobQueueService(prisma);
    queue.registerHandler('email.send', async () => undefined);

    await queue.runOnce(1);
    const savedPayload = update.mock.calls[0][0].data.payload as Record<string, unknown>;
    expect(savedPayload.redacted).toBe(true);
    expect(JSON.stringify(savedPayload)).not.toContain(rawToken);
    expect(savedPayload.htmlContent).toBeUndefined();
    expect(savedPayload.textContent).toBeUndefined();
  });
});
