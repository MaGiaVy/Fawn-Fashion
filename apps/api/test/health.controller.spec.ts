import { ServiceUnavailableException } from '@nestjs/common';
import { HealthController } from '../src/health/health.controller';
import type { PrismaService } from '../src/prisma/prisma.service';

describe('HealthController', () => {
  it('returns 200 payload when real DB query succeeds', async () => {
    const prisma = {
      jobQueue: { count: jest.fn().mockResolvedValue(0) },
    } as unknown as PrismaService;

    const controller = new HealthController(prisma);
    const res = await controller.check();

    expect(res.status).toBe('ok');
    expect(res.db).toBe('up');
    expect(prisma.jobQueue.count).toHaveBeenCalledWith({ where: { status: 'QUEUED' } });
  });

  it('throws 503 ServiceUnavailableException when DB query fails', async () => {
    const prisma = {
      jobQueue: { count: jest.fn().mockRejectedValue(new Error('connection refused')) },
    } as unknown as PrismaService;

    const controller = new HealthController(prisma);
    await expect(controller.check()).rejects.toThrow(ServiceUnavailableException);
  });
});
