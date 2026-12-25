-- =============================================================================
-- Migration: Cart (Guest + Customer) & Coupon Stacking
-- Spec: docs/database_spec.md (§4.1-4.2, §8.1-8.2), docs/srs/04-cart-and-promotion.md
-- Issue: #7 [06] Cart (Guest + Merge) & Coupon Stacking
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Enums
-- -----------------------------------------------------------------------------
CREATE TYPE "cart_status_enum" AS ENUM ('ACTIVE', 'MERGED', 'ABANDONED');
CREATE TYPE "coupon_discount_type_enum" AS ENUM ('PERCENTAGE', 'FIXED_AMOUNT', 'FREE_SHIPPING');
CREATE TYPE "coupon_scope_type_enum" AS ENUM ('ALL_SHOP', 'SPECIFIC_CATEGORIES', 'SPECIFIC_PRODUCTS');
CREATE TYPE "coupon_status_enum" AS ENUM ('DRAFT', 'SCHEDULED', 'ACTIVE', 'PAUSED', 'DEPLETED', 'EXPIRED', 'CANCELLED');
CREATE TYPE "coupon_usage_status_enum" AS ENUM ('APPLIED', 'RELEASED');

-- -----------------------------------------------------------------------------
-- 4.1 carts
-- -----------------------------------------------------------------------------
CREATE TABLE "carts" (
  "id" UUID NOT NULL,
  "user_id" UUID,
  "anonymous_session_id" UUID,
  "status" "cart_status_enum" NOT NULL DEFAULT 'ACTIVE',
  "applied_discount_code" VARCHAR(40),
  "applied_freeship_code" VARCHAR(40),
  "expires_at" TIMESTAMPTZ,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT "pk_carts" PRIMARY KEY ("id"),
  CONSTRAINT "fk_carts_user" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE,
  CONSTRAINT "chk_carts_owner_present" CHECK (("user_id" IS NOT NULL) OR ("anonymous_session_id" IS NOT NULL)),
  CONSTRAINT "chk_carts_applied_discount_code_upper" CHECK (
    "applied_discount_code" IS NULL OR "applied_discount_code" = UPPER("applied_discount_code")
  ),
  CONSTRAINT "chk_carts_applied_freeship_code_upper" CHECK (
    "applied_freeship_code" IS NULL OR "applied_freeship_code" = UPPER("applied_freeship_code")
  )
);

CREATE UNIQUE INDEX "uq_carts_active_user"
  ON "carts" ("user_id")
  WHERE "user_id" IS NOT NULL AND "status" = 'ACTIVE';

CREATE UNIQUE INDEX "uq_carts_active_anon"
  ON "carts" ("anonymous_session_id")
  WHERE "anonymous_session_id" IS NOT NULL AND "status" = 'ACTIVE';

CREATE INDEX "idx_carts_anon_expires"
  ON "carts" ("expires_at")
  WHERE "user_id" IS NULL AND "status" = 'ACTIVE';

-- -----------------------------------------------------------------------------
-- 4.2 cart_items
-- -----------------------------------------------------------------------------
CREATE TABLE "cart_items" (
  "id" UUID NOT NULL,
  "cart_id" UUID NOT NULL,
  "variant_id" UUID NOT NULL,
  "quantity" INTEGER NOT NULL DEFAULT 1,
  "unit_price_at_added" BIGINT NOT NULL,
  "is_selected" BOOLEAN NOT NULL DEFAULT TRUE,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT "pk_cart_items" PRIMARY KEY ("id"),
  CONSTRAINT "fk_cart_items_cart" FOREIGN KEY ("cart_id") REFERENCES "carts"("id") ON DELETE CASCADE,
  CONSTRAINT "fk_cart_items_variant" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE CASCADE,
  CONSTRAINT "chk_cart_items_quantity_range" CHECK ("quantity" BETWEEN 1 AND 20),
  CONSTRAINT "chk_cart_items_unit_price_non_negative" CHECK ("unit_price_at_added" >= 0)
);

CREATE UNIQUE INDEX "uq_cart_items_cart_variant"
  ON "cart_items" ("cart_id", "variant_id");

CREATE INDEX "idx_cart_items_variant_id"
  ON "cart_items" ("variant_id");

