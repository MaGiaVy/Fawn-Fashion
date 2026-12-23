import { BrevoEmailAdapter } from '../src/email/brevo-email.adapter';
import { MockEmailAdapter } from '../src/email/mock-email.adapter';

describe('EmailProvider adapters', () => {
  it('MockEmailAdapter stores sent emails in memory', async () => {
    const adapter = new MockEmailAdapter();
    const res = await adapter.sendEmail({
      to: [{ email: 'khach@fawn.vn', name: 'Minh' }],
      subject: 'Xác nhận đơn hàng',
      htmlContent: '<p>Cảm ơn bạn đã đặt hàng tại Fawn.</p>',
    });

    expect(res.provider).toBe('mock');
    expect(res.messageId).toMatch(/^mock-/);
    expect(adapter.getSentMessages()).toHaveLength(1);
    expect(adapter.getSentMessages()[0].subject).toBe('Xác nhận đơn hàng');
  });

  it('BrevoEmailAdapter rejects when BREVO_API_KEY is missing', async () => {
    const adapter = new BrevoEmailAdapter('', 'no-reply@fawn.vn', 'Fawn');
    await expect(
      adapter.sendEmail({
        to: [{ email: 'test@fawn.vn' }],
        subject: 'Test',
        htmlContent: '<p>Hi</p>',
      }),
    ).rejects.toThrow('BREVO_API_KEY is required');
  });

  it('BrevoEmailAdapter calls Brevo API with expected headers and body', async () => {
    const originalFetch = global.fetch;
    const mockFetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ messageId: '<brevo-123>' }),
    });
    global.fetch = mockFetch as unknown as typeof fetch;

    try {
      const adapter = new BrevoEmailAdapter('test-api-key', 'no-reply@fawn.vn', 'Fawn Fashion');
      const res = await adapter.sendEmail({
        to: [{ email: 'khach@fawn.vn' }],
        subject: 'Hello',
        htmlContent: '<p>Hi</p>',
      });

      expect(res).toEqual({ provider: 'brevo', messageId: '<brevo-123>' });
      expect(mockFetch).toHaveBeenCalledTimes(1);
      const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit];
      expect(url).toBe('https://api.brevo.com/v3/smtp/email');
      expect((init.headers as Record<string, string>)['api-key']).toBe('test-api-key');
    } finally {
      global.fetch = originalFetch;
    }
  });
});
