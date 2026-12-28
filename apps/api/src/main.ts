import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { getJwtAccessSecret } from './auth/jwt-auth.guard';
import {
  assertCorsSecurityConfig,
  configureApp,
} from './common/security-config';
import { assertPaymentSecurityConfig } from './payments/payments.types';

async function bootstrap(): Promise<void> {
  // Fail fast if required JWT, CORS, or payment security guards are misconfigured (security_spec.md §5.3, §6.2, §8)
  getJwtAccessSecret();
  const allowedOrigins = assertCorsSecurityConfig();
  assertPaymentSecurityConfig();

  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  configureApp(app, allowedOrigins);

  const port = Number(process.env.API_PORT ?? process.env.PORT ?? 4000);
  await app.listen(port);
}

void bootstrap();
