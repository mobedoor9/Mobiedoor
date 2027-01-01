-- CreateEnum
CREATE TYPE "RepairBookingStatus" AS ENUM (
    'PENDING',
    'CONFIRMED',
    'TECHNICIAN_ASSIGNED',
    'IN_PROGRESS',
    'COMPLETED',
    'CANCELLED',
    'REJECTED'
);

-- CreateTable
CREATE TABLE "repair_bookings" (
    "id" TEXT NOT NULL,
    "booking_reference" VARCHAR(32) NOT NULL,
    "customer_user_id" TEXT,
    "customer_name" VARCHAR(100) NOT NULL,
    "phone_number" VARCHAR(10) NOT NULL,
    "device_brand" VARCHAR(80) NOT NULL,
    "device_model" VARCHAR(120) NOT NULL,
    "repair_issue" VARCHAR(150) NOT NULL,
    "issue_description" TEXT,
    "customer_address" TEXT NOT NULL,
    "preferred_appointment_date" DATE NOT NULL,
    "preferred_appointment_time" VARCHAR(5) NOT NULL,
    "status" "RepairBookingStatus" NOT NULL DEFAULT 'PENDING',
    "admin_notes" TEXT,
    "assignee_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "repair_bookings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "repair_bookings_booking_reference_key" ON "repair_bookings"("booking_reference");
CREATE INDEX "repair_bookings_status_created_at_idx" ON "repair_bookings"("status", "created_at");
CREATE INDEX "repair_bookings_customer_user_id_created_at_idx" ON "repair_bookings"("customer_user_id", "created_at");
CREATE INDEX "repair_bookings_assignee_id_status_created_at_idx" ON "repair_bookings"("assignee_id", "status", "created_at");
CREATE INDEX "repair_bookings_phone_number_idx" ON "repair_bookings"("phone_number");
CREATE INDEX "repair_bookings_preferred_appointment_date_status_idx" ON "repair_bookings"("preferred_appointment_date", "status");

-- AddForeignKey
ALTER TABLE "repair_bookings"
    ADD CONSTRAINT "repair_bookings_customer_user_id_fkey"
    FOREIGN KEY ("customer_user_id") REFERENCES "users"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "repair_bookings"
    ADD CONSTRAINT "repair_bookings_assignee_id_fkey"
    FOREIGN KEY ("assignee_id") REFERENCES "users"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
