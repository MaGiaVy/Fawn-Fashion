import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { EmailMessage, EmailProvider, SendEmailResult } from './email-provider.interface';

export interface SentMockEmail extends EmailMessage {
  messageId: string;
  sentAt: Date;
}

@Injectable()
export class MockEmailAdapter implements EmailProvider {
  private readonly sent: SentMockEmail[] = [];

  async sendEmail(message: EmailMessage): Promise<SendEmailResult> {
    const messageId = `mock-${randomUUID()}`;
    this.sent.push({ ...message, messageId, sentAt: new Date() });
    return { provider: 'mock', messageId };
  }

  getSentMessages(): readonly SentMockEmail[] {
    return this.sent;
  }

  clear(): void {
    this.sent.length = 0;
  }
}
