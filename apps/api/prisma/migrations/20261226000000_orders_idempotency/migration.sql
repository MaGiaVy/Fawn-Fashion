-- Issue #8: Orders, Order Snapshot, 4-Axis Status & Idempotency Keys
-- Spec: docs/database_spec.md (§5.1-§5.3, §9B.2), docs/srs/05-order-and-return.md

CREATE TYPE "order_status_enum" AS ENUM (
  'PENDING_PAYMENT',
  'PENDING_CONFIRMATION',
  'CONFIRMED',
  'PACKING',
  'DELIVERED',
  'COMPLETED',
  'CANCELLED'
);

CREATE TYPE "payment_status_enum" AS ENUM (
  'UNPAID',
  'PENDING',
  'PAID',
  'FAILED',
  'EXPIRED',
  'REFUND_PENDING',
  'PARTIALLY_REFUNDED',
  'REFUNDED'
);

CREATE TYPE "shipment_status_enum" AS ENUM (
  'NOT_CREATED',
  'READY_TO_PICK',
  'PICKING',
  'PICKED_UP',
  'IN_TRANSIT',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'DELIVERY_FAILED',
  'RETURNING',
  'RETURNED',
  'CANCELLED'
);

CREATE TYPE "return_status_enum" AS ENUM (
  'NONE',
  'REQUESTED',
  'APPROVED',
  'REJECTED',
  'RETURN_SHIPPING',
  'ITEM_RECEIVED',
  'REFUND_PENDING',
  'REFUNDED',
  'CANCELLED_BY_CUSTOMER'
);

CREATE TYPE "idempotency_status_enum" AS ENUM (
  'PROCESSING',
  'COMPLETED',
  'FAILED_RETRYABLE'
);

