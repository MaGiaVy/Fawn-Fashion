import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';
import { buildRequestId } from './api-response';
import { redactError } from './log-redaction';

const STATUS_CODE_MAP: Record<number, string> = {
  [HttpStatus.BAD_REQUEST]: 'VALIDATION_ERROR',
  [HttpStatus.UNAUTHORIZED]: 'UNAUTHORIZED',
  [HttpStatus.FORBIDDEN]: 'FORBIDDEN',
  [HttpStatus.NOT_FOUND]: 'NOT_FOUND',
  [HttpStatus.CONFLICT]: 'CONFLICT',
  [HttpStatus.UNPROCESSABLE_ENTITY]: 'UNPROCESSABLE_ENTITY',
  [HttpStatus.TOO_MANY_REQUESTS]: 'TOO_MANY_REQUESTS',
  [HttpStatus.SERVICE_UNAVAILABLE]: 'SERVICE_UNAVAILABLE',
};

/**
 * Ensures uniform API error envelopes and prevents stack traces or internal details
 * from leaking to clients (security_spec.md §7 & test_plan.md #22).
 */
@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();

      // Pass through already-formatted BusinessException or health 503 payloads
      if (
        body &&
        typeof body === 'object' &&
        ('success' in body || ('status' in body && 'db' in body))
      ) {
        res.status(status).json(body);
        return;
      }

      const message = this.extractHttpMessage(body, exception.message);
      const details =
        body &&
        typeof body === 'object' &&
        'message' in body &&
        Array.isArray((body as { message: unknown }).message)
          ? ((body as { message: unknown[] }).message)
          : undefined;

      res.status(status).json({
        success: false,
        error: {
          code: STATUS_CODE_MAP[status] ?? 'HTTP_ERROR',
          message,
          ...(details ? { details } : {}),
        },
        request_id: buildRequestId(),
        timestamp: new Date().toISOString(),
      });
      return;
    }

    const requestId = buildRequestId();
    this.logger.error(`[${requestId}] Unhandled exception: ${redactError(exception)}`);

    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      success: false,
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: 'Internal server error',
      },
      request_id: requestId,
      timestamp: new Date().toISOString(),
    });
  }

  private extractHttpMessage(body: string | object, fallback: string): string {
    if (typeof body === 'string') return body;
    if (body && typeof body === 'object' && 'message' in body) {
      const msg = (body as { message: unknown }).message;
      if (typeof msg === 'string') return msg;
      if (Array.isArray(msg) && msg.length > 0) return String(msg[0]);
    }
    return fallback || 'Request failed';
  }
}
