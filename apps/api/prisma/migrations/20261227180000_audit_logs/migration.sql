-- =============================================================================
-- Migration: Append-only Audit Logs (audit_logs)
-- Spec: docs/database_spec.md (§10.2), docs/srs/01-customer-and-rbac.md (FR-12-08), Issue #13
-- =============================================================================

CREATE TABLE "audit_logs" (
  "id" BIGINT GENERATED ALWAYS AS IDENTITY NOT NULL,
  "actor_id" UUID,
  "actor_role" VARCHAR(50) NOT NULL,
  "action" VARCHAR(80) NOT NULL,
  "entity_type" VARCHAR(50) NOT NULL,
  "entity_id" VARCHAR(64) NOT NULL,
  "old_values" JSONB,
  "new_values" JSONB,
  "request_id" VARCHAR(64),
  "ip_address" VARCHAR(45),
  "user_agent" VARCHAR(500),
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT "pk_audit_logs" PRIMARY KEY ("id"),
  CONSTRAINT "fk_audit_logs_actor" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL
);

CREATE INDEX "idx_audit_logs_entity"
  ON "audit_logs" ("entity_type", "entity_id", "created_at" DESC);
CREATE INDEX "idx_audit_logs_actor_created"
  ON "audit_logs" ("actor_id", "created_at" DESC);
CREATE INDEX "idx_audit_logs_created"
  ON "audit_logs" ("created_at" DESC);
CREATE INDEX "idx_audit_logs_action_created"
  ON "audit_logs" ("action", "created_at" DESC);

-- Enforce append-only immutability on audit_logs (GBR-14 / REQ-14)
CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only; % is prohibited', TG_OP
    USING ERRCODE = '42501';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON "audit_logs"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_audit_log_mutation();
