import { ValidationPipe, VersioningType } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import * as cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { isProductionEnvironment } from '../payments/payments.types';
import { GlobalExceptionFilter } from './global-exception.filter';

const LOCALHOST_HOST_PATTERN = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])$/i;

export function isLocalhostUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return LOCALHOST_HOST_PATTERN.test(parsed.hostname);
  } catch {
    return /localhost|127\.0\.0\.1|0\.0\.0\.0/i.test(rawUrl);
  }
}

/**
 * Parses and validates CORS_ORIGIN (security_spec.md §6.2):
 * - Wildcard '*' is always forbidden (credentials: true).
 * - In production, CORS_ORIGIN must be explicitly set and contain only non-localhost https:// origins.
 */
export function assertCorsSecurityConfig(): string[] {
  const isProd = isProductionEnvironment();
  const raw = process.env.CORS_ORIGIN?.trim();

  if (isProd && !raw) {
    throw new Error(
      'SECURITY BOOT GUARD: CORS_ORIGIN must be explicitly configured in production.',
    );
  }

  const origins = (raw || 'http://localhost:3000')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (origins.length === 0) {
    throw new Error('SECURITY BOOT GUARD: CORS_ORIGIN cannot be empty.');
  }

  for (const origin of origins) {
    if (origin === '*' || origin.includes('*')) {
      throw new Error(
        'SECURITY BOOT GUARD: Wildcard (*) is forbidden in CORS_ORIGIN.',
      );
    }

    let parsed: URL;
    try {
      parsed = new URL(origin);
    } catch {
      throw new Error(
        `SECURITY BOOT GUARD: Invalid URL in CORS_ORIGIN: "${origin}".`,
      );
    }

    if (isProd) {
      if (parsed.protocol !== 'https:') {
        throw new Error(
          `SECURITY BOOT GUARD: CORS_ORIGIN must use https:// in production ("${origin}").`,
        );
      }
      if (LOCALHOST_HOST_PATTERN.test(parsed.hostname)) {
        throw new Error(
          `SECURITY BOOT GUARD: localhost/loopback is forbidden in CORS_ORIGIN in production ("${origin}").`,
        );
      }
    }
  }

  return origins;
}

/**
 * Resolves Express `trust proxy` hop count (security_spec.md §6.1):
 * - Production defaults to 2 hops (Browser -> Vercel rewrite -> Render LB -> NestJS).
 * - Non-production defaults to 1 hop.
 */
export function getTrustProxyHops(): number {
  const raw = process.env.TRUST_PROXY_HOPS?.trim();
  if (!raw) {
    return isProductionEnvironment() ? 2 : 1;
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new Error(
      `SECURITY BOOT GUARD: TRUST_PROXY_HOPS must be a non-negative integer (got "${raw}").`,
    );
  }
  return parsed;
}

/** Shared HTTP hardening setup used by both main.ts and HTTP security tests. */
export function configureApp(
  app: NestExpressApplication,
  allowedOrigins?: string[],
): void {
  const origins = allowedOrigins ?? assertCorsSecurityConfig();

  app.set('trust proxy', getTrustProxyHops());
  app.use(helmet());
  app.use(cookieParser());
  app.useBodyParser('json', { limit: '1mb' });
  app.useBodyParser('urlencoded', { limit: '1mb', extended: true });

  app.enableCors({
    origin: origins,
    credentials: true,
  });

  app.setGlobalPrefix('api', { exclude: ['health'] });
  app.enableVersioning({
    type: VersioningType.URI,
    defaultVersion: '1',
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  app.useGlobalFilters(new GlobalExceptionFilter());
}
