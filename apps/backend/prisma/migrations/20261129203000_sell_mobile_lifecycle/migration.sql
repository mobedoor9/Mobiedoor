-- Additive Sell Mobile request lifecycle foundation. No existing records are removed.
ALTER TABLE `sell_mobile_questionnaire_versions` ADD COLUMN `scope_key` VARCHAR(220) NULL;
ALTER TABLE `sell_mobile_questionnaire_versions` ADD COLUMN `model_id` VARCHAR(191) NULL;
ALTER TABLE `sell_mobile_questionnaire_versions` ADD COLUMN `variant_id` VARCHAR(191) NULL;

CREATE INDEX `sell_mobile_questionnaire_versions_model_id_status_version_idx`
ON `sell_mobile_questionnaire_versions` (`model_id`, `status`, `version`);

CREATE INDEX `sell_mobile_questionnaire_versions_variant_id_status_version_idx`
ON `sell_mobile_questionnaire_versions` (`variant_id`, `status`, `version`);

UPDATE `sell_mobile_questionnaire_versions` SET `scope_key` = 'global' WHERE `scope_key` IS NULL;

ALTER TABLE `sell_mobile_questionnaire_versions`
MODIFY COLUMN `scope_key` VARCHAR(220) NOT NULL;

CREATE UNIQUE INDEX `sell_mobile_questionnaire_versions_questionnaire_key_scope_k_key`
ON `sell_mobile_questionnaire_versions` (`questionnaire_key`, `scope_key`, `version`);

ALTER TABLE `sell_mobile_questionnaire_versions`
DROP INDEX `sell_mobile_questionnaire_versions_questionnaire_key_version_key`;

ALTER TABLE `sell_mobile_requests` ADD COLUMN `customer_user_id` VARCHAR(191) NULL;
ALTER TABLE `sell_mobile_requests` ADD COLUMN `assignee_id` VARCHAR(191) NULL;
ALTER TABLE `sell_mobile_requests` ADD COLUMN `phone_verification_id` VARCHAR(191) NULL;
ALTER TABLE `sell_mobile_requests` ADD COLUMN `serviceability_pin_id` VARCHAR(191) NULL;
ALTER TABLE `sell_mobile_requests` ADD COLUMN `pin_code` VARCHAR(6) NULL;
ALTER TABLE `sell_mobile_requests` ADD COLUMN `address_line_1` VARCHAR(200) NULL;
ALTER TABLE `sell_mobile_requests` ADD COLUMN `address_line_2` VARCHAR(200) NULL;
ALTER TABLE `sell_mobile_requests` ADD COLUMN `pickup_date` DATE NULL;
ALTER TABLE `sell_mobile_requests` ADD COLUMN `pickup_slot` VARCHAR(40) NULL;

CREATE UNIQUE INDEX `sell_mobile_requests_phone_verification_id_key`
ON `sell_mobile_requests` (`phone_verification_id`);

CREATE INDEX `sell_mobile_requests_customer_user_id_created_at_idx`
ON `sell_mobile_requests` (`customer_user_id`, `created_at`);

CREATE INDEX `sell_mobile_requests_assignee_id_status_created_at_idx`
ON `sell_mobile_requests` (`assignee_id`, `status`, `created_at`);

CREATE INDEX `sell_mobile_requests_serviceability_pin_id_idx`
ON `sell_mobile_requests` (`serviceability_pin_id`);

ALTER TABLE `sell_mobile_requests`
    MODIFY COLUMN `status` ENUM('NEW', 'IN_PROGRESS', 'INSPECTION_PENDING', 'OFFERED', 'ACCEPTED', 'DECLINED', 'PURCHASED', 'COMPLETED', 'CANCELLED') NOT NULL DEFAULT 'NEW';

