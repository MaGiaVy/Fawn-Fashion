-- =============================================================================
-- Migration: Auth Core & RBAC (users, user_sessions, roles, permissions,
--            role_permissions, user_roles) + wishlist_items.user_id FK
-- Spec: docs/database_spec.md (§1.1–§1.5), Issue #3
-- =============================================================================

-- 1.1 users (ACTIVE / LOCKED / PENDING_VERIFICATION — no SUSPENDED)
CREATE TABLE "users" (
  "id" UUID NOT NULL,
  "email" VARCHAR(255) NOT NULL,
  "password_hash" VARCHAR(255),
  "google_id" VARCHAR(128),
  "full_name" VARCHAR(120) NOT NULL,
  "phone" VARCHAR(20),
  "avatar_url" VARCHAR(500),
  "date_of_birth" DATE,
  "gender" VARCHAR(15),
  "status" VARCHAR(30) NOT NULL DEFAULT 'ACTIVE',
  "lock_reason" VARCHAR(500),
  "email_verified_at" TIMESTAMPTZ,
  "token_version" INTEGER NOT NULL DEFAULT 1,
  "failed_login_count" INTEGER NOT NULL DEFAULT 0,
  "locked_until" TIMESTAMPTZ,
  "last_login_at" TIMESTAMPTZ,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "deleted_at" TIMESTAMPTZ,

  CONSTRAINT "pk_users" PRIMARY KEY ("id"),
  CONSTRAINT "chk_users_gender" CHECK ("gender" IS NULL OR "gender" IN ('MALE', 'FEMALE', 'OTHER')),
  CONSTRAINT "chk_users_status" CHECK ("status" IN ('PENDING_VERIFICATION', 'ACTIVE', 'LOCKED')),
  CONSTRAINT "chk_users_failed_login_count" CHECK ("failed_login_count" >= 0)
);

CREATE UNIQUE INDEX "uq_users_email_active"
  ON "users" ("email") WHERE "deleted_at" IS NULL;
CREATE UNIQUE INDEX "uq_users_google_id_active"
  ON "users" ("google_id") WHERE "google_id" IS NOT NULL AND "deleted_at" IS NULL;
CREATE INDEX "idx_users_status_created"
  ON "users" ("status", "created_at" DESC) WHERE "deleted_at" IS NULL;
CREATE INDEX "idx_users_phone"
  ON "users" ("phone") WHERE "phone" IS NOT NULL AND "deleted_at" IS NULL;

-- 1.2 user_sessions (Refresh Token Rotation + Reuse Detection by family_id)
CREATE TABLE "user_sessions" (
  "id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "family_id" UUID NOT NULL,
  "refresh_token_hash" CHAR(64) NOT NULL,
  "status" VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
  "rotated_at" TIMESTAMPTZ,
  "ip_address" VARCHAR(45),
  "user_agent" VARCHAR(500),
  "expires_at" TIMESTAMPTZ NOT NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT "pk_user_sessions" PRIMARY KEY ("id"),
  CONSTRAINT "fk_user_sessions_user" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE,
  CONSTRAINT "chk_user_sessions_status" CHECK ("status" IN ('ACTIVE', 'ROTATED', 'REVOKED', 'COMPROMISED'))
);

CREATE UNIQUE INDEX "uq_user_sessions_token_hash"
  ON "user_sessions" ("refresh_token_hash");
CREATE INDEX "idx_user_sessions_user_status"
  ON "user_sessions" ("user_id", "status");
CREATE INDEX "idx_user_sessions_family_id"
  ON "user_sessions" ("family_id");

-- 1.5 RBAC: roles, permissions, role_permissions, user_roles
CREATE TABLE "roles" (
  "id" UUID NOT NULL,
  "code" VARCHAR(50) NOT NULL,
  "name" VARCHAR(100) NOT NULL,
  "description" VARCHAR(300),
  "is_system" BOOLEAN NOT NULL DEFAULT FALSE,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT "pk_roles" PRIMARY KEY ("id"),
  CONSTRAINT "uq_roles_code" UNIQUE ("code")
);

CREATE TABLE "permissions" (
  "id" UUID NOT NULL,
  "key" VARCHAR(100) NOT NULL,
  "module" VARCHAR(50) NOT NULL,
  "description" VARCHAR(300),
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT "pk_permissions" PRIMARY KEY ("id"),
  CONSTRAINT "uq_permissions_key" UNIQUE ("key")
);

CREATE TABLE "role_permissions" (
  "role_id" UUID NOT NULL,
  "permission_id" UUID NOT NULL,

  CONSTRAINT "pk_role_permissions" PRIMARY KEY ("role_id", "permission_id"),
  CONSTRAINT "fk_role_permissions_role" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE CASCADE,
  CONSTRAINT "fk_role_permissions_permission" FOREIGN KEY ("permission_id") REFERENCES "permissions"("id") ON DELETE CASCADE
);

CREATE TABLE "user_roles" (
  "user_id" UUID NOT NULL,
  "role_id" UUID NOT NULL,
  "assigned_by" UUID,
  "assigned_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT "pk_user_roles" PRIMARY KEY ("user_id", "role_id"),
  CONSTRAINT "fk_user_roles_user" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE,
  CONSTRAINT "fk_user_roles_role" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE RESTRICT,
  CONSTRAINT "fk_user_roles_assigner" FOREIGN KEY ("assigned_by") REFERENCES "users"("id") ON DELETE SET NULL
);

CREATE INDEX "idx_user_roles_role_id" ON "user_roles" ("role_id");

-- Attach wishlist_items.user_id FK to users(id)
ALTER TABLE "wishlist_items"
  ADD CONSTRAINT "fk_wishlist_items_user"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;
