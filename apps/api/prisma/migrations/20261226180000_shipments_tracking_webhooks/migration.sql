-- Issue #10: Shipments, Shipment Tracking Events & Shipping Webhook Logs
-- Reuses shipping_provinces / shipping_districts / shipping_wards from #4.
-- Spec: docs/database_spec.md (§7.2-§7.3), docs/srs/06-payment-and-shipping.md

CREATE TABLE "shipments" (
  "id" UUID NOT NULL,
  "order_id" UUID NOT NULL,
  "carrier" VARCHAR(30) NOT NULL DEFAULT 'GHN',
  "tracking_code" VARCHAR(64) NOT NULL,
  "status" "shipment_status_enum" NOT NULL DEFAULT 'READY_TO_PICK',
  "weight_grams" INTEGER NOT NULL,
  "cod_amount" BIGINT NOT NULL DEFAULT 0,
  "actual_carrier_fee" BIGINT NOT NULL DEFAULT 0,
  "required_note" VARCHAR(40) NOT NULL DEFAULT 'CHOXEMHANGKHONGTHU',
  "delivery_attempt_count" SMALLINT NOT NULL DEFAULT 0,
  "carrier_incident_flag" BOOLEAN NOT NULL DEFAULT FALSE,
  "pending_warehouse_restock" BOOLEAN NOT NULL DEFAULT FALSE,
  "restocked_at" TIMESTAMPTZ,
  "restocked_by" UUID,
  "expected_delivery_at" TIMESTAMPTZ,
  "picked_up_at" TIMESTAMPTZ,
  "delivered_at" TIMESTAMPTZ,
  "last_synced_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "created_by" UUID,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT "pk_shipments" PRIMARY KEY ("id"),
  CONSTRAINT "fk_shipments_orders" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "fk_shipments_created_by" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "fk_shipments_restocked_by" FOREIGN KEY ("restocked_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "chk_shipments_carrier" CHECK ("carrier" IN ('GHN', 'GHTK', 'VIETTEL_POST')),
  CONSTRAINT "chk_shipments_weight" CHECK ("weight_grams" > 0 AND "weight_grams" <= 30000),
  CONSTRAINT "chk_shipments_amounts" CHECK ("cod_amount" >= 0 AND "actual_carrier_fee" >= 0),
  CONSTRAINT "chk_shipments_attempts" CHECK ("delivery_attempt_count" >= 0)
);

CREATE UNIQUE INDEX "uq_shipments_tracking_code" ON "shipments"("tracking_code");
CREATE UNIQUE INDEX "uq_shipments_one_active_per_order" ON "shipments"("order_id")
  WHERE "status" != 'CANCELLED'::"shipment_status_enum";
CREATE INDEX "idx_shipments_order_created" ON "shipments"("order_id", "created_at" DESC);
CREATE INDEX "idx_shipments_stale_sync" ON "shipments"("last_synced_at")
  WHERE "status" IN (
    'READY_TO_PICK'::"shipment_status_enum",
    'PICKING'::"shipment_status_enum",
    'PICKED_UP'::"shipment_status_enum",
    'IN_TRANSIT'::"shipment_status_enum",
    'OUT_FOR_DELIVERY'::"shipment_status_enum",
    'DELIVERY_FAILED'::"shipment_status_enum",
    'RETURNING'::"shipment_status_enum"
  );

CREATE TABLE "shipment_tracking_events" (
  "id" BIGINT GENERATED ALWAYS AS IDENTITY NOT NULL,
  "shipment_id" UUID NOT NULL,
  "event_dedup_key" VARCHAR(128) NOT NULL,
  "carrier_status" VARCHAR(50) NOT NULL,
  "mapped_status" VARCHAR(30) NOT NULL,
  "description" VARCHAR(500),
  "location" VARCHAR(255),
  "occurred_at" TIMESTAMPTZ NOT NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT "pk_shipment_tracking_events" PRIMARY KEY ("id"),
  CONSTRAINT "fk_shipment_tracking_events_shipments" FOREIGN KEY ("shipment_id") REFERENCES "shipments"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "uq_ship_track_dedup" ON "shipment_tracking_events"("shipment_id", "event_dedup_key");
CREATE INDEX "idx_ship_track_shipment_time" ON "shipment_tracking_events"("shipment_id", "occurred_at" ASC);

CREATE TABLE "shipping_webhook_logs" (
  "id" BIGINT GENERATED ALWAYS AS IDENTITY NOT NULL,
  "carrier" VARCHAR(30) NOT NULL DEFAULT 'GHN',
  "tracking_code" VARCHAR(64),
  "signature_valid" BOOLEAN NOT NULL DEFAULT FALSE,
  "duplicate_ignored" BOOLEAN NOT NULL DEFAULT FALSE,
  "raw_payload" JSONB NOT NULL,
  "error_message" VARCHAR(500),
  "received_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT "pk_shipping_webhook_logs" PRIMARY KEY ("id")
);

CREATE INDEX "idx_ship_webhook_tracking" ON "shipping_webhook_logs"("tracking_code", "received_at" DESC);
