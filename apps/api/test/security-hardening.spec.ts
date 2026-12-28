import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Throttle, ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { IsString } from 'class-validator';
import * as request from 'supertest';
import {
  maskEmail,
  maskPhone,
  redactError,
  redactObject,
  redactString,
} from '../src/common/log-redaction';
import {
  assertCorsSecurityConfig,
  configureApp,
  getTrustProxyHops,
} from '../src/common/security-config';
import { assertPaymentSecurityConfig } from '../src/payments/payments.types';
import { assertShippingSecurityConfig } from '../src/shipping/shipping.types';

class EchoDto {
  @IsString()
  name!: string;
}

@Controller('security-probe')
class SecurityProbeController {
  @Get('ping')
  ping() {
    return { ok: true };
  }

  @Post('strict-dto')
  @HttpCode(HttpStatus.OK)
  strictDto(@Body() dto: EchoDto) {
    return { received: dto.name };
  }

  @Post('rate-limited')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 2, ttl: 60_000 } })
  rateLimited() {
    return { ok: true };
  }

  @Get('boom')
  boom(): never {
    throw new Error(
      'Database failure for postgresql://fawn:supersecret@db.internal:5432/prod',
    );
  }
}

describe('Production Security Hardening (Checklist #3, #15, #16, #17, #18, #21, #22)', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    for (const key of Object.keys(process.env)) {
      if (!(key in originalEnv)) {
        delete process.env[key];
      }
    }
    Object.assign(process.env, originalEnv);
  });

  describe('Boot guards (CORS & ZaloPay production URLs)', () => {
    it('rejects wildcard CORS_ORIGIN in any environment (#16)', () => {
      process.env.NODE_ENV = 'development';
      process.env.APP_ENV = 'development';
      process.env.CORS_ORIGIN = '*';
      expect(() => assertCorsSecurityConfig()).toThrow(/Wildcard/i);
    });

    it('rejects missing, http, or localhost CORS_ORIGIN in production (#16)', () => {
      process.env.NODE_ENV = 'production';
      process.env.APP_ENV = 'production';

      delete process.env.CORS_ORIGIN;
      expect(() => assertCorsSecurityConfig()).toThrow(/CORS_ORIGIN/);

      process.env.CORS_ORIGIN = 'http://localhost:3000';
      expect(() => assertCorsSecurityConfig()).toThrow(/https/i);

      process.env.CORS_ORIGIN = 'https://localhost:3000';
      expect(() => assertCorsSecurityConfig()).toThrow(/localhost/i);

      process.env.CORS_ORIGIN = 'https://fawn-fashion.vercel.app';
      expect(assertCorsSecurityConfig()).toEqual([
        'https://fawn-fashion.vercel.app',
      ]);
    });

    it('refuses to boot when ZALOPAY_CALLBACK_URL or ZALOPAY_RETURN_URL uses localhost in production (#17)', () => {
      process.env.NODE_ENV = 'production';
      process.env.APP_ENV = 'production';
      process.env.ENABLE_WEBHOOK_SIMULATION = 'false';
      process.env.PAYMENT_PROVIDER = 'zalopay';
      process.env.ZALOPAY_APP_ID = '2554';
      process.env.ZALOPAY_KEY1 = 'test-key-1';
      process.env.ZALOPAY_KEY2 = 'test-key-2';

      process.env.ZALOPAY_CALLBACK_URL =
        'http://localhost:4000/api/v1/webhooks/zalopay';
      process.env.ZALOPAY_RETURN_URL =
        'https://fawn-fashion.vercel.app/checkout/result';
      expect(() => assertPaymentSecurityConfig()).toThrow(
        /ZALOPAY_CALLBACK_URL/,
      );

      process.env.ZALOPAY_CALLBACK_URL =
        'https://fawn-api.onrender.com/api/v1/webhooks/zalopay';
      process.env.ZALOPAY_RETURN_URL =
        'http://localhost:3000/checkout/result';
      expect(() => assertPaymentSecurityConfig()).toThrow(
        /ZALOPAY_RETURN_URL/,
      );

      process.env.ZALOPAY_RETURN_URL =
        'https://fawn-fashion.vercel.app/checkout/result';
      process.env.ZALOPAY_ENDPOINT = 'http://sb-openapi.zalopay.vn/v2';
      expect(() => assertPaymentSecurityConfig()).toThrow(/ZALOPAY_ENDPOINT/);

      process.env.ZALOPAY_ENDPOINT = 'https://localhost:8443/v2';
      expect(() => assertPaymentSecurityConfig()).toThrow(/ZALOPAY_ENDPOINT/);

      process.env.ZALOPAY_ENDPOINT = 'https://sb-openapi.zalopay.vn/v2';
      expect(() => assertPaymentSecurityConfig()).not.toThrow();
    });

    it('resolves TRUST_PROXY_HOPS default (2 in prod, 1 in dev) and validates overrides', () => {
      delete process.env.TRUST_PROXY_HOPS;
      process.env.NODE_ENV = 'development';
      process.env.APP_ENV = 'development';
      expect(getTrustProxyHops()).toBe(1);

      process.env.NODE_ENV = 'production';
      process.env.APP_ENV = 'production';
      expect(getTrustProxyHops()).toBe(2);

      process.env.TRUST_PROXY_HOPS = '3';
      expect(getTrustProxyHops()).toBe(3);

      process.env.TRUST_PROXY_HOPS = '-1';
      expect(() => getTrustProxyHops()).toThrow(/TRUST_PROXY_HOPS/);
    });

    it('requires GHN_WEBHOOK_TOKEN and https non-localhost GHN_ENDPOINT in production', () => {
      process.env.NODE_ENV = 'production';
      process.env.APP_ENV = 'production';
      process.env.ENABLE_WEBHOOK_SIMULATION = 'false';
      process.env.SHIPPING_PROVIDER = 'ghn';
      process.env.GHN_TOKEN = 'real-token';
      process.env.GHN_SHOP_ID = '123456';

      process.env.GHN_ENDPOINT = 'http://dev-online-gateway.ghn.vn/shiip/public-api';
      process.env.GHN_WEBHOOK_TOKEN = 'ghn-secret-token';
      expect(() => assertShippingSecurityConfig()).toThrow(/GHN_ENDPOINT/);

      process.env.GHN_ENDPOINT = 'https://dev-online-gateway.ghn.vn/shiip/public-api';
      delete process.env.GHN_WEBHOOK_TOKEN;
      expect(() => assertShippingSecurityConfig()).toThrow(/GHN_WEBHOOK_TOKEN/);

      process.env.GHN_WEBHOOK_TOKEN = 'ghn-secret-token';
      expect(() => assertShippingSecurityConfig()).not.toThrow();
    });
  });

  describe('Log redaction (#18)', () => {
    it('masks emails and phone numbers per security_spec §9', () => {
      expect(maskEmail('vy.nguyen@gmail.com')).toBe('v***@gmail.com');
      expect(maskPhone('0901234789')).toBe('*******789');
      expect(maskPhone('+84 901 234 789')).toBe('********789');
    });

    it('redacts passwords, tokens, JWTs, DB URLs, emails, and phones from strings and objects', () => {
      const sampleJwt =
        'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U';
      const rawLine = `Login failed for vy@gmail.com phone=0912345678 Bearer ${sampleJwt} password=MySecret123! db=postgresql://user:pass@host:5432/db`;
      const redactedLine = redactString(rawLine);

      expect(redactedLine).not.toContain('vy@gmail.com');
      expect(redactedLine).toContain('v***@gmail.com');
      expect(redactedLine).not.toContain('0912345678');
      expect(redactedLine).toContain('*******678');
      expect(redactedLine).not.toContain(sampleJwt);
      expect(redactedLine).not.toContain('MySecret123!');
      expect(redactedLine).not.toContain('user:pass@host');

      const obj = redactObject({
        email: 'customer@fawn.vn',
        phone: '0987654321',
        password: 'SuperSecretPassword!',
        refresh_token: 'rt_123456',
        street_address: '123 Le Loi, Q1',
        nested: {
          api_key: 'sk-live-secret',
          note: 'Contact admin@fawn.vn or 0909888777',
        },
      }) as Record<string, unknown>;

      expect(obj.email).toBe('c***@fawn.vn');
      expect(obj.phone).toBe('*******321');
      expect(obj.password).toBe('[REDACTED]');
      expect(obj.refresh_token).toBe('[REDACTED]');
      expect(obj.street_address).toBe('[REDACTED_ADDRESS]');
      const nested = obj.nested as Record<string, unknown>;
      expect(nested.api_key).toBe('[REDACTED]');
      expect(String(nested.note)).toContain('a***@fawn.vn');
      expect(String(nested.note)).toContain('*******777');

      const errOut = redactError(
        new Error('Connection failed: postgresql://admin:secret@db:5432/fawn'),
      );
      expect(errOut).not.toContain('admin:secret');
    });
  });

  describe('HTTP Hardening (Helmet, CORS, Trust Proxy Rate Limit, DTO Strictness, No Stack Trace)', () => {
    let app: NestExpressApplication;

    beforeAll(async () => {
      const moduleRef = await Test.createTestingModule({
        imports: [
          ThrottlerModule.forRoot([
            {
              ttl: 60_000,
              limit: 100,
            },
          ]),
        ],
        controllers: [SecurityProbeController],
        providers: [
          {
            provide: APP_GUARD,
            useClass: ThrottlerGuard,
          },
        ],
      }).compile();

      app = moduleRef.createNestApplication<NestExpressApplication>();
      configureApp(app, ['https://fawn-fashion.vercel.app']);
      await app.init();
    });

    afterAll(async () => {
      await app.close();
    });

    it('sets Helmet security headers on API responses (#21)', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/security-probe/ping')
        .expect(200);

      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['x-frame-options']).toBeDefined();
      expect(res.headers['x-powered-by']).toBeUndefined();
    });

    it('allows configured CORS origin and blocks unknown origins (#16)', async () => {
      const allowed = await request(app.getHttpServer())
        .get('/api/v1/security-probe/ping')
        .set('Origin', 'https://fawn-fashion.vercel.app')
        .expect(200);
      expect(allowed.headers['access-control-allow-origin']).toBe(
        'https://fawn-fashion.vercel.app',
      );

      const blocked = await request(app.getHttpServer())
        .get('/api/v1/security-probe/ping')
        .set('Origin', 'https://evil-attacker.example')
        .expect(200);
      expect(blocked.headers['access-control-allow-origin']).toBeUndefined();
    });

    it('isolates rate-limit counters per X-Forwarded-For IP behind proxy (#15)', async () => {
      const ipA = '203.0.113.10';
      const ipB = '198.51.100.25';

      // IP A exhausts its limit of 2 requests
      await request(app.getHttpServer())
        .post('/api/v1/security-probe/rate-limited')
        .set('X-Forwarded-For', ipA)
        .expect(200);
      await request(app.getHttpServer())
        .post('/api/v1/security-probe/rate-limited')
        .set('X-Forwarded-For', ipA)
        .expect(200);

      // 3rd request from IP A is throttled (429)
      const throttledA = await request(app.getHttpServer())
        .post('/api/v1/security-probe/rate-limited')
        .set('X-Forwarded-For', ipA)
        .expect(429);
      expect(throttledA.body.success).toBe(false);
      expect(throttledA.body.error.code).toBe('TOO_MANY_REQUESTS');

      // IP B still has its own fresh bucket and succeeds!
      await request(app.getHttpServer())
        .post('/api/v1/security-probe/rate-limited')
        .set('X-Forwarded-For', ipB)
        .expect(200);
    });

    it('isolates rate-limit counters per client IP behind 2 proxies (Vercel -> Render)', async () => {
      const prevHops = process.env.TRUST_PROXY_HOPS;
      process.env.TRUST_PROXY_HOPS = '2';
      const mod = await Test.createTestingModule({
        imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100 }])],
        controllers: [SecurityProbeController],
        providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
      }).compile();
      const twoHopApp = mod.createNestApplication<NestExpressApplication>();
      configureApp(twoHopApp, ['https://fawn-fashion.vercel.app']);
      await twoHopApp.init();

      try {
        const vercelEdgeIp = '76.76.21.21';
        const clientA = '203.0.113.41';
        const clientB = '198.51.100.42';

        await request(twoHopApp.getHttpServer())
          .post('/api/v1/security-probe/rate-limited')
          .set('X-Forwarded-For', `${clientA}, ${vercelEdgeIp}`)
          .expect(200);
        await request(twoHopApp.getHttpServer())
          .post('/api/v1/security-probe/rate-limited')
          .set('X-Forwarded-For', `${clientA}, ${vercelEdgeIp}`)
          .expect(200);
        await request(twoHopApp.getHttpServer())
          .post('/api/v1/security-probe/rate-limited')
          .set('X-Forwarded-For', `${clientA}, ${vercelEdgeIp}`)
          .expect(429);

        // Client B behind the exact same Vercel edge IP gets a fresh bucket
        await request(twoHopApp.getHttpServer())
          .post('/api/v1/security-probe/rate-limited')
          .set('X-Forwarded-For', `${clientB}, ${vercelEdgeIp}`)
          .expect(200);
      } finally {
        await twoHopApp.close();
        if (prevHops === undefined) delete process.env.TRUST_PROXY_HOPS;
        else process.env.TRUST_PROXY_HOPS = prevHops;
      }
    });

    it('rejects extra non-whitelisted fields like role or price (#3)', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/security-probe/strict-dto')
        .send({ name: 'test', role: 'SUPER_ADMIN', price: 1 })
        .expect(400);

      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('never leaks stack traces or internal DB credentials on 500 errors (#22)', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/security-probe/boom')
        .expect(500);

      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('INTERNAL_SERVER_ERROR');
      expect(res.body.error.message).toBe('Internal server error');
      expect(res.body.request_id).toMatch(/^req_/);
      expect(JSON.stringify(res.body)).not.toContain('supersecret');
      expect(JSON.stringify(res.body)).not.toContain('at SecurityProbeController');
      expect(res.body.stack).toBeUndefined();
    });
  });
});