CREATE TABLE `sell_mobile_serviceability_pins` (
    `id` VARCHAR(191) NOT NULL,
    `city_id` VARCHAR(191) NOT NULL,
    `pin_code` VARCHAR(6) NOT NULL,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    UNIQUE INDEX `sell_mobile_serviceability_pins_city_id_pin_code_key` (`city_id`, `pin_code`),
    INDEX `sell_mobile_serviceability_pins_pin_code_is_active_idx` (`pin_code`, `is_active`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `sell_mobile_phone_verifications` (
    `id` VARCHAR(191) NOT NULL,
    `user_id` VARCHAR(191) NOT NULL,
    `phone_number` VARCHAR(25) NOT NULL,
    `code_hash` CHAR(64) NOT NULL,
    `code_salt` VARCHAR(64) NOT NULL,
    `status` ENUM('PENDING', 'VERIFIED', 'EXPIRED', 'LOCKED') NOT NULL DEFAULT 'PENDING',
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `expires_at` DATETIME(3) NOT NULL,
    `verified_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX `sell_mobile_phone_verifications_user_id_phone_number_status__idx` (`user_id`, `phone_number`, `status`, `expires_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `sell_mobile_inspections` (
    `id` VARCHAR(191) NOT NULL,
    `request_id` VARCHAR(191) NOT NULL,
    `inspector_id` VARCHAR(191) NOT NULL,
    `actual_answers` JSON NOT NULL,
    `notes` TEXT NULL,
    `repair_cost_in_paise` INTEGER NOT NULL,
    `logistics_cost_in_paise` INTEGER NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    UNIQUE INDEX `sell_mobile_inspections_request_id_key` (`request_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `sell_mobile_inspection_evidence` (
    `id` VARCHAR(191) NOT NULL,
    `request_id` VARCHAR(191) NOT NULL,
    `inspection_id` VARCHAR(191) NULL,
    `uploaded_by_id` VARCHAR(191) NOT NULL,
      `storage_key` VARCHAR(2048) NOT NULL,
    `kind` ENUM('FRONT', 'BACK', 'SCREEN', 'IMEI_LABEL', 'DAMAGE', 'OTHER') NOT NULL,
      `provider` VARCHAR(40) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX `sell_mobile_inspection_evidence_inspection_id_created_at_idx` (`inspection_id`, `created_at`),
    INDEX `sell_mobile_inspection_evidence_request_id_created_at_idx` (`request_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `sell_mobile_request_offers` (
    `id` VARCHAR(191) NOT NULL,
    `request_id` VARCHAR(191) NOT NULL,
    `revision` INTEGER NOT NULL,
    `created_by_id` VARCHAR(191) NOT NULL,
    `status` ENUM('PENDING', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'SUPERSEDED') NOT NULL DEFAULT 'PENDING',
    `estimated_resale_in_paise` INTEGER NOT NULL,
    `amount_in_paise` INTEGER NOT NULL,
    `pricing_snapshot` JSON NOT NULL,
    `expires_at` DATETIME(3) NOT NULL,
    `responded_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE INDEX `sell_mobile_request_offers_request_id_revision_key` (`request_id`, `revision`),
    INDEX `sell_mobile_request_offers_request_id_status_expires_at_idx` (`request_id`, `status`, `expires_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `sell_mobile_request_status_history` (
    `id` VARCHAR(191) NOT NULL,
    `request_id` VARCHAR(191) NOT NULL,
    `actor_id` VARCHAR(191) NOT NULL,
    `from_status` ENUM('NEW', 'IN_PROGRESS', 'INSPECTION_PENDING', 'OFFERED', 'ACCEPTED', 'DECLINED', 'PURCHASED', 'COMPLETED', 'CANCELLED') NULL,
    `to_status` ENUM('NEW', 'IN_PROGRESS', 'INSPECTION_PENDING', 'OFFERED', 'ACCEPTED', 'DECLINED', 'PURCHASED', 'COMPLETED', 'CANCELLED') NOT NULL,
    `note` VARCHAR(500) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX `sell_mobile_request_status_history_request_id_created_at_idx` (`request_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `sell_mobile_handovers` (
    `id` VARCHAR(191) NOT NULL,
    `request_id` VARCHAR(191) NOT NULL,
    `recorded_by_id` VARCHAR(191) NOT NULL,
    `imei_hash` CHAR(64) NOT NULL,
    `imei_last4` CHAR(4) NOT NULL,
    `device_received` BOOLEAN NOT NULL DEFAULT false,
    `received_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE INDEX `sell_mobile_handovers_request_id_key` (`request_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `sell_mobile_payments` (
    `id` VARCHAR(191) NOT NULL,
    `request_id` VARCHAR(191) NOT NULL,
    `recorded_by_id` VARCHAR(191) NOT NULL,
    `amount_in_paise` INTEGER NOT NULL,
    `method` VARCHAR(40) NOT NULL,
    `reference` VARCHAR(160) NOT NULL,
    `status` ENUM('ADMIN_RECORDED', 'GATEWAY_CONFIRMED') NOT NULL DEFAULT 'ADMIN_RECORDED',
    `provider` VARCHAR(80) NULL,
    `confirmed_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE INDEX `sell_mobile_payments_request_id_key` (`request_id`),
    INDEX `sell_mobile_payments_request_id_created_at_idx` (`request_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `sell_mobile_market_observations` (
    `id` VARCHAR(191) NOT NULL,
    `variant_id` VARCHAR(191) NOT NULL,
    `city_id` VARCHAR(191) NOT NULL,
    `kind` ENUM('LISTING', 'COMPLETED_SALE', 'MOBIEDOOR_PURCHASE', 'MOBIEDOOR_SALE') NOT NULL,
    `source_name` VARCHAR(150) NOT NULL,
    `source_url` VARCHAR(2048) NULL,
    `observed_at` DATETIME(3) NOT NULL,
    `price_in_paise` INTEGER NOT NULL,
    `confidence` INTEGER NOT NULL,
    `transaction_reference` VARCHAR(160) NULL,
    `approval_status` ENUM('PENDING', 'APPROVED', 'REJECTED') NOT NULL DEFAULT 'PENDING',
    `approval_reason` VARCHAR(500) NULL,
    `approved_by_id` VARCHAR(191) NULL,
    `approved_at` DATETIME(3) NULL,
    `reviewed_by_id` VARCHAR(191) NULL,
    `reviewed_at` DATETIME(3) NULL,
    `created_by_id` VARCHAR(191) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX `sell_mobile_market_observations_variant_id_city_id_approval__idx` (`variant_id`, `city_id`, `approval_status`, `observed_at`),
    INDEX `sell_mobile_market_observations_kind_observed_at_idx` (`kind`, `observed_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `sell_mobile_pricing_policies` (
    `id` VARCHAR(40) NOT NULL DEFAULT 'global',
    `version` INTEGER NOT NULL DEFAULT 1,
    `repair_cost_in_paise` INTEGER NOT NULL,
    `logistics_cost_in_paise` INTEGER NOT NULL,
    `business_margin_basis_points` INTEGER NOT NULL,
    `condition_adjustments` JSON NOT NULL,
    `minimum_evidence_count` INTEGER NOT NULL,
    `minimum_confidence` INTEGER NOT NULL DEFAULT 50,
    `freshness_days` INTEGER NOT NULL,
    `approval_status` ENUM('PENDING', 'APPROVED', 'REJECTED') NOT NULL DEFAULT 'PENDING',
    `approval_reason` VARCHAR(500) NULL,
    `approved_by_id` VARCHAR(191) NULL,
    `approved_at` DATETIME(3) NULL,
    `reviewed_by_id` VARCHAR(191) NULL,
    `reviewed_at` DATETIME(3) NULL,
    `created_by_id` VARCHAR(191) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `sell_mobile_requests`
    ADD CONSTRAINT `sell_mobile_requests_customer_user_id_fkey` FOREIGN KEY (`customer_user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `sell_mobile_requests`
    ADD CONSTRAINT `sell_mobile_requests_assignee_id_fkey` FOREIGN KEY (`assignee_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `sell_mobile_requests`
    ADD CONSTRAINT `sell_mobile_requests_phone_verification_id_fkey` FOREIGN KEY (`phone_verification_id`) REFERENCES `sell_mobile_phone_verifications`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `sell_mobile_requests`
    ADD CONSTRAINT `sell_mobile_requests_serviceability_pin_id_fkey` FOREIGN KEY (`serviceability_pin_id`) REFERENCES `sell_mobile_serviceability_pins`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `sell_mobile_serviceability_pins`
    ADD CONSTRAINT `sell_mobile_serviceability_pins_city_id_fkey` FOREIGN KEY (`city_id`) REFERENCES `sell_mobile_cities`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `sell_mobile_phone_verifications`
    ADD CONSTRAINT `sell_mobile_phone_verifications_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `sell_mobile_inspections`
    ADD CONSTRAINT `sell_mobile_inspections_request_id_fkey` FOREIGN KEY (`request_id`) REFERENCES `sell_mobile_requests`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `sell_mobile_inspections`
    ADD CONSTRAINT `sell_mobile_inspections_inspector_id_fkey` FOREIGN KEY (`inspector_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `sell_mobile_inspection_evidence`
    ADD CONSTRAINT `sell_mobile_inspection_evidence_request_id_fkey` FOREIGN KEY (`request_id`) REFERENCES `sell_mobile_requests`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `sell_mobile_inspection_evidence`
    ADD CONSTRAINT `sell_mobile_inspection_evidence_inspection_id_fkey` FOREIGN KEY (`inspection_id`) REFERENCES `sell_mobile_inspections`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `sell_mobile_inspection_evidence`
    ADD CONSTRAINT `sell_mobile_inspection_evidence_uploaded_by_id_fkey` FOREIGN KEY (`uploaded_by_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `sell_mobile_request_offers`
    ADD CONSTRAINT `sell_mobile_request_offers_request_id_fkey` FOREIGN KEY (`request_id`) REFERENCES `sell_mobile_requests`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `sell_mobile_request_offers`
    ADD CONSTRAINT `sell_mobile_request_offers_created_by_id_fkey` FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `sell_mobile_request_status_history`
    ADD CONSTRAINT `sell_mobile_request_status_history_request_id_fkey` FOREIGN KEY (`request_id`) REFERENCES `sell_mobile_requests`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `sell_mobile_request_status_history`
    ADD CONSTRAINT `sell_mobile_request_status_history_actor_id_fkey` FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `sell_mobile_handovers`
    ADD CONSTRAINT `sell_mobile_handovers_request_id_fkey` FOREIGN KEY (`request_id`) REFERENCES `sell_mobile_requests`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `sell_mobile_handovers`
    ADD CONSTRAINT `sell_mobile_handovers_recorded_by_id_fkey` FOREIGN KEY (`recorded_by_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `sell_mobile_payments`
    ADD CONSTRAINT `sell_mobile_payments_request_id_fkey` FOREIGN KEY (`request_id`) REFERENCES `sell_mobile_requests`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `sell_mobile_payments`
    ADD CONSTRAINT `sell_mobile_payments_recorded_by_id_fkey` FOREIGN KEY (`recorded_by_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `sell_mobile_market_observations`
    ADD CONSTRAINT `sell_mobile_market_observations_variant_id_fkey` FOREIGN KEY (`variant_id`) REFERENCES `sell_mobile_variants`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `sell_mobile_market_observations`
    ADD CONSTRAINT `sell_mobile_market_observations_city_id_fkey` FOREIGN KEY (`city_id`) REFERENCES `sell_mobile_cities`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `sell_mobile_market_observations`
    ADD CONSTRAINT `sell_mobile_market_observations_created_by_id_fkey` FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `sell_mobile_market_observations`
    ADD CONSTRAINT `sell_mobile_market_observations_approved_by_id_fkey` FOREIGN KEY (`approved_by_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `sell_mobile_market_observations`
    ADD CONSTRAINT `sell_mobile_market_observations_reviewed_by_id_fkey` FOREIGN KEY (`reviewed_by_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `sell_mobile_pricing_policies`
    ADD CONSTRAINT `sell_mobile_pricing_policies_created_by_id_fkey` FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `sell_mobile_pricing_policies`
    ADD CONSTRAINT `sell_mobile_pricing_policies_approved_by_id_fkey` FOREIGN KEY (`approved_by_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `sell_mobile_pricing_policies`
    ADD CONSTRAINT `sell_mobile_pricing_policies_reviewed_by_id_fkey` FOREIGN KEY (`reviewed_by_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `sell_mobile_questionnaire_versions`
    ADD CONSTRAINT `sell_mobile_questionnaire_versions_model_id_fkey` FOREIGN KEY (`model_id`) REFERENCES `sell_mobile_models`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `sell_mobile_questionnaire_versions`
    ADD CONSTRAINT `sell_mobile_questionnaire_versions_variant_id_fkey` FOREIGN KEY (`variant_id`) REFERENCES `sell_mobile_variants`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
