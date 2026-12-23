-- PostgreSQL extensions required by Fawn V1.0 (docs/database_spec.md §1.1)
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS unaccent;

-- CreateEnum
CREATE TYPE "job_status_enum" AS ENUM (
  'QUEUED',
  'PROCESSING',
  'RETRY_WAITING',
  'SUCCEEDED',
  'FAILED',
  'DEAD_LETTER',
  'CANCELLED'
);

-- CreateTable (docs/database_spec.md §9B.1)
CREATE TABLE "job_queue" (
  "id" UUID NOT NULL,
  "job_type" VARCHAR(80) NOT NULL,
  "dedupe_key" VARCHAR(200),
  "payload" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "status" "job_status_enum" NOT NULL DEFAULT 'QUEUED',
  "priority" SMALLINT NOT NULL DEFAULT 5,
  "attempts" SMALLINT NOT NULL DEFAULT 0,
  "max_attempts" SMALLINT NOT NULL DEFAULT 5,
  "run_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "locked_at" TIMESTAMPTZ,
  "locked_by" VARCHAR(100),
  "last_error" TEXT,
  "completed_at" TIMESTAMPTZ,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT "pk_job_queue" PRIMARY KEY ("id"),
  CONSTRAINT "chk_job_queue_max_attempts" CHECK ("max_attempts" >= 1)
);

-- Partial indexes (docs/database_spec.md §9B.1)
CREATE INDEX "idx_job_queue_claim"
  ON "job_queue" ("status", "run_at", "priority", "created_at")
  WHERE "status" IN ('QUEUED', 'RETRY_WAITING');

CREATE UNIQUE INDEX "uq_job_queue_dedupe_active"
  ON "job_queue" ("job_type", "dedupe_key")
  WHERE "dedupe_key" IS NOT NULL AND "status" IN ('QUEUED', 'PROCESSING', 'RETRY_WAITING');

CREATE INDEX "idx_job_queue_dead_letter"
  ON "job_queue" ("created_at" DESC)
  WHERE "status" = 'DEAD_LETTER';

CREATE INDEX "idx_job_queue_stale_lock"
  ON "job_queue" ("locked_at")
  WHERE "status" = 'PROCESSING';
