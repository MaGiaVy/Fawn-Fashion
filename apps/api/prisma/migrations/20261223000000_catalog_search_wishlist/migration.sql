-- =============================================================================
-- Migration: Catalog (Product/Variant/SKU, Category, Brand, SizeGuide,
-- Attributes, ProductImages) + Wishlist + FTS/pg_trgm indexes
-- Spec: docs/database_spec.md (§2.1–§2.7, §4.3)
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS unaccent;

-- 2.1 categories
CREATE TABLE "categories" (
  "id" UUID NOT NULL,
  "parent_id" UUID,
  "name" VARCHAR(120) NOT NULL,
  "slug" VARCHAR(150) NOT NULL,
  "description" TEXT,
  "image_url" VARCHAR(500),
  "level" SMALLINT NOT NULL DEFAULT 0,
  "materialized_path" VARCHAR(500) NOT NULL DEFAULT '/',
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "is_active" BOOLEAN NOT NULL DEFAULT TRUE,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "deleted_at" TIMESTAMPTZ,

  CONSTRAINT "pk_categories" PRIMARY KEY ("id"),
  CONSTRAINT "fk_categories_parent" FOREIGN KEY ("parent_id") REFERENCES "categories"("id") ON DELETE RESTRICT,
  CONSTRAINT "chk_categories_level" CHECK ("level" >= 0)
);

CREATE UNIQUE INDEX "uq_categories_slug_active"
  ON "categories" ("slug") WHERE "deleted_at" IS NULL;
CREATE INDEX "idx_categories_parent_sort"
  ON "categories" ("parent_id", "sort_order") WHERE "deleted_at" IS NULL;
CREATE INDEX "idx_categories_path_pattern"
  ON "categories" ("materialized_path" text_pattern_ops) WHERE "deleted_at" IS NULL;

