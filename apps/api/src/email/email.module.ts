import { Global, Inject, Module, OnModuleInit } from '@nestjs/common';
import { JOB_QUEUE, type JobQueue } from '../job-queue/job-queue.interface';
import { BrevoEmailAdapter } from './brevo-email.adapter';
import { EMAIL_PROVIDER, type EmailMessage, type EmailProvider } from './email-provider.interface';
import { MockEmailAdapter } from './mock-email.adapter';

@Global()
@Module({
  providers: [
    MockEmailAdapter,
    {
      provide: EMAIL_PROVIDER,
      useFactory: (mock: MockEmailAdapter): EmailProvider => {
        if (process.env.EMAIL_PROVIDER === 'brevo') {
          return new BrevoEmailAdapter();
        }
        return mock;
      },
      inject: [MockEmailAdapter],
    },
  ],
  exports: [EMAIL_PROVIDER, MockEmailAdapter],
})
export class EmailModule implements OnModuleInit {
  constructor(
    @Inject(JOB_QUEUE) private readonly jobQueue: JobQueue,
    @Inject(EMAIL_PROVIDER) private readonly emailProvider: EmailProvider,
  ) {}

  onModuleInit(): void {
    this.jobQueue.registerHandler('email.send', async (job) => {
      const payload = job.payload as unknown as EmailMessage;
      await this.emailProvider.sendEmail(payload);
    });
  }
}
