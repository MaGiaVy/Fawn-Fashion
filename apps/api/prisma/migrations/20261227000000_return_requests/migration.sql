-- Issue #11: Return Requests & Return Request Items (7-day return window)
-- Spec: docs/database_spec.md (§5.4), docs/srs/05-order-and-return.md

CREATE TABLE "return_requests" (
    "id" UUID NOT NULL,
    "return_code" VARCHAR(32) NOT NULL,
    "order_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "status" "return_status_enum" NOT NULL DEFAULT 'REQUESTED',
    "reason_code" VARCHAR(40) NOT NULL,
    "description" TEXT NOT NULL,
    "evidence_urls" JSONB NOT NULL DEFAULT '[]'::jsonb,
    "refund_bank_info" JSONB,
    "calculated_refund_amount" BIGINT NOT NULL DEFAULT 0,
    "carrier_name" VARCHAR(60),
    "tracking_code" VARCHAR(64),
    "rejection_reason" VARCHAR(500),
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMPTZ,
    "return_ship_deadline" TIMESTAMPTZ,
    "received_by" UUID,
    "received_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "return_requests_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "chk_return_requests_refund_nonneg" CHECK ("calculated_refund_amount" >= 0)
);

CREATE TABLE "return_request_items" (
    "id" UUID NOT NULL,
    "return_request_id" UUID NOT NULL,
    "order_item_id" UUID NOT NULL,
    "return_qty" INTEGER NOT NULL,
    "refund_amount" BIGINT NOT NULL,
    "inspection_result" VARCHAR(20),
    "restocked_qty" INTEGER NOT NULL DEFAULT 0,
    "damaged_qty" INTEGER NOT NULL DEFAULT 0,
    "inspection_note" VARCHAR(300),

    CONSTRAINT "return_request_items_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "chk_return_items_qty_pos" CHECK ("return_qty" > 0),
    CONSTRAINT "chk_return_items_refund_nonneg" CHECK ("refund_amount" >= 0),
    CONSTRAINT "chk_return_items_restocked_nonneg" CHECK ("restocked_qty" >= 0),
    CONSTRAINT "chk_return_items_damaged_nonneg" CHECK ("damaged_qty" >= 0),
    CONSTRAINT "chk_return_items_inspection_result" CHECK ("inspection_result" IS NULL OR "inspection_result" IN ('RESELLABLE', 'DAMAGED'))
);

CREATE UNIQUE INDEX "uq_return_requests_code" ON "return_requests"("return_code");
CREATE UNIQUE INDEX "uq_return_requests_order_id" ON "return_requests"("order_id");
CREATE INDEX "idx_return_requests_status_created" ON "return_requests"("status", "created_at" DESC);
CREATE INDEX "idx_return_requests_user_created" ON "return_requests"("user_id", "created_at" DESC);

CREATE UNIQUE INDEX "uq_return_items_req_order_item" ON "return_request_items"("return_request_id", "order_item_id");
CREATE INDEX "idx_return_items_order_item" ON "return_request_items"("order_item_id");

ALTER TABLE "return_requests"
    ADD CONSTRAINT "return_requests_order_id_fkey"
    FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "return_requests"
    ADD CONSTRAINT "return_requests_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "return_requests"
    ADD CONSTRAINT "return_requests_reviewed_by_fkey"
    FOREIGN KEY ("reviewed_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "return_requests"
    ADD CONSTRAINT "return_requests_received_by_fkey"
    FOREIGN KEY ("received_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "return_request_items"
    ADD CONSTRAINT "return_request_items_return_request_id_fkey"
    FOREIGN KEY ("return_request_id") REFERENCES "return_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "return_request_items"
    ADD CONSTRAINT "return_request_items_order_item_id_fkey"
    FOREIGN KEY ("order_item_id") REFERENCES "order_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "refunds"
    ADD CONSTRAINT "refunds_return_request_id_fkey"
    FOREIGN KEY ("return_request_id") REFERENCES "return_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;