-- 2.2 brands
CREATE TABLE "brands" (
  "id" UUID NOT NULL,
  "name" VARCHAR(120) NOT NULL,
  "slug" VARCHAR(150) NOT NULL,
  "logo_url" VARCHAR(500),
  "is_active" BOOLEAN NOT NULL DEFAULT TRUE,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "deleted_at" TIMESTAMPTZ,

  CONSTRAINT "pk_brands" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "uq_brands_slug_active"
  ON "brands" ("slug") WHERE "deleted_at" IS NULL;
CREATE UNIQUE INDEX "uq_brands_name_active"
  ON "brands" ("name") WHERE "deleted_at" IS NULL;

-- 2.3 size_guides
CREATE TABLE "size_guides" (
  "id" UUID NOT NULL,
  "name" VARCHAR(150) NOT NULL,
  "chart_data" JSONB,
  "image_url" VARCHAR(500),
  "notes" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT "pk_size_guides" PRIMARY KEY ("id")
);

-- 2.4 products
CREATE TABLE "products" (
  "id" UUID NOT NULL,
  "category_id" UUID NOT NULL,
  "brand_id" UUID,
  "size_guide_id" UUID,
  "style_code" VARCHAR(50) NOT NULL,
  "name" VARCHAR(200) NOT NULL,
  "slug" VARCHAR(220) NOT NULL,
  "description" TEXT,
  "material" VARCHAR(150),
  "fit_style" VARCHAR(100),
  "care_instructions" TEXT,
  "video_url" VARCHAR(500),
  "base_price" BIGINT NOT NULL,
  "base_compare_at_price" BIGINT,
  "min_price" BIGINT NOT NULL DEFAULT 0,
  "max_price" BIGINT NOT NULL DEFAULT 0,
  "total_sold" INTEGER NOT NULL DEFAULT 0,
  "avg_rating" NUMERIC(3, 2) NOT NULL DEFAULT 0.00,
  "review_count" INTEGER NOT NULL DEFAULT 0,
  "status" VARCHAR(20) NOT NULL DEFAULT 'DRAFT',
  "search_text" TEXT NOT NULL DEFAULT '',
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "deleted_at" TIMESTAMPTZ,

  CONSTRAINT "pk_products" PRIMARY KEY ("id"),
  CONSTRAINT "fk_products_category" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE RESTRICT,
  CONSTRAINT "fk_products_brand" FOREIGN KEY ("brand_id") REFERENCES "brands"("id") ON DELETE SET NULL,
  CONSTRAINT "fk_products_size_guide" FOREIGN KEY ("size_guide_id") REFERENCES "size_guides"("id") ON DELETE SET NULL,
  CONSTRAINT "chk_products_base_price" CHECK ("base_price" >= 1000),
  CONSTRAINT "chk_products_compare_price" CHECK ("base_compare_at_price" IS NULL OR "base_compare_at_price" >= "base_price"),
  CONSTRAINT "chk_products_avg_rating" CHECK ("avg_rating" >= 0 AND "avg_rating" <= 5),
  CONSTRAINT "chk_products_review_count" CHECK ("review_count" >= 0),
  CONSTRAINT "chk_products_status" CHECK ("status" IN ('DRAFT', 'ACTIVE', 'HIDDEN', 'ARCHIVED'))
);

CREATE UNIQUE INDEX "uq_products_slug_active"
  ON "products" ("slug") WHERE "deleted_at" IS NULL;
CREATE UNIQUE INDEX "uq_products_style_code_active"
  ON "products" ("style_code") WHERE "deleted_at" IS NULL;
CREATE INDEX "idx_products_cat_status_created"
  ON "products" ("category_id", "status", "created_at" DESC) WHERE "deleted_at" IS NULL;
CREATE INDEX "idx_products_status_min_price"
  ON "products" ("status", "min_price") WHERE "deleted_at" IS NULL;
CREATE INDEX "idx_products_status_sold"
  ON "products" ("status", "total_sold" DESC) WHERE "deleted_at" IS NULL;
CREATE INDEX "idx_products_brand_status"
  ON "products" ("brand_id", "status") WHERE "brand_id" IS NOT NULL AND "deleted_at" IS NULL;
CREATE INDEX "idx_products_search_trgm"
  ON "products" USING GIN ("search_text" gin_trgm_ops) WHERE "status" = 'ACTIVE' AND "deleted_at" IS NULL;
CREATE INDEX "idx_products_search_fts"
  ON "products" USING GIN (to_tsvector('simple', "search_text")) WHERE "status" = 'ACTIVE' AND "deleted_at" IS NULL;

-- 2.5 attributes & attribute_values
CREATE TABLE "attributes" (
  "id" UUID NOT NULL,
  "code" VARCHAR(50) NOT NULL,
  "name" VARCHAR(100) NOT NULL,
  "display_type" VARCHAR(30) NOT NULL DEFAULT 'TEXT_PILL',
  "is_filterable" BOOLEAN NOT NULL DEFAULT TRUE,
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT "pk_attributes" PRIMARY KEY ("id"),
  CONSTRAINT "uq_attributes_code" UNIQUE ("code"),
  CONSTRAINT "chk_attributes_display_type" CHECK ("display_type" IN ('COLOR_SWATCH', 'TEXT_PILL'))
);

CREATE TABLE "attribute_values" (
  "id" UUID NOT NULL,
  "attribute_id" UUID NOT NULL,
  "value" VARCHAR(100) NOT NULL,
  "slug" VARCHAR(100) NOT NULL,
  "code" VARCHAR(20) NOT NULL,
  "hex_color" CHAR(7),
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "is_active" BOOLEAN NOT NULL DEFAULT TRUE,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT "pk_attribute_values" PRIMARY KEY ("id"),
  CONSTRAINT "fk_attribute_values_attribute" FOREIGN KEY ("attribute_id") REFERENCES "attributes"("id") ON DELETE RESTRICT,
  CONSTRAINT "uq_attribute_values_attr_slug" UNIQUE ("attribute_id", "slug")
);

CREATE INDEX "idx_attribute_values_attr_sort"
  ON "attribute_values" ("attribute_id", "sort_order");

-- 2.6 product_variants & variant_attribute_values
CREATE TABLE "product_variants" (
  "id" UUID NOT NULL,
  "product_id" UUID NOT NULL,
  "sku" VARCHAR(64) NOT NULL,
  "variant_label" VARCHAR(150) NOT NULL DEFAULT 'Mặc định',
  "attribute_signature" VARCHAR(255) NOT NULL DEFAULT 'DEFAULT',
  "price_override" BIGINT,
  "compare_at_price_override" BIGINT,
  "weight_grams" INTEGER NOT NULL DEFAULT 300,
  "is_default" BOOLEAN NOT NULL DEFAULT FALSE,
  "is_active" BOOLEAN NOT NULL DEFAULT TRUE,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "deleted_at" TIMESTAMPTZ,

  CONSTRAINT "pk_product_variants" PRIMARY KEY ("id"),
  CONSTRAINT "fk_product_variants_product" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT,
  CONSTRAINT "chk_product_variants_price" CHECK ("price_override" IS NULL OR "price_override" >= 1000),
  CONSTRAINT "chk_product_variants_weight" CHECK ("weight_grams" BETWEEN 10 AND 30000)
);

CREATE UNIQUE INDEX "uq_product_variants_sku_active"
  ON "product_variants" ("sku") WHERE "deleted_at" IS NULL;
CREATE UNIQUE INDEX "uq_product_variants_prod_sig"
  ON "product_variants" ("product_id", "attribute_signature") WHERE "deleted_at" IS NULL;
CREATE INDEX "idx_product_variants_product_active"
  ON "product_variants" ("product_id", "is_active") WHERE "deleted_at" IS NULL;
CREATE INDEX "idx_product_variants_sku_trgm"
  ON "product_variants" USING GIN ("sku" gin_trgm_ops) WHERE "deleted_at" IS NULL;

CREATE TABLE "variant_attribute_values" (
  "variant_id" UUID NOT NULL,
  "attribute_value_id" UUID NOT NULL,

  CONSTRAINT "pk_variant_attribute_values" PRIMARY KEY ("variant_id", "attribute_value_id"),
  CONSTRAINT "fk_vav_variant" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE CASCADE,
  CONSTRAINT "fk_vav_attribute_value" FOREIGN KEY ("attribute_value_id") REFERENCES "attribute_values"("id") ON DELETE RESTRICT
);

CREATE INDEX "idx_vav_attr_value_variant"
  ON "variant_attribute_values" ("attribute_value_id", "variant_id");

-- 2.7 product_images
CREATE TABLE "product_images" (
  "id" UUID NOT NULL,
  "product_id" UUID NOT NULL,
  "color_attribute_value_id" UUID,
  "object_key" VARCHAR(500) NOT NULL,
  "image_url" VARCHAR(500) NOT NULL,
  "alt_text" VARCHAR(255),
  "sort_order" SMALLINT NOT NULL DEFAULT 0,
  "is_primary" BOOLEAN NOT NULL DEFAULT FALSE,
  "width" INTEGER,
  "height" INTEGER,
  "mime_type" VARCHAR(50),
  "file_size_bytes" INTEGER,
  "is_embedding_indexed" BOOLEAN NOT NULL DEFAULT FALSE,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT "pk_product_images" PRIMARY KEY ("id"),
  CONSTRAINT "fk_product_images_product" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE,
  CONSTRAINT "fk_product_images_color" FOREIGN KEY ("color_attribute_value_id") REFERENCES "attribute_values"("id") ON DELETE SET NULL
);

CREATE INDEX "idx_product_images_product_sort"
  ON "product_images" ("product_id", "is_primary" DESC, "sort_order" ASC);
CREATE UNIQUE INDEX "uq_product_images_primary_per_product"
  ON "product_images" ("product_id") WHERE "is_primary" = TRUE;

-- 4.3 wishlist_items
CREATE TABLE "wishlist_items" (
  "user_id" UUID NOT NULL,
  "product_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT "pk_wishlist_items" PRIMARY KEY ("user_id", "product_id"),
  CONSTRAINT "fk_wishlist_items_product" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE
);

CREATE INDEX "idx_wishlist_user_created"
  ON "wishlist_items" ("user_id", "created_at" DESC);
