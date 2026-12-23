export const EMAIL_PROVIDER = Symbol('EMAIL_PROVIDER');

export interface EmailRecipient {
  email: string;
  name?: string;
}

export interface EmailMessage {
  to: EmailRecipient[];
  subject: string;
  htmlContent: string;
  textContent?: string;
}

export interface SendEmailResult {
  provider: 'brevo' | 'mock';
  messageId: string;
}

export interface EmailProvider {
  sendEmail(message: EmailMessage): Promise<SendEmailResult>;
}
