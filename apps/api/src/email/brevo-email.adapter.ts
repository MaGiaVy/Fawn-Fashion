import { Injectable } from '@nestjs/common';
import type { EmailMessage, EmailProvider, SendEmailResult } from './email-provider.interface';

@Injectable()
export class BrevoEmailAdapter implements EmailProvider {
  private readonly endpoint = 'https://api.brevo.com/v3/smtp/email';

  constructor(
    private readonly apiKey = process.env.BREVO_API_KEY ?? '',
    private readonly fromAddress = process.env.EMAIL_FROM_ADDRESS ?? 'no-reply@fawn.local',
    private readonly fromName = process.env.EMAIL_FROM_NAME ?? 'Fawn Fashion',
  ) {}

  async sendEmail(message: EmailMessage): Promise<SendEmailResult> {
    if (!this.apiKey) {
      throw new Error('BREVO_API_KEY is required when EMAIL_PROVIDER=brevo');
    }

    const res = await fetch(this.endpoint, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'api-key': this.apiKey,
      },
      body: JSON.stringify({
        sender: { email: this.fromAddress, name: this.fromName },
        to: message.to,
        subject: message.subject,
        htmlContent: message.htmlContent,
        ...(message.textContent ? { textContent: message.textContent } : {}),
      }),
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`Brevo API error (${res.status}): ${detail.slice(0, 200)}`);
    }

    const data = (await res.json()) as { messageId?: string };
    return {
      provider: 'brevo',
      messageId: data.messageId ?? 'brevo-accepted',
    };
  }
}
