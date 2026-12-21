-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('FOUNDER', 'ADMIN', 'STAFF', 'CUSTOMER');

-- CreateEnum
CREATE TYPE "ProductCondition" AS ENUM ('LIKE_NEW', 'EXCELLENT', 'GOOD', 'FAIR');

-- CreateEnum
CREATE TYPE "ProductAvailability" AS ENUM ('IN_STOCK', 'LOW_STOCK', 'OUT_OF_STOCK', 'DISCONTINUED');

-- CreateEnum
CREATE TYPE "EnquiryStatus" AS ENUM ('NEW', 'IN_PROGRESS', 'RESOLVED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "SellMobileQuestionnaireStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'RETIRED');

-- CreateEnum
CREATE TYPE "SellMobileQuoteStatus" AS ENUM ('MANUAL_ASSESSMENT_REQUIRED', 'ESTIMATE_AVAILABLE');

-- CreateEnum
CREATE TYPE "SellMobileRequestStatus" AS ENUM ('NEW', 'IN_PROGRESS', 'INSPECTION_PENDING', 'OFFERED', 'ACCEPTED', 'DECLINED', 'PURCHASED', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "SellMobileVerificationStatus" AS ENUM ('PENDING', 'VERIFIED', 'EXPIRED', 'LOCKED');

-- CreateEnum
CREATE TYPE "SellMobileMarketObservationKind" AS ENUM ('LISTING', 'COMPLETED_SALE', 'MOBIEDOOR_PURCHASE', 'MOBIEDOOR_SALE');

-- CreateEnum
CREATE TYPE "SellMobileApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "SellMobileOfferStatus" AS ENUM ('PENDING', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "SellMobilePaymentStatus" AS ENUM ('ADMIN_RECORDED', 'GATEWAY_CONFIRMED');

-- CreateEnum
CREATE TYPE "SellMobileEvidenceKind" AS ENUM ('FRONT', 'BACK', 'SCREEN', 'IMEI_LABEL', 'DAMAGE', 'OTHER');

-- CreateTable
CREATE TABLE "users" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "role" "UserRole" NOT NULL DEFAULT 'STAFF',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "initial_setup_state" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "completed_at" TIMESTAMP(3),

    CONSTRAINT "initial_setup_state_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "products" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "sku" TEXT,
    "brand" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "price_in_paise" INTEGER NOT NULL,
    "original_price_in_paise" INTEGER,
    "condition" "ProductCondition" NOT NULL,
    "category" TEXT NOT NULL,
    "stock_quantity" INTEGER NOT NULL DEFAULT 0,
    "availability" "ProductAvailability" NOT NULL DEFAULT 'OUT_OF_STOCK',
    "warranty_months" INTEGER,
    "specifications" JSONB NOT NULL,
    "image_urls" JSONB NOT NULL,
    "is_published" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trade_in_enquiries" (
    "id" TEXT NOT NULL,
    "customer_name" TEXT NOT NULL,
    "phone_number" TEXT NOT NULL,
    "email" TEXT,
    "city" TEXT NOT NULL,
    "device_brand" TEXT NOT NULL,
    "device_model" TEXT NOT NULL,
    "device_condition" TEXT NOT NULL,
    "purchase_year" INTEGER,
    "additional_description" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" "EnquiryStatus" NOT NULL DEFAULT 'NEW',
    "admin_notes" TEXT,

    CONSTRAINT "trade_in_enquiries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "partnership_enquiries" (
    "id" TEXT NOT NULL,
    "company_name" TEXT NOT NULL,
    "contact_name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone_number" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" "EnquiryStatus" NOT NULL DEFAULT 'NEW',
    "admin_notes" TEXT,

    CONSTRAINT "partnership_enquiries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contact_enquiries" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone_number" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" "EnquiryStatus" NOT NULL DEFAULT 'NEW',
    "admin_notes" TEXT,

    CONSTRAINT "contact_enquiries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "categories" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "website_settings" (
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "website_settings_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "sessions" (
    "id" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_adjustments" (
    "id" TEXT NOT NULL,
    "product_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "stock_quantity_after" INTEGER,
    "reason" VARCHAR(255) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inventory_adjustments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "activity_logs" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "action" VARCHAR(100) NOT NULL,
    "entity" VARCHAR(100) NOT NULL,
    "entity_id" TEXT,
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "activity_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_mobile_brands" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "normalized_key" VARCHAR(100) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sell_mobile_brands_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_mobile_models" (
    "id" TEXT NOT NULL,
    "brand_id" TEXT NOT NULL,
    "name" VARCHAR(150) NOT NULL,
    "normalized_key" VARCHAR(150) NOT NULL,
    "launch_date" DATE,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sell_mobile_models_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_mobile_variants" (
    "id" TEXT NOT NULL,
    "model_id" TEXT NOT NULL,
    "ram_gb" INTEGER NOT NULL,
    "storage_gb" INTEGER NOT NULL,
    "region_code" VARCHAR(8) NOT NULL DEFAULT 'IN',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sell_mobile_variants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_mobile_cities" (
    "id" TEXT NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "state" VARCHAR(100) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sell_mobile_cities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_mobile_questionnaire_versions" (
    "id" TEXT NOT NULL,
    "questionnaire_key" VARCHAR(80) NOT NULL,
    "version" INTEGER NOT NULL,
    "scope_key" VARCHAR(220) NOT NULL,
    "model_id" TEXT,
    "variant_id" TEXT,
    "status" "SellMobileQuestionnaireStatus" NOT NULL DEFAULT 'DRAFT',
    "definition" JSONB NOT NULL,
    "published_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sell_mobile_questionnaire_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_mobile_valuation_sessions" (
    "id" TEXT NOT NULL,
    "variant_id" TEXT NOT NULL,
    "city_id" TEXT NOT NULL,
    "questionnaire_version_id" TEXT NOT NULL,
    "answers" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sell_mobile_valuation_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_mobile_quotes" (
    "id" TEXT NOT NULL,
    "session_id" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "status" "SellMobileQuoteStatus" NOT NULL DEFAULT 'MANUAL_ASSESSMENT_REQUIRED',
    "estimated_resale_in_paise" INTEGER,
    "offer_low_in_paise" INTEGER,
    "offer_high_in_paise" INTEGER,
    "manual_assessment_reason" VARCHAR(120),
    "calculation_version" VARCHAR(80) NOT NULL,
    "snapshot" JSONB NOT NULL,
    "expires_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sell_mobile_quotes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_mobile_requests" (
    "id" TEXT NOT NULL,
    "quote_id" TEXT NOT NULL,
    "city_id" TEXT NOT NULL,
    "customer_name" VARCHAR(100) NOT NULL,
    "phone_number" VARCHAR(25) NOT NULL,
    "email" VARCHAR(254),
    "consent_at" TIMESTAMP(3) NOT NULL,
    "status" "SellMobileRequestStatus" NOT NULL DEFAULT 'NEW',
    "idempotency_key" VARCHAR(128) NOT NULL,
    "payload_hash" CHAR(64) NOT NULL,
    "customer_user_id" TEXT,
    "assignee_id" TEXT,
    "phone_verification_id" TEXT,
    "serviceability_pin_id" TEXT,
    "pin_code" VARCHAR(6),
    "address_line_1" VARCHAR(200),
    "address_line_2" VARCHAR(200),
    "pickup_date" DATE,
    "pickup_slot" VARCHAR(40),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sell_mobile_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_mobile_serviceability_pins" (
    "id" TEXT NOT NULL,
    "city_id" TEXT NOT NULL,
    "pin_code" VARCHAR(6) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sell_mobile_serviceability_pins_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_mobile_phone_verifications" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "phone_number" VARCHAR(25) NOT NULL,
    "code_hash" CHAR(64) NOT NULL,
    "code_salt" VARCHAR(64) NOT NULL,
    "status" "SellMobileVerificationStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "verified_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sell_mobile_phone_verifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_mobile_inspections" (
    "id" TEXT NOT NULL,
    "request_id" TEXT NOT NULL,
    "inspector_id" TEXT NOT NULL,
    "actual_answers" JSONB NOT NULL,
    "notes" TEXT,
    "repair_cost_in_paise" INTEGER NOT NULL,
    "logistics_cost_in_paise" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sell_mobile_inspections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_mobile_inspection_evidence" (
    "id" TEXT NOT NULL,
    "request_id" TEXT NOT NULL,
    "inspection_id" TEXT,
    "uploaded_by_id" TEXT NOT NULL,
    "storage_key" VARCHAR(2048) NOT NULL,
    "kind" "SellMobileEvidenceKind" NOT NULL,
    "provider" VARCHAR(40) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sell_mobile_inspection_evidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_mobile_request_offers" (
    "id" TEXT NOT NULL,
    "request_id" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "created_by_id" TEXT NOT NULL,
    "status" "SellMobileOfferStatus" NOT NULL DEFAULT 'PENDING',
    "estimated_resale_in_paise" INTEGER NOT NULL,
    "amount_in_paise" INTEGER NOT NULL,
    "pricing_snapshot" JSONB NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "responded_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sell_mobile_request_offers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_mobile_request_status_history" (
    "id" TEXT NOT NULL,
    "request_id" TEXT NOT NULL,
    "actor_id" TEXT NOT NULL,
    "from_status" "SellMobileRequestStatus",
    "to_status" "SellMobileRequestStatus" NOT NULL,
    "note" VARCHAR(500),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sell_mobile_request_status_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_mobile_handovers" (
    "id" TEXT NOT NULL,
    "request_id" TEXT NOT NULL,
    "recorded_by_id" TEXT NOT NULL,
    "imei_hash" CHAR(64) NOT NULL,
    "imei_last4" CHAR(4) NOT NULL,
    "device_received" BOOLEAN NOT NULL DEFAULT false,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sell_mobile_handovers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_mobile_payments" (
    "id" TEXT NOT NULL,
    "request_id" TEXT NOT NULL,
    "recorded_by_id" TEXT NOT NULL,
    "amount_in_paise" INTEGER NOT NULL,
    "method" VARCHAR(40) NOT NULL,
    "reference" VARCHAR(160) NOT NULL,
    "status" "SellMobilePaymentStatus" NOT NULL DEFAULT 'ADMIN_RECORDED',
    "provider" VARCHAR(80),
    "confirmed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sell_mobile_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_mobile_market_observations" (
    "id" TEXT NOT NULL,
    "variant_id" TEXT NOT NULL,
    "city_id" TEXT NOT NULL,
    "kind" "SellMobileMarketObservationKind" NOT NULL,
    "source_name" VARCHAR(150) NOT NULL,
    "source_url" VARCHAR(2048),
    "observed_at" TIMESTAMP(3) NOT NULL,
    "price_in_paise" INTEGER NOT NULL,
    "confidence" INTEGER NOT NULL,
    "transaction_reference" VARCHAR(160),
    "approval_status" "SellMobileApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "approval_reason" VARCHAR(500),
    "approved_by_id" TEXT,
    "approved_at" TIMESTAMP(3),
    "reviewed_by_id" TEXT,
    "reviewed_at" TIMESTAMP(3),
    "created_by_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sell_mobile_market_observations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_mobile_pricing_policies" (
    "id" VARCHAR(40) NOT NULL DEFAULT 'global',
    "version" INTEGER NOT NULL DEFAULT 1,
    "repair_cost_in_paise" INTEGER NOT NULL,
    "logistics_cost_in_paise" INTEGER NOT NULL,
    "business_margin_basis_points" INTEGER NOT NULL,
    "condition_adjustments" JSONB NOT NULL,
    "minimum_evidence_count" INTEGER NOT NULL,
    "minimum_confidence" INTEGER NOT NULL DEFAULT 50,
    "freshness_days" INTEGER NOT NULL,
    "approval_status" "SellMobileApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "approval_reason" VARCHAR(500),
    "approved_by_id" TEXT,
    "approved_at" TIMESTAMP(3),
    "reviewed_by_id" TEXT,
    "reviewed_at" TIMESTAMP(3),
    "created_by_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sell_mobile_pricing_policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_mobile_feature_state" (
    "key" VARCHAR(40) NOT NULL DEFAULT 'global',
    "customer_journey_enabled" BOOLEAN NOT NULL DEFAULT false,
    "numeric_valuation_enabled" BOOLEAN NOT NULL DEFAULT false,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sell_mobile_feature_state_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "products_slug_key" ON "products"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "products_sku_key" ON "products"("sku");

-- CreateIndex
CREATE INDEX "products_brand_idx" ON "products"("brand");

-- CreateIndex
CREATE INDEX "products_category_idx" ON "products"("category");

-- CreateIndex
CREATE INDEX "products_is_published_idx" ON "products"("is_published");

-- CreateIndex
CREATE INDEX "trade_in_enquiries_created_at_idx" ON "trade_in_enquiries"("created_at");

-- CreateIndex
CREATE INDEX "partnership_enquiries_created_at_idx" ON "partnership_enquiries"("created_at");

-- CreateIndex
CREATE INDEX "contact_enquiries_created_at_idx" ON "contact_enquiries"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "categories_name_key" ON "categories"("name");

-- CreateIndex
CREATE UNIQUE INDEX "sessions_token_hash_key" ON "sessions"("token_hash");

-- CreateIndex
CREATE INDEX "sessions_user_id_idx" ON "sessions"("user_id");

-- CreateIndex
CREATE INDEX "sessions_expires_at_idx" ON "sessions"("expires_at");

-- CreateIndex
CREATE INDEX "inventory_adjustments_product_id_created_at_idx" ON "inventory_adjustments"("product_id", "created_at");

-- CreateIndex
CREATE INDEX "activity_logs_created_at_idx" ON "activity_logs"("created_at");

-- CreateIndex
CREATE INDEX "activity_logs_entity_entity_id_idx" ON "activity_logs"("entity", "entity_id");

-- CreateIndex
CREATE UNIQUE INDEX "sell_mobile_brands_normalized_key_key" ON "sell_mobile_brands"("normalized_key");

-- CreateIndex
CREATE INDEX "sell_mobile_brands_is_active_name_idx" ON "sell_mobile_brands"("is_active", "name");

-- CreateIndex
CREATE INDEX "sell_mobile_models_brand_id_is_active_name_idx" ON "sell_mobile_models"("brand_id", "is_active", "name");

-- CreateIndex
CREATE UNIQUE INDEX "sell_mobile_models_brand_id_normalized_key_key" ON "sell_mobile_models"("brand_id", "normalized_key");

-- CreateIndex
CREATE INDEX "sell_mobile_variants_model_id_is_active_ram_gb_storage_gb_idx" ON "sell_mobile_variants"("model_id", "is_active", "ram_gb", "storage_gb");

-- CreateIndex
CREATE UNIQUE INDEX "sell_mobile_variants_model_id_ram_gb_storage_gb_region_code_key" ON "sell_mobile_variants"("model_id", "ram_gb", "storage_gb", "region_code");

-- CreateIndex
CREATE UNIQUE INDEX "sell_mobile_cities_code_key" ON "sell_mobile_cities"("code");

-- CreateIndex
CREATE INDEX "sell_mobile_cities_is_active_state_name_idx" ON "sell_mobile_cities"("is_active", "state", "name");

-- CreateIndex
CREATE INDEX "sell_mobile_questionnaire_versions_questionnaire_key_status_idx" ON "sell_mobile_questionnaire_versions"("questionnaire_key", "status", "version");

-- CreateIndex
CREATE INDEX "sell_mobile_questionnaire_versions_model_id_status_version_idx" ON "sell_mobile_questionnaire_versions"("model_id", "status", "version");

-- CreateIndex
CREATE INDEX "sell_mobile_questionnaire_versions_variant_id_status_versio_idx" ON "sell_mobile_questionnaire_versions"("variant_id", "status", "version");

-- CreateIndex
CREATE UNIQUE INDEX "sell_mobile_questionnaire_versions_questionnaire_key_scope__key" ON "sell_mobile_questionnaire_versions"("questionnaire_key", "scope_key", "version");

-- CreateIndex
CREATE INDEX "sell_mobile_valuation_sessions_variant_id_created_at_idx" ON "sell_mobile_valuation_sessions"("variant_id", "created_at");

-- CreateIndex
CREATE INDEX "sell_mobile_valuation_sessions_city_id_created_at_idx" ON "sell_mobile_valuation_sessions"("city_id", "created_at");

-- CreateIndex
CREATE INDEX "sell_mobile_valuation_sessions_questionnaire_version_id_cre_idx" ON "sell_mobile_valuation_sessions"("questionnaire_version_id", "created_at");

-- CreateIndex
CREATE INDEX "sell_mobile_quotes_status_created_at_idx" ON "sell_mobile_quotes"("status", "created_at");

-- CreateIndex
CREATE INDEX "sell_mobile_quotes_expires_at_idx" ON "sell_mobile_quotes"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "sell_mobile_quotes_session_id_revision_key" ON "sell_mobile_quotes"("session_id", "revision");

-- CreateIndex
CREATE UNIQUE INDEX "sell_mobile_requests_idempotency_key_key" ON "sell_mobile_requests"("idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "sell_mobile_requests_phone_verification_id_key" ON "sell_mobile_requests"("phone_verification_id");

-- CreateIndex
CREATE INDEX "sell_mobile_requests_status_created_at_idx" ON "sell_mobile_requests"("status", "created_at");

-- CreateIndex
CREATE INDEX "sell_mobile_requests_quote_id_idx" ON "sell_mobile_requests"("quote_id");

-- CreateIndex
CREATE INDEX "sell_mobile_requests_city_id_created_at_idx" ON "sell_mobile_requests"("city_id", "created_at");

-- CreateIndex
CREATE INDEX "sell_mobile_requests_customer_user_id_created_at_idx" ON "sell_mobile_requests"("customer_user_id", "created_at");

-- CreateIndex
CREATE INDEX "sell_mobile_requests_assignee_id_status_created_at_idx" ON "sell_mobile_requests"("assignee_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "sell_mobile_requests_serviceability_pin_id_idx" ON "sell_mobile_requests"("serviceability_pin_id");

-- CreateIndex
CREATE INDEX "sell_mobile_serviceability_pins_pin_code_is_active_idx" ON "sell_mobile_serviceability_pins"("pin_code", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "sell_mobile_serviceability_pins_city_id_pin_code_key" ON "sell_mobile_serviceability_pins"("city_id", "pin_code");

-- CreateIndex
CREATE INDEX "sell_mobile_phone_verifications_user_id_phone_number_status_idx" ON "sell_mobile_phone_verifications"("user_id", "phone_number", "status", "expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "sell_mobile_inspections_request_id_key" ON "sell_mobile_inspections"("request_id");

-- CreateIndex
CREATE INDEX "sell_mobile_inspection_evidence_inspection_id_created_at_idx" ON "sell_mobile_inspection_evidence"("inspection_id", "created_at");

-- CreateIndex
CREATE INDEX "sell_mobile_inspection_evidence_request_id_created_at_idx" ON "sell_mobile_inspection_evidence"("request_id", "created_at");

-- CreateIndex
CREATE INDEX "sell_mobile_request_offers_request_id_status_expires_at_idx" ON "sell_mobile_request_offers"("request_id", "status", "expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "sell_mobile_request_offers_request_id_revision_key" ON "sell_mobile_request_offers"("request_id", "revision");

-- CreateIndex
CREATE INDEX "sell_mobile_request_status_history_request_id_created_at_idx" ON "sell_mobile_request_status_history"("request_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "sell_mobile_handovers_request_id_key" ON "sell_mobile_handovers"("request_id");

-- CreateIndex
CREATE UNIQUE INDEX "sell_mobile_payments_request_id_key" ON "sell_mobile_payments"("request_id");

-- CreateIndex
CREATE INDEX "sell_mobile_payments_request_id_created_at_idx" ON "sell_mobile_payments"("request_id", "created_at");

-- CreateIndex
CREATE INDEX "sell_mobile_market_observations_variant_id_city_id_approval_idx" ON "sell_mobile_market_observations"("variant_id", "city_id", "approval_status", "observed_at");

-- CreateIndex
CREATE INDEX "sell_mobile_market_observations_kind_observed_at_idx" ON "sell_mobile_market_observations"("kind", "observed_at");

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_adjustments" ADD CONSTRAINT "inventory_adjustments_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_adjustments" ADD CONSTRAINT "inventory_adjustments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "activity_logs" ADD CONSTRAINT "activity_logs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_mobile_models" ADD CONSTRAINT "sell_mobile_models_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "sell_mobile_brands"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_mobile_variants" ADD CONSTRAINT "sell_mobile_variants_model_id_fkey" FOREIGN KEY ("model_id") REFERENCES "sell_mobile_models"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_mobile_questionnaire_versions" ADD CONSTRAINT "sell_mobile_questionnaire_versions_model_id_fkey" FOREIGN KEY ("model_id") REFERENCES "sell_mobile_models"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_mobile_questionnaire_versions" ADD CONSTRAINT "sell_mobile_questionnaire_versions_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "sell_mobile_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_mobile_valuation_sessions" ADD CONSTRAINT "sell_mobile_valuation_sessions_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "sell_mobile_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_mobile_valuation_sessions" ADD CONSTRAINT "sell_mobile_valuation_sessions_city_id_fkey" FOREIGN KEY ("city_id") REFERENCES "sell_mobile_cities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_mobile_valuation_sessions" ADD CONSTRAINT "sell_mobile_valuation_sessions_questionnaire_version_id_fkey" FOREIGN KEY ("questionnaire_version_id") REFERENCES "sell_mobile_questionnaire_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_mobile_quotes" ADD CONSTRAINT "sell_mobile_quotes_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "sell_mobile_valuation_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_mobile_requests" ADD CONSTRAINT "sell_mobile_requests_quote_id_fkey" FOREIGN KEY ("quote_id") REFERENCES "sell_mobile_quotes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_mobile_requests" ADD CONSTRAINT "sell_mobile_requests_city_id_fkey" FOREIGN KEY ("city_id") REFERENCES "sell_mobile_cities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_mobile_requests" ADD CONSTRAINT "sell_mobile_requests_customer_user_id_fkey" FOREIGN KEY ("customer_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_mobile_requests" ADD CONSTRAINT "sell_mobile_requests_assignee_id_fkey" FOREIGN KEY ("assignee_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_mobile_requests" ADD CONSTRAINT "sell_mobile_requests_phone_verification_id_fkey" FOREIGN KEY ("phone_verification_id") REFERENCES "sell_mobile_phone_verifications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_mobile_requests" ADD CONSTRAINT "sell_mobile_requests_serviceability_pin_id_fkey" FOREIGN KEY ("serviceability_pin_id") REFERENCES "sell_mobile_serviceability_pins"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_mobile_serviceability_pins" ADD CONSTRAINT "sell_mobile_serviceability_pins_city_id_fkey" FOREIGN KEY ("city_id") REFERENCES "sell_mobile_cities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_mobile_phone_verifications" ADD CONSTRAINT "sell_mobile_phone_verifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_mobile_inspections" ADD CONSTRAINT "sell_mobile_inspections_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "sell_mobile_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_mobile_inspections" ADD CONSTRAINT "sell_mobile_inspections_inspector_id_fkey" FOREIGN KEY ("inspector_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_mobile_inspection_evidence" ADD CONSTRAINT "sell_mobile_inspection_evidence_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "sell_mobile_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_mobile_inspection_evidence" ADD CONSTRAINT "sell_mobile_inspection_evidence_inspection_id_fkey" FOREIGN KEY ("inspection_id") REFERENCES "sell_mobile_inspections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_mobile_inspection_evidence" ADD CONSTRAINT "sell_mobile_inspection_evidence_uploaded_by_id_fkey" FOREIGN KEY ("uploaded_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_mobile_request_offers" ADD CONSTRAINT "sell_mobile_request_offers_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "sell_mobile_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_mobile_request_offers" ADD CONSTRAINT "sell_mobile_request_offers_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_mobile_request_status_history" ADD CONSTRAINT "sell_mobile_request_status_history_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "sell_mobile_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_mobile_request_status_history" ADD CONSTRAINT "sell_mobile_request_status_history_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_mobile_handovers" ADD CONSTRAINT "sell_mobile_handovers_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "sell_mobile_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_mobile_handovers" ADD CONSTRAINT "sell_mobile_handovers_recorded_by_id_fkey" FOREIGN KEY ("recorded_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_mobile_payments" ADD CONSTRAINT "sell_mobile_payments_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "sell_mobile_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_mobile_payments" ADD CONSTRAINT "sell_mobile_payments_recorded_by_id_fkey" FOREIGN KEY ("recorded_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_mobile_market_observations" ADD CONSTRAINT "sell_mobile_market_observations_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "sell_mobile_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_mobile_market_observations" ADD CONSTRAINT "sell_mobile_market_observations_city_id_fkey" FOREIGN KEY ("city_id") REFERENCES "sell_mobile_cities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_mobile_market_observations" ADD CONSTRAINT "sell_mobile_market_observations_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_mobile_market_observations" ADD CONSTRAINT "sell_mobile_market_observations_approved_by_id_fkey" FOREIGN KEY ("approved_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_mobile_market_observations" ADD CONSTRAINT "sell_mobile_market_observations_reviewed_by_id_fkey" FOREIGN KEY ("reviewed_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_mobile_pricing_policies" ADD CONSTRAINT "sell_mobile_pricing_policies_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_mobile_pricing_policies" ADD CONSTRAINT "sell_mobile_pricing_policies_approved_by_id_fkey" FOREIGN KEY ("approved_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_mobile_pricing_policies" ADD CONSTRAINT "sell_mobile_pricing_policies_reviewed_by_id_fkey" FOREIGN KEY ("reviewed_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

