-- =============================================================================
-- Migration: Email Verify / Password Reset tokens, GHN Master Locations
--            (NEW_2_LEVEL default + LEGACY_3_LEVEL fallback) & Customer Address Book
-- Spec: docs/database_spec.md (§1.3, §1.4, §7.1), Issue #4
-- =============================================================================

-- Switch users.status default to PENDING_VERIFICATION (removes #03B shortcut)
ALTER TABLE "users" ALTER COLUMN "status" SET DEFAULT 'PENDING_VERIFICATION';

-- 1.3 auth_tokens (SHA-256 single-use tokens: EMAIL_VERIFY 24h, PASSWORD_RESET 15m)
CREATE TABLE "auth_tokens" (
  "id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "token_type" VARCHAR(30) NOT NULL,
  "token_hash" CHAR(64) NOT NULL,
  "expires_at" TIMESTAMPTZ NOT NULL,
  "used_at" TIMESTAMPTZ,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT "pk_auth_tokens" PRIMARY KEY ("id"),
  CONSTRAINT "fk_auth_tokens_user" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE,
  CONSTRAINT "chk_auth_tokens_type" CHECK ("token_type" IN ('EMAIL_VERIFY', 'PASSWORD_RESET'))
);

CREATE UNIQUE INDEX "uq_auth_tokens_hash"
  ON "auth_tokens" ("token_hash");
CREATE INDEX "idx_auth_tokens_user_type"
  ON "auth_tokens" ("user_id", "token_type") WHERE "used_at" IS NULL;
CREATE INDEX "idx_auth_tokens_user_type_created"
  ON "auth_tokens" ("user_id", "token_type", "created_at" DESC);

-- 7.1 shipping_provinces, shipping_districts (legacy fallback), shipping_wards
CREATE TABLE "shipping_provinces" (
  "id" INTEGER NOT NULL,
  "name" VARCHAR(120) NOT NULL,
  "code" VARCHAR(20),
  "is_active" BOOLEAN NOT NULL DEFAULT TRUE,
  "synced_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT "pk_shipping_provinces" PRIMARY KEY ("id")
);

CREATE TABLE "shipping_districts" (
  "id" INTEGER NOT NULL,
  "province_id" INTEGER NOT NULL,
  "name" VARCHAR(120) NOT NULL,
  "is_active" BOOLEAN NOT NULL DEFAULT TRUE,
  "synced_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT "pk_shipping_districts" PRIMARY KEY ("id"),
  CONSTRAINT "fk_shipping_districts_province" FOREIGN KEY ("province_id") REFERENCES "shipping_provinces"("id") ON DELETE RESTRICT
);

CREATE INDEX "idx_shipping_districts_province"
  ON "shipping_districts" ("province_id") WHERE "is_active" = TRUE;

CREATE TABLE "shipping_wards" (
  "code" VARCHAR(20) NOT NULL,
  "province_id" INTEGER NOT NULL,
  "district_id" INTEGER,
  "name" VARCHAR(120) NOT NULL,
  "is_active" BOOLEAN NOT NULL DEFAULT TRUE,
  "synced_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT "pk_shipping_wards" PRIMARY KEY ("code"),
  CONSTRAINT "fk_shipping_wards_province" FOREIGN KEY ("province_id") REFERENCES "shipping_provinces"("id") ON DELETE RESTRICT,
  CONSTRAINT "fk_shipping_wards_district" FOREIGN KEY ("district_id") REFERENCES "shipping_districts"("id") ON DELETE RESTRICT
);

CREATE INDEX "idx_shipping_wards_province"
  ON "shipping_wards" ("province_id") WHERE "is_active" = TRUE;
CREATE INDEX "idx_shipping_wards_district"
  ON "shipping_wards" ("district_id") WHERE "is_active" = TRUE;

-- 1.4 user_addresses (max 10/customer enforced in service; max 1 default enforced at DB level)
CREATE TABLE "user_addresses" (
  "id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "recipient_name" VARCHAR(120) NOT NULL,
  "recipient_phone" VARCHAR(20) NOT NULL,
  "province_id" INTEGER NOT NULL,
  "district_id" INTEGER,
  "ward_code" VARCHAR(20) NOT NULL,
  "street_address" VARCHAR(255) NOT NULL,
  "address_type" VARCHAR(20) NOT NULL DEFAULT 'HOME',
  "is_default" BOOLEAN NOT NULL DEFAULT FALSE,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT "pk_user_addresses" PRIMARY KEY ("id"),
  CONSTRAINT "fk_user_addresses_user" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE,
  CONSTRAINT "fk_user_addresses_province" FOREIGN KEY ("province_id") REFERENCES "shipping_provinces"("id") ON DELETE RESTRICT,
  CONSTRAINT "fk_user_addresses_district" FOREIGN KEY ("district_id") REFERENCES "shipping_districts"("id") ON DELETE RESTRICT,
  CONSTRAINT "fk_user_addresses_ward" FOREIGN KEY ("ward_code") REFERENCES "shipping_wards"("code") ON DELETE RESTRICT,
  CONSTRAINT "chk_user_addresses_type" CHECK ("address_type" IN ('HOME', 'OFFICE'))
);

CREATE INDEX "idx_user_addresses_user_id"
  ON "user_addresses" ("user_id", "is_default" DESC, "updated_at" DESC);
CREATE UNIQUE INDEX "uq_user_addresses_default_per_user"
  ON "user_addresses" ("user_id") WHERE "is_default" = TRUE;
