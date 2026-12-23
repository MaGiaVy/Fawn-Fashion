import { HttpException, HttpStatus } from '@nestjs/common';
import { randomBytes } from 'node:crypto';

export interface PaginationMeta {
  page: number;
  limit: number;
  total_items: number;
  total_pages: number;
  has_next: boolean;
  has_prev: boolean;
}

export interface ApiSuccessEnvelope<T> {
  success: true;
  data: T;
  meta?: PaginationMeta;
  request_id: string;
  timestamp: string;
}

export function buildRequestId(): string {
  return `req_${randomBytes(8).toString('hex')}`;
}

export function okResponse<T>(data: T, meta?: PaginationMeta): ApiSuccessEnvelope<T> {
  return {
    success: true,
    data,
    ...(meta ? { meta } : {}),
    request_id: buildRequestId(),
    timestamp: new Date().toISOString(),
  };
}

export function buildPaginationMeta(
  page: number,
  limit: number,
  totalItems: number,
): PaginationMeta {
  const totalPages = Math.max(1, Math.ceil(totalItems / limit));
  return {
    page,
    limit,
    total_items: totalItems,
    total_pages: totalPages,
    has_next: page < totalPages,
    has_prev: page > 1,
  };
}

export class BusinessException extends HttpException {
  constructor(
    public readonly errorCode: string,
    message: string,
    status: HttpStatus,
    details?: unknown[],
  ) {
    super(
      {
        success: false,
        error: {
          code: errorCode,
          message,
          ...(details ? { details } : {}),
        },
        request_id: buildRequestId(),
        timestamp: new Date().toISOString(),
      },
      status,
    );
  }
}
