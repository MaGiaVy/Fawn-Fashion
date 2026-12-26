-- Issue #9: Payments, Payment Transactions, Refunds & Webhook Logs
-- Spec: docs/database_spec.md (§6.1-§6.4, §4.4), docs/srs/06-payment-and-shipping.md

CREATE TYPE "refund_status_enum" AS ENUM (
  'REFUND_PENDING',
  'SUCCEEDED',
  'FAILED'
);

CREATE TABLE "payments" (
  "id" UUID NOT NULL,
  "order_id" UUID NOT NULL,
  "method" VARCHAR(20) NOT NULL,
  "status" "payment_status_enum" NOT NULL,
  "amount" BIGINT NOT NULL,
  "total_refunded_amount" BIGINT NOT NULL DEFAULT 0,
  "currency" CHAR(3) NOT NULL DEFAULT 'VND',
  "cod_collected" BOOLEAN NOT NULL DEFAULT FALSE,
  "late_payment_flag" BOOLEAN NOT NULL DEFAULT FALSE,
  "overpayment_flag" BOOLEAN NOT NULL DEFAULT FALSE,
  "reconciliation_status" VARCHAR(20) NOT NULL DEFAULT 'UNRECONCILED',
  "reconciliation_note" VARCHAR(500),
  "reconciled_by" UUID,
  "reconciled_at" TIMESTAMPTZ,
  "expires_at" TIMESTAMPTZ,
  "paid_at" TIMESTAMPTZ,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT "pk_payments" PRIMARY KEY ("id"),
  CONSTRAINT "fk_payments_orders" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "fk_payments_reconciled_by" FOREIGN KEY ("reconciled_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "chk_payments_method" CHECK ("method" IN ('COD', 'ZALOPAY', 'ZERO_AMOUNT')),
  CONSTRAINT "chk_payments_reconciliation_status" CHECK ("reconciliation_status" IN ('UNRECONCILED', 'MATCHED', 'DISCREPANCY')),
  CONSTRAINT "chk_payments_amounts" CHECK ("amount" >= 0 AND "total_refunded_amount" >= 0 AND "total_refunded_amount" <= "amount")
);

CREATE UNIQUE INDEX "uq_payments_order_id" ON "payments"("order_id");
CREATE INDEX "idx_payments_reconcile" ON "payments"("reconciliation_status", "method", "paid_at" DESC);
CREATE INDEX "idx_payments_pending_expires" ON "payments"("expires_at")
  WHERE "status" = 'PENDING' AND "method" = 'ZALOPAY';

CREATE TABLE "payment_transactions" (
  "id" UUID NOT NULL,
  "payment_id" UUID NOT NULL,
  "attempt_no" SMALLINT NOT NULL DEFAULT 1,
  "gateway" VARCHAR(30) NOT NULL,
  "app_trans_id" VARCHAR(64) NOT NULL,
  "gateway_transaction_id" VARCHAR(100),
  "idempotency_key" UUID NOT NULL,
  "amount" BIGINT NOT NULL,
  "status" VARCHAR(20) NOT NULL DEFAULT 'PENDING',
  "zp_trans_token" VARCHAR(255),
  "payment_url" VARCHAR(1000),
  "source" VARCHAR(30),
  "gateway_response" JSONB,
  "query_retry_count" SMALLINT NOT NULL DEFAULT 0,
  "completed_at" TIMESTAMPTZ,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT "pk_payment_transactions" PRIMARY KEY ("id"),
  CONSTRAINT "fk_payment_transactions_payments" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "chk_pay_tx_attempt_no" CHECK ("attempt_no" BETWEEN 1 AND 5),
  CONSTRAINT "chk_pay_tx_gateway" CHECK ("gateway" IN ('ZALOPAY', 'COD', 'ZERO_AMOUNT')),
  CONSTRAINT "chk_pay_tx_status" CHECK ("status" IN ('PENDING', 'SUCCEEDED', 'FAILED', 'EXPIRED')),
  CONSTRAINT "chk_pay_tx_amount" CHECK ("amount" >= 0)
);

CREATE UNIQUE INDEX "uq_pay_tx_app_trans_id" ON "payment_transactions"("app_trans_id");
CREATE UNIQUE INDEX "uq_pay_tx_idempotency_key" ON "payment_transactions"("idempotency_key");
CREATE UNIQUE INDEX "uq_pay_tx_payment_attempt" ON "payment_transactions"("payment_id", "attempt_no");
CREATE UNIQUE INDEX "uq_pay_tx_gateway_tx_id" ON "payment_transactions"("gateway", "gateway_transaction_id")
  WHERE "gateway_transaction_id" IS NOT NULL;
CREATE INDEX "idx_pay_tx_active_query" ON "payment_transactions"("created_at")
  WHERE "status" = 'PENDING' AND "gateway" = 'ZALOPAY';

CREATE TABLE "refunds" (
  "id" UUID NOT NULL,
  "payment_id" UUID NOT NULL,
  "return_request_id" UUID,
  "idempotency_key" UUID NOT NULL,
  "channel" VARCHAR(30) NOT NULL,
  "amount" BIGINT NOT NULL,
  "status" "refund_status_enum" NOT NULL DEFAULT 'REFUND_PENDING',
  "reason" VARCHAR(500) NOT NULL,
  "gateway_refund_id" VARCHAR(100),
  "bank_transfer_ref" VARCHAR(100),
  "refund_proof_url" VARCHAR(500),
  "processed_by" UUID,
  "refunded_at" TIMESTAMPTZ,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT "pk_refunds" PRIMARY KEY ("id"),
  CONSTRAINT "fk_refunds_payments" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "fk_refunds_processed_by" FOREIGN KEY ("processed_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "chk_refunds_channel" CHECK ("channel" IN ('ZALOPAY_API', 'MANUAL_BANK_TRANSFER')),
  CONSTRAINT "chk_refunds_amount" CHECK ("amount" >= 1000)
);

CREATE UNIQUE INDEX "uq_refunds_idempotency" ON "refunds"("idempotency_key");
CREATE UNIQUE INDEX "uq_refunds_gateway_id" ON "refunds"("gateway_refund_id")
  WHERE "gateway_refund_id" IS NOT NULL;
CREATE INDEX "idx_refunds_payment_id" ON "refunds"("payment_id", "created_at" DESC);

CREATE TABLE "payment_webhook_logs" (
  "id" BIGINT GENERATED ALWAYS AS IDENTITY NOT NULL,
  "gateway" VARCHAR(30) NOT NULL,
  "app_trans_id" VARCHAR(64),
  "gateway_transaction_id" VARCHAR(100),
  "signature_valid" BOOLEAN NOT NULL DEFAULT FALSE,
  "duplicate_ignored" BOOLEAN NOT NULL DEFAULT FALSE,
  "http_status_returned" SMALLINT,
  "raw_payload" JSONB NOT NULL,
  "headers" JSONB,
  "error_message" VARCHAR(500),
  "received_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT "pk_payment_webhook_logs" PRIMARY KEY ("id")
);

CREATE INDEX "idx_pay_webhook_app_trans" ON "payment_webhook_logs"("app_trans_id", "received_at" DESC);
