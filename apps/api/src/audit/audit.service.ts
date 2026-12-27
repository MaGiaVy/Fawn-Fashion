import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AuthenticatedUser } from '../auth/auth.types';
import { ROLE_CODES } from '../auth/rbac.constants';
import {
  buildPaginationMeta,
  BusinessException,
  type PaginationMeta,
} from '../common/api-response';
import { PrismaService } from '../prisma/prisma.service';

const SENSITIVE_KEY_PATTERN =
  /(password|passwd|token|secret|api_?key|authorization|signature|mac|private_?key|cookie)/i;

const MAX_EXPORT_ROWS = 50_000;

export interface RecordAuditInput {
  actorId?: string | null;
  actorRole?: string;
  action: string;
  entityType: string;
  entityId: string;
  oldValues?: Record<string, unknown> | null;
  newValues?: Record<string, unknown> | null;
  requestId?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface ListAuditLogsQuery {
  actor_id?: string;
  action?: string;
  entity_type?: string;
  entity_id?: string;
  from_date?: string;
  to_date?: string;
  page?: number;
  limit?: number;
}

export interface AuditLogItem {
  id: string;
  actor_id: string | null;
  actor_role: string;
  actor_email: string | null;
  actor_name: string | null;
  action: string;
  entity_type: string;
  entity_id: string;
  old_values: Record<string, unknown> | null;
  new_values: Record<string, unknown> | null;
  request_id: string | null;
  ip_address: string | null;
  user_agent: string | null;
  created_at: string;
}

export function sanitizeAuditValue(value: unknown, depth = 0): unknown {
  if (depth > 8) return '[TRUNCATED]';
  if (value === null || value === undefined) return null;
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeAuditValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = sanitizeAuditValue(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

export function resolvePrimaryRole(roles?: string[]): string {
  if (!roles || roles.length === 0) return 'SYSTEM';
  const priority = [
    ROLE_CODES.SUPER_ADMIN,
    ROLE_CODES.ADMIN,
    ROLE_CODES.WAREHOUSE_MANAGER,
    ROLE_CODES.ORDER_STAFF,
    ROLE_CODES.CS_STAFF,
    ROLE_CODES.CUSTOMER,
  ];
  for (const role of priority) {
    if (roles.includes(role)) return role;
  }
  return roles[0];
}

function escapeCsvCell(raw: unknown): string {
  const str = raw === null || raw === undefined ? '' : String(raw);
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function parseDateBoundary(
  raw: string | undefined,
  endOfDay: boolean,
): Date | undefined {
  if (!raw?.trim()) return undefined;
  const trimmed = raw.trim();
  // Support YYYY-MM-DD (UTC+7 business day per GBR-02) or full ISO-8601
  const isoCandidate = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
    ? `${trimmed}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}+07:00`
    : trimmed;
  const parsed = new Date(isoCandidate);
  if (Number.isNaN(parsed.getTime())) {
    throw new BusinessException(
      'VALIDATION_ERROR',
      `Ngày lọc không hợp lệ: ${raw}`,
      HttpStatus.BAD_REQUEST,
    );
  }
  return parsed;
}

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  async record(
    input: RecordAuditInput,
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    const client = tx ?? this.prisma;
    const oldVal =
      input.oldValues !== undefined && input.oldValues !== null
        ? (sanitizeAuditValue(input.oldValues) as Prisma.InputJsonValue)
        : Prisma.JsonNull;
    const newVal =
      input.newValues !== undefined && input.newValues !== null
        ? (sanitizeAuditValue(input.newValues) as Prisma.InputJsonValue)
        : Prisma.JsonNull;

    await client.auditLog.create({
      data: {
        actorId: input.actorId ?? null,
        actorRole: (input.actorRole || (input.actorId ? 'STAFF' : 'SYSTEM')).slice(0, 50),
        action: input.action.slice(0, 80),
        entityType: input.entityType.slice(0, 50),
        entityId: input.entityId.slice(0, 64),
        oldValues: oldVal,
        newValues: newVal,
        requestId: input.requestId ? input.requestId.slice(0, 64) : null,
        ipAddress: input.ipAddress ? input.ipAddress.slice(0, 45) : null,
        userAgent: input.userAgent ? input.userAgent.slice(0, 500) : null,
      },
    });
  }

  /**
   * Non-throwing variant for post-commit hooks (e.g. reconcile, webhook simulate)
   * so an unexpected logging hiccup never masks the already-committed domain action.
   */
  async recordBestEffort(input: RecordAuditInput): Promise<void> {
    try {
      await this.record(input);
    } catch (err) {
      this.logger.error(
        `Failed to persist audit_logs (${input.action} ${input.entityType}:${input.entityId}): ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  private buildWhere(
    actor: AuthenticatedUser,
    query: ListAuditLogsQuery,
  ): Prisma.AuditLogWhereInput {
    const where: Prisma.AuditLogWhereInput = {};

    // ADMIN only sees subordinate/non-SUPER_ADMIN actions (docs/api_spec.md & docs/spec.md)
    if (!actor.roles.includes(ROLE_CODES.SUPER_ADMIN)) {
      where.actorRole = { not: ROLE_CODES.SUPER_ADMIN };
    }

    if (query.actor_id?.trim()) {
      where.actorId = query.actor_id.trim();
    }
    if (query.action?.trim()) {
      where.action = {
        contains: query.action.trim(),
        mode: 'insensitive',
      };
    }
    if (query.entity_type?.trim()) {
      where.entityType = query.entity_type.trim().toUpperCase();
    }
    if (query.entity_id?.trim()) {
      where.entityId = query.entity_id.trim();
    }

    const fromDate = parseDateBoundary(query.from_date, false);
    const toDate = parseDateBoundary(query.to_date, true);
    if (fromDate && toDate && fromDate.getTime() > toDate.getTime()) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'from_date phải nhỏ hơn hoặc bằng to_date.',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (fromDate || toDate) {
      where.createdAt = {
        ...(fromDate ? { gte: fromDate } : {}),
        ...(toDate ? { lte: toDate } : {}),
      };
    }

    return where;
  }

  async listAdminLogs(
    actor: AuthenticatedUser,
    query: ListAuditLogsQuery,
  ): Promise<{ items: AuditLogItem[]; meta: PaginationMeta }> {
    const page = Math.max(1, Number(query.page ?? 1));
    const limit = Math.min(100, Math.max(1, Number(query.limit ?? 20)));
    const where = this.buildWhere(actor, query);

    const [rows, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        include: {
          actor: {
            select: { email: true, fullName: true },
          },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.auditLog.count({ where }),
    ]);

    const items: AuditLogItem[] = rows.map((row) => ({
      id: row.id.toString(),
      actor_id: row.actorId,
      actor_role: row.actorRole,
      actor_email: row.actor?.email ?? null,
      actor_name: row.actor?.fullName ?? null,
      action: row.action,
      entity_type: row.entityType,
      entity_id: row.entityId,
      old_values: (row.oldValues as Record<string, unknown> | null) ?? null,
      new_values: (row.newValues as Record<string, unknown> | null) ?? null,
      request_id: row.requestId,
      ip_address: row.ipAddress,
      user_agent: row.userAgent,
      created_at: row.createdAt.toISOString(),
    }));

    return {
      items,
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  async exportCsv(
    actor: AuthenticatedUser,
    query: ListAuditLogsQuery,
  ): Promise<string> {
    const where = this.buildWhere(actor, query);
    const rows = await this.prisma.auditLog.findMany({
      where,
      include: {
        actor: {
          select: { email: true, fullName: true },
        },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: MAX_EXPORT_ROWS,
    });

    const header = [
      'id',
      'created_at',
      'actor_id',
      'actor_email',
      'actor_role',
      'action',
      'entity_type',
      'entity_id',
      'old_values',
      'new_values',
      'ip_address',
      'request_id',
    ].join(',');

    const lines = rows.map((row) =>
      [
        row.id.toString(),
        row.createdAt.toISOString(),
        row.actorId ?? '',
        row.actor?.email ?? '',
        row.actorRole,
        row.action,
        row.entityType,
        row.entityId,
        row.oldValues ? JSON.stringify(row.oldValues) : '',
        row.newValues ? JSON.stringify(row.newValues) : '',
        row.ipAddress ?? '',
        row.requestId ?? '',
      ]
        .map(escapeCsvCell)
        .join(','),
    );

    return [header, ...lines].join('\n');
  }
}