CREATE TABLE "orders" (
  "id" UUID NOT NULL,
  "order_code" VARCHAR(32) NOT NULL,
  "user_id" UUID NOT NULL,
  "warehouse_id" UUID NOT NULL,
  "idempotency_key" UUID NOT NULL,
  "order_status" "order_status_enum" NOT NULL,
  "payment_status" "payment_status_enum" NOT NULL,
  "shipment_status" "shipment_status_enum" NOT NULL DEFAULT 'NOT_CREATED',
  "return_status" "return_status_enum" NOT NULL DEFAULT 'NONE',
  "payment_method" VARCHAR(20) NOT NULL,
  "subtotal_amount" BIGINT NOT NULL,
  "product_discount_amount" BIGINT NOT NULL DEFAULT 0,
  "shipping_fee" BIGINT NOT NULL DEFAULT 0,
  "shipping_discount_amount" BIGINT NOT NULL DEFAULT 0,
  "shipping_fee_source" VARCHAR(20) NOT NULL DEFAULT 'FALLBACK',
  "grand_total" BIGINT NOT NULL,
  "shipping_address_snapshot" JSONB NOT NULL,
  "coupon_snapshots" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "customer_note" VARCHAR(500),
  "internal_note" VARCHAR(500),
  "cancel_reason" VARCHAR(500),
  "cancelled_by" UUID,
  "payment_expires_at" TIMESTAMPTZ,
  "confirmed_at" TIMESTAMPTZ,
  "picked_up_at" TIMESTAMPTZ,
  "delivered_at" TIMESTAMPTZ,
  "completed_at" TIMESTAMPTZ,
  "cancelled_at" TIMESTAMPTZ,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT "pk_orders" PRIMARY KEY ("id"),
  CONSTRAINT "fk_orders_users" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "fk_orders_warehouses" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "fk_orders_cancelled_by" FOREIGN KEY ("cancelled_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "chk_orders_payment_method" CHECK ("payment_method" IN ('COD', 'ZALOPAY', 'ZERO_AMOUNT')),
  CONSTRAINT "chk_orders_shipping_fee_source" CHECK ("shipping_fee_source" IN ('CARRIER', 'FALLBACK')),
  CONSTRAINT "chk_orders_amounts_non_negative" CHECK (
    "subtotal_amount" >= 0
    AND "product_discount_amount" >= 0
    AND "shipping_fee" >= 0
    AND "shipping_discount_amount" >= 0
    AND "grand_total" >= 0
  )
);

CREATE UNIQUE INDEX "uq_orders_order_code" ON "orders"("order_code");
CREATE UNIQUE INDEX "uq_orders_idempotency_key" ON "orders"("user_id", "idempotency_key");
CREATE INDEX "idx_orders_user_created" ON "orders"("user_id", "created_at" DESC);
CREATE INDEX "idx_orders_status_created" ON "orders"("order_status", "created_at" DESC);
CREATE INDEX "idx_orders_payment_shipment" ON "orders"("payment_status", "shipment_status", "created_at" DESC);
CREATE INDEX "idx_orders_auto_complete" ON "orders"("delivered_at")
  WHERE "order_status" = 'DELIVERED' AND "return_status" IN ('NONE', 'REJECTED');

CREATE TABLE "order_items" (
  "id" UUID NOT NULL,
  "order_id" UUID NOT NULL,
  "product_id" UUID NOT NULL,
  "variant_id" UUID NOT NULL,
  "product_name_snapshot" VARCHAR(200) NOT NULL,
  "variant_label_snapshot" VARCHAR(150) NOT NULL,
  "sku_snapshot" VARCHAR(64) NOT NULL,
  "image_url_snapshot" VARCHAR(500) NOT NULL,
  "original_price_snapshot" BIGINT,
  "unit_price_snapshot" BIGINT NOT NULL,
  "weight_grams_snapshot" INTEGER NOT NULL DEFAULT 300,
  "quantity" INTEGER NOT NULL,
  "line_subtotal" BIGINT NOT NULL,
  "allocated_discount" BIGINT NOT NULL DEFAULT 0,
  "line_total" BIGINT NOT NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT "pk_order_items" PRIMARY KEY ("id"),
  CONSTRAINT "fk_order_items_orders" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "fk_order_items_products" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "fk_order_items_variants" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "chk_order_items_qty_positive" CHECK ("quantity" > 0),
  CONSTRAINT "chk_order_items_weight_positive" CHECK ("weight_grams_snapshot" > 0),
  CONSTRAINT "chk_order_items_amounts_non_negative" CHECK (
    "unit_price_snapshot" >= 0
    AND "line_subtotal" >= 0
    AND "allocated_discount" >= 0
    AND "line_total" >= 0
  )
);

CREATE INDEX "idx_order_items_order_id" ON "order_items"("order_id");
CREATE INDEX "idx_order_items_product_created" ON "order_items"("product_id", "created_at" DESC);
CREATE INDEX "idx_order_items_variant_id" ON "order_items"("variant_id");

CREATE TABLE "order_status_history" (
  "id" BIGINT GENERATED ALWAYS AS IDENTITY NOT NULL,
  "order_id" UUID NOT NULL,
  "axis" VARCHAR(20) NOT NULL,
  "from_status" VARCHAR(30),
  "to_status" VARCHAR(30) NOT NULL,
  "actor_type" VARCHAR(20) NOT NULL,
  "actor_id" UUID,
  "reason" VARCHAR(500),
  "metadata" JSONB,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT "pk_order_status_history" PRIMARY KEY ("id"),
  CONSTRAINT "fk_order_status_history_orders" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "fk_order_status_history_users" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "chk_order_status_history_axis" CHECK ("axis" IN ('ORDER', 'PAYMENT', 'SHIPPING', 'RETURN')),
  CONSTRAINT "chk_order_status_history_actor_type" CHECK ("actor_type" IN ('CUSTOMER', 'STAFF', 'SYSTEM', 'WEBHOOK'))
);

CREATE INDEX "idx_order_status_hist_order_created" ON "order_status_history"("order_id", "created_at" ASC);

CREATE TABLE "idempotency_keys" (
  "id" UUID NOT NULL,
  "user_id" UUID,
  "endpoint" VARCHAR(120) NOT NULL,
  "idempotency_key" UUID NOT NULL,
  "request_hash" CHAR(64) NOT NULL,
  "status" "idempotency_status_enum" NOT NULL DEFAULT 'PROCESSING',
  "response_status_code" INTEGER,
  "response_body" JSONB,
  "resource_type" VARCHAR(40),
  "resource_id" UUID,
  "expires_at" TIMESTAMPTZ NOT NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT "pk_idempotency_keys" PRIMARY KEY ("id"),
  CONSTRAINT "fk_idempotency_keys_users" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "uq_idempotency_scope" ON "idempotency_keys"("user_id", "endpoint", "idempotency_key");
CREATE INDEX "idx_idempotency_expires" ON "idempotency_keys"("expires_at");