-- -----------------------------------------------------------------------------
-- 8.1 coupons
-- -----------------------------------------------------------------------------
CREATE TABLE "coupons" (
  "id" UUID NOT NULL,
  "code" VARCHAR(40) NOT NULL,
  "name" VARCHAR(150) NOT NULL,
  "description" VARCHAR(500),
  "discount_type" "coupon_discount_type_enum" NOT NULL,
  "discount_value" BIGINT NOT NULL,
  "max_discount_amount" BIGINT,
  "min_order_amount" BIGINT NOT NULL DEFAULT 0,
  "scope_type" "coupon_scope_type_enum" NOT NULL DEFAULT 'ALL_SHOP',
  "max_uses" INTEGER,
  "used_count" INTEGER NOT NULL DEFAULT 0,
  "max_uses_per_customer" INTEGER NOT NULL DEFAULT 1,
  "is_public" BOOLEAN NOT NULL DEFAULT TRUE,
  "status" "coupon_status_enum" NOT NULL DEFAULT 'DRAFT',
  "starts_at" TIMESTAMPTZ NOT NULL,
  "ends_at" TIMESTAMPTZ NOT NULL,
  "created_by" UUID,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "deleted_at" TIMESTAMPTZ,

  CONSTRAINT "pk_coupons" PRIMARY KEY ("id"),
  CONSTRAINT "fk_coupons_created_by" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL,
  CONSTRAINT "chk_coupons_code_upper_trimmed" CHECK ("code" = UPPER(BTRIM("code")) AND "code" <> ''),
  CONSTRAINT "chk_coupons_value_non_negative" CHECK ("discount_value" >= 0),
  CONSTRAINT "chk_coupons_max_discount_positive" CHECK ("max_discount_amount" IS NULL OR "max_discount_amount" > 0),
  CONSTRAINT "chk_coupons_min_order_non_negative" CHECK ("min_order_amount" >= 0),
  CONSTRAINT "chk_coupons_usage_bounds" CHECK (
    "used_count" >= 0
    AND ("max_uses" IS NULL OR "max_uses" > 0)
    AND ("max_uses" IS NULL OR "used_count" <= "max_uses")
  ),
  CONSTRAINT "chk_coupons_per_customer_positive" CHECK ("max_uses_per_customer" >= 1),
  CONSTRAINT "chk_coupons_time_window" CHECK ("ends_at" > "starts_at")
);

CREATE UNIQUE INDEX "uq_coupons_code_active"
  ON "coupons" ("code")
  WHERE "deleted_at" IS NULL;

CREATE INDEX "idx_coupons_public_active"
  ON "coupons" ("status", "is_public", "starts_at", "ends_at")
  WHERE "deleted_at" IS NULL;

-- -----------------------------------------------------------------------------
-- 8.2 coupon_scopes
-- -----------------------------------------------------------------------------
CREATE TABLE "coupon_scopes" (
  "id" UUID NOT NULL,
  "coupon_id" UUID NOT NULL,
  "target_type" VARCHAR(20) NOT NULL,
  "target_id" UUID NOT NULL,

  CONSTRAINT "pk_coupon_scopes" PRIMARY KEY ("id"),
  CONSTRAINT "fk_coupon_scopes_coupon" FOREIGN KEY ("coupon_id") REFERENCES "coupons"("id") ON DELETE CASCADE,
  CONSTRAINT "chk_coupon_scopes_target_type" CHECK ("target_type" IN ('CATEGORY', 'PRODUCT'))
);

CREATE UNIQUE INDEX "uq_coupon_scopes_target"
  ON "coupon_scopes" ("coupon_id", "target_type", "target_id");

CREATE INDEX "idx_coupon_scopes_target"
  ON "coupon_scopes" ("target_type", "target_id");

-- -----------------------------------------------------------------------------
-- 8.2 coupon_usages
-- -----------------------------------------------------------------------------
CREATE TABLE "coupon_usages" (
  "id" UUID NOT NULL,
  "coupon_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "order_id" UUID NOT NULL,
  "discount_amount" BIGINT NOT NULL,
  "status" "coupon_usage_status_enum" NOT NULL DEFAULT 'APPLIED',
  "used_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "released_at" TIMESTAMPTZ,

  CONSTRAINT "pk_coupon_usages" PRIMARY KEY ("id"),
  CONSTRAINT "fk_coupon_usages_coupon" FOREIGN KEY ("coupon_id") REFERENCES "coupons"("id") ON DELETE RESTRICT,
  CONSTRAINT "fk_coupon_usages_user" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT,
  -- order_id FK added when orders table lands (Issue #8)
  CONSTRAINT "chk_coupon_usages_discount_non_negative" CHECK ("discount_amount" >= 0)
);

CREATE UNIQUE INDEX "uq_coupon_usages_coupon_order"
  ON "coupon_usages" ("coupon_id", "order_id");

CREATE INDEX "idx_coupon_usages_coupon_user"
  ON "coupon_usages" ("coupon_id", "user_id")
  WHERE "status" = 'APPLIED';
