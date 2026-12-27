-- Issue #12: Verified Buyer Reviews & Notification Center
-- Spec: docs/database_spec.md (§9.1, §10.1), docs/srs/07-review-and-notification.md

-- 1. Reviews & Review Images
CREATE TABLE "reviews" (
    "id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "variant_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "variant_label_snapshot" VARCHAR(150) NOT NULL,
    "rating" SMALLINT NOT NULL,
    "comment" TEXT,
    "is_anonymous" BOOLEAN NOT NULL DEFAULT FALSE,
    "has_images" BOOLEAN NOT NULL DEFAULT FALSE,
    "edit_count" SMALLINT NOT NULL DEFAULT 0,
    "edited_at" TIMESTAMPTZ,
    "status" VARCHAR(20) NOT NULL DEFAULT 'VISIBLE',
    "moderation_reason" VARCHAR(500),
    "moderated_by" UUID,
    "moderated_at" TIMESTAMPTZ,
    "shop_reply" TEXT,
    "replied_by" UUID,
    "replied_at" TIMESTAMPTZ,
    "analysis_status" VARCHAR(20) NOT NULL DEFAULT 'PENDING_AI',
    "analyzed_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMPTZ,

    CONSTRAINT "pk_reviews" PRIMARY KEY ("id"),
    CONSTRAINT "chk_reviews_rating" CHECK ("rating" BETWEEN 1 AND 5),
    CONSTRAINT "chk_reviews_edit_count" CHECK ("edit_count" BETWEEN 0 AND 1),
    CONSTRAINT "chk_reviews_status" CHECK ("status" IN ('VISIBLE', 'HIDDEN', 'DELETED')),
    CONSTRAINT "chk_reviews_analysis_status" CHECK ("analysis_status" IN ('PENDING_AI', 'SKIPPED', 'ANALYZED'))
);

CREATE TABLE "review_images" (
    "id" UUID NOT NULL,
    "review_id" UUID NOT NULL,
    "object_key" VARCHAR(500) NOT NULL,
    "image_url" VARCHAR(500) NOT NULL,
    "sort_order" SMALLINT NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pk_review_images" PRIMARY KEY ("id"),
    CONSTRAINT "chk_review_images_sort_order" CHECK ("sort_order" BETWEEN 0 AND 4)
);

CREATE UNIQUE INDEX "uq_reviews_order_variant" ON "reviews"("order_id", "variant_id");
CREATE INDEX "idx_reviews_product_visible" ON "reviews"("product_id", "rating", "created_at" DESC) WHERE "status" = 'VISIBLE' AND "deleted_at" IS NULL;
CREATE INDEX "idx_reviews_product_has_img" ON "reviews"("product_id", "created_at" DESC) WHERE "status" = 'VISIBLE' AND "has_images" = TRUE AND "deleted_at" IS NULL;
CREATE INDEX "idx_reviews_user_created" ON "reviews"("user_id", "created_at" DESC);
CREATE INDEX "idx_reviews_pending_ai" ON "reviews"("created_at") WHERE "analysis_status" = 'PENDING_AI' AND "status" = 'VISIBLE';
CREATE INDEX "idx_review_images_review_sort" ON "review_images"("review_id", "sort_order" ASC);

ALTER TABLE "reviews"
    ADD CONSTRAINT "fk_reviews_product"
    FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "reviews"
    ADD CONSTRAINT "fk_reviews_variant"
    FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "reviews"
    ADD CONSTRAINT "fk_reviews_order"
    FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "reviews"
    ADD CONSTRAINT "fk_reviews_user"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "reviews"
    ADD CONSTRAINT "fk_reviews_moderator"
    FOREIGN KEY ("moderated_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "reviews"
    ADD CONSTRAINT "fk_reviews_replier"
    FOREIGN KEY ("replied_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "review_images"
    ADD CONSTRAINT "fk_review_images_review"
    FOREIGN KEY ("review_id") REFERENCES "reviews"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 2. Notification Center (notifications, notification_delivery_logs, notification_preferences)
CREATE TYPE "notification_delivery_status_enum" AS ENUM (
    'QUEUED',
    'PROCESSING',
    'SENT',
    'RETRYING',
    'FAILED_PERMANENT',
    'DEAD_LETTER'
);

CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "recipient_id" UUID NOT NULL,
    "event_code" VARCHAR(60) NOT NULL,
    "dedup_key" VARCHAR(200),
    "title" VARCHAR(200) NOT NULL,
    "body" TEXT NOT NULL,
    "action_url" VARCHAR(500),
    "metadata" JSONB,
    "is_read" BOOLEAN NOT NULL DEFAULT FALSE,
    "read_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pk_notifications" PRIMARY KEY ("id")
);

CREATE TABLE "notification_delivery_logs" (
    "id" BIGINT GENERATED ALWAYS AS IDENTITY NOT NULL,
    "recipient_id" UUID,
    "recipient_email" VARCHAR(255),
    "channel" VARCHAR(20) NOT NULL,
    "event_code" VARCHAR(60) NOT NULL,
    "dedup_key" VARCHAR(200),
    "priority" VARCHAR(10) NOT NULL DEFAULT 'NORMAL',
    "status" "notification_delivery_status_enum" NOT NULL DEFAULT 'QUEUED',
    "attempt_count" SMALLINT NOT NULL DEFAULT 0,
    "provider_message_id" VARCHAR(150),
    "error_message" TEXT,
    "payload" JSONB,
    "sent_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pk_notification_delivery_logs" PRIMARY KEY ("id"),
    CONSTRAINT "chk_notif_logs_channel" CHECK ("channel" IN ('EMAIL', 'IN_APP')),
    CONSTRAINT "chk_notif_logs_priority" CHECK ("priority" IN ('HIGH', 'NORMAL', 'LOW'))
);

CREATE TABLE "notification_preferences" (
    "user_id" UUID NOT NULL,
    "email_enabled" BOOLEAN NOT NULL DEFAULT TRUE,
    "in_app_enabled" BOOLEAN NOT NULL DEFAULT TRUE,
    "order_updates" BOOLEAN NOT NULL DEFAULT TRUE,
    "review_replies" BOOLEAN NOT NULL DEFAULT TRUE,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pk_notification_preferences" PRIMARY KEY ("user_id")
);

CREATE INDEX "idx_notifications_recipient_unread" ON "notifications"("recipient_id", "is_read", "created_at" DESC);
CREATE UNIQUE INDEX "uq_notifications_recipient_dedup" ON "notifications"("recipient_id", "dedup_key") WHERE "dedup_key" IS NOT NULL;
CREATE INDEX "idx_notif_logs_status_created" ON "notification_delivery_logs"("status", "created_at" DESC);
CREATE INDEX "idx_notif_logs_dlq" ON "notification_delivery_logs"("status", "created_at" DESC) WHERE "status" IN ('DEAD_LETTER', 'FAILED_PERMANENT');
CREATE UNIQUE INDEX "uq_notif_logs_channel_dedup" ON "notification_delivery_logs"("channel", "dedup_key") WHERE "dedup_key" IS NOT NULL;

ALTER TABLE "notifications"
    ADD CONSTRAINT "fk_notifications_recipient"
    FOREIGN KEY ("recipient_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "notification_delivery_logs"
    ADD CONSTRAINT "fk_notif_logs_recipient"
    FOREIGN KEY ("recipient_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "notification_preferences"
    ADD CONSTRAINT "fk_notif_prefs_user"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
