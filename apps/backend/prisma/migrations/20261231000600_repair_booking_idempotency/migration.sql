ALTER TABLE `repair_bookings`
    ADD COLUMN `idempotency_key` VARCHAR(128) NULL,
    ADD COLUMN `payload_hash` CHAR(64) NULL;

CREATE UNIQUE INDEX `repair_bookings_idempotency_key_key` ON `repair_bookings`(`idempotency_key`);
