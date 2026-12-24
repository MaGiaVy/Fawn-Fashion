-- =============================================================================
-- Migration: Inventory, Append-only Ledger & 15-min Stock Reservations
-- Spec: docs/database_spec.md (§3.1–§3.4, §4.2), docs/srs/03-inventory.md, Issue #6
-- =============================================================================

CREATE TYPE "reservation_status_enum" AS ENUM (
  'ACTIVE',
  'CONFIRMED',
  'EXPIRED',
  'RELEASED',
  'FULFILLED'
);

-- 3.1 warehouses (1 default warehouse in V1.0, multi-warehouse ready)
-- shortcut: add FKs to shipping_provinces/districts/wards when Shipping (#10) lands
CREATE TABLE "warehouses" (
  "id" UUID NOT NULL,
  "code" VARCHAR(30) NOT NULL,
  "name" VARCHAR(150) NOT NULL,
  "contact_name" VARCHAR(120) NOT NULL,
  "contact_phone" VARCHAR(20) NOT NULL,
  "province_id" INTEGER NOT NULL,
  "district_id" INTEGER,
  "ward_code" VARCHAR(20) NOT NULL,
  "street_address" VARCHAR(255) NOT NULL,
  "is_default" BOOLEAN NOT NULL DEFAULT FALSE,
  "is_active" BOOLEAN NOT NULL DEFAULT TRUE,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "deleted_at" TIMESTAMPTZ,

  CONSTRAINT "pk_warehouses" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "uq_warehouses_code_active"
  ON "warehouses" ("code") WHERE "deleted_at" IS NULL;
CREATE UNIQUE INDEX "uq_warehouses_single_default"
  ON "warehouses" ("is_default") WHERE "is_default" = TRUE AND "deleted_at" IS NULL;

-- 3.2 inventory_items (SKU x Warehouse with Optimistic Locking + DB CHECK constraints)
CREATE TABLE "inventory_items" (
  "id" UUID NOT NULL,
  "warehouse_id" UUID NOT NULL,
  "variant_id" UUID NOT NULL,
  "on_hand_qty" INTEGER NOT NULL DEFAULT 0,
  "reserved_qty" INTEGER NOT NULL DEFAULT 0,
  "available_qty" INTEGER GENERATED ALWAYS AS ("on_hand_qty" - "reserved_qty") STORED NOT NULL,
  "sold_qty" INTEGER NOT NULL DEFAULT 0,
  "low_stock_threshold" INTEGER NOT NULL DEFAULT 5,
  "low_stock_alert_sent" BOOLEAN NOT NULL DEFAULT FALSE,
  "version" INTEGER NOT NULL DEFAULT 0,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT "pk_inventory_items" PRIMARY KEY ("id"),
  CONSTRAINT "fk_inventory_items_warehouse" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT,
  CONSTRAINT "fk_inventory_items_variant" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT,
  CONSTRAINT "chk_inventory_items_non_negative" CHECK (
    "on_hand_qty" >= 0
    AND "reserved_qty" >= 0
    AND "on_hand_qty" >= "reserved_qty"
    AND "sold_qty" >= 0
    AND "low_stock_threshold" >= 0
    AND "version" >= 0
  )
);

CREATE UNIQUE INDEX "uq_inventory_wh_variant"
  ON "inventory_items" ("warehouse_id", "variant_id");
CREATE INDEX "idx_inventory_low_stock"
  ON "inventory_items" ("warehouse_id", "available_qty")
  WHERE "available_qty" <= "low_stock_threshold";

-- 3.3 stock_reservations (15-min hold for online checkout, CONFIRMED for COD)
-- shortcut: add FK stock_reservations.order_id -> orders(id) when Orders (#8) lands
CREATE TABLE "stock_reservations" (
  "id" UUID NOT NULL,
  "order_id" UUID NOT NULL,
  "warehouse_id" UUID NOT NULL,
  "variant_id" UUID NOT NULL,
  "qty" INTEGER NOT NULL,
  "status" "reservation_status_enum" NOT NULL DEFAULT 'ACTIVE',
  "expires_at" TIMESTAMPTZ,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT "pk_stock_reservations" PRIMARY KEY ("id"),
  CONSTRAINT "fk_stock_reservations_warehouse" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT,
  CONSTRAINT "fk_stock_reservations_variant" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT,
  CONSTRAINT "chk_stock_reservations_qty_positive" CHECK ("qty" > 0)
);

CREATE UNIQUE INDEX "uq_stock_res_order_variant"
  ON "stock_reservations" ("order_id", "variant_id");
CREATE INDEX "idx_stock_res_active_expires"
  ON "stock_reservations" ("expires_at")
  WHERE "status" = 'ACTIVE';

-- 3.4 inventory_transactions (append-only immutable ledger, BR-INV-05)
CREATE TABLE "inventory_transactions" (
  "id" BIGINT GENERATED ALWAYS AS IDENTITY NOT NULL,
  "warehouse_id" UUID NOT NULL,
  "variant_id" UUID NOT NULL,
  "type" VARCHAR(30) NOT NULL,
  "qty_change" INTEGER NOT NULL,
  "on_hand_before" INTEGER NOT NULL,
  "on_hand_after" INTEGER NOT NULL,
  "reserved_before" INTEGER NOT NULL,
  "reserved_after" INTEGER NOT NULL,
  "reference_type" VARCHAR(30),
  "reference_id" UUID,
  "reference_code" VARCHAR(64),
  "reason_code" VARCHAR(30),
  "note" VARCHAR(500),
  "actor_id" UUID,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT "pk_inventory_transactions" PRIMARY KEY ("id"),
  CONSTRAINT "fk_inventory_transactions_warehouse" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT,
  CONSTRAINT "fk_inventory_transactions_variant" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT,
  CONSTRAINT "fk_inventory_transactions_actor" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL,
  CONSTRAINT "chk_inventory_transactions_type" CHECK (
    "type" IN (
      'STOCK_IN',
      'RESERVE',
      'RELEASE_EXPIRED',
      'RELEASE_CANCELLED',
      'STOCK_OUT',
      'RETURN_RESTOCK',
      'ADJUSTMENT',
      'STOCKTAKE_ADJUST'
    )
  ),
  CONSTRAINT "chk_inventory_transactions_qty_nonzero" CHECK ("qty_change" <> 0),
  CONSTRAINT "chk_inventory_transactions_snapshots_non_negative" CHECK (
    "on_hand_before" >= 0
    AND "on_hand_after" >= 0
    AND "reserved_before" >= 0
    AND "reserved_after" >= 0
    AND "on_hand_before" >= "reserved_before"
    AND "on_hand_after" >= "reserved_after"
  )
);

CREATE INDEX "idx_inv_tx_wh_variant_created"
  ON "inventory_transactions" ("warehouse_id", "variant_id", "created_at" DESC);
CREATE INDEX "idx_inv_tx_ref"
  ON "inventory_transactions" ("reference_type", "reference_id")
  WHERE "reference_id" IS NOT NULL;
CREATE INDEX "idx_inv_tx_type_created"
  ON "inventory_transactions" ("type", "created_at" DESC);

-- Enforce append-only immutability on inventory_transactions (BR-INV-05)
CREATE OR REPLACE FUNCTION prevent_inventory_transaction_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'inventory_transactions is append-only; % is prohibited', TG_OP
    USING ERRCODE = '42501';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_inventory_transactions_immutable
  BEFORE UPDATE OR DELETE ON "inventory_transactions"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_inventory_transaction_mutation();
