-- CreateTable
CREATE TABLE `repair_bookings` (
    `id` VARCHAR(191) NOT NULL,
    `booking_reference` VARCHAR(32) NOT NULL,
    `customer_user_id` VARCHAR(191) NULL,
    `customer_name` VARCHAR(100) NOT NULL,
    `phone_number` VARCHAR(10) NOT NULL,
    `device_brand` VARCHAR(80) NOT NULL,
    `device_model` VARCHAR(120) NOT NULL,
    `repair_issue` VARCHAR(150) NOT NULL,
    `issue_description` TEXT NULL,
    `customer_address` TEXT NOT NULL,
    `preferred_appointment_date` DATE NOT NULL,
    `preferred_appointment_time` VARCHAR(5) NOT NULL,
    `status` ENUM('PENDING', 'CONFIRMED', 'TECHNICIAN_ASSIGNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'REJECTED') NOT NULL DEFAULT 'PENDING',
    `admin_notes` TEXT NULL,
    `assignee_id` VARCHAR(191) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `repair_bookings_booking_reference_key`(`booking_reference`),
    INDEX `repair_bookings_status_created_at_idx`(`status`, `created_at`),
    INDEX `repair_bookings_customer_user_id_created_at_idx`(`customer_user_id`, `created_at`),
    INDEX `repair_bookings_assignee_id_status_created_at_idx`(`assignee_id`, `status`, `created_at`),
    INDEX `repair_bookings_phone_number_idx`(`phone_number`),
    INDEX `repair_bookings_preferred_appointment_date_status_idx`(`preferred_appointment_date`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `repair_bookings` ADD CONSTRAINT `repair_bookings_customer_user_id_fkey` FOREIGN KEY (`customer_user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `repair_bookings` ADD CONSTRAINT `repair_bookings_assignee_id_fkey` FOREIGN KEY (`assignee_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
