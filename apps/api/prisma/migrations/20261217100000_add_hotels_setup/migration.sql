-- Hotels setup (PR 1 of 3): hotel listings, room types, rates, date prices,
-- room blocks, areas, and the Stays switch.
-- Additive only: two new enums, one new column on "activities" (every existing
-- row becomes 'ACTIVITY'), one new column on "platform_settings" (Stays is off),
-- and six new tables. No existing column, row, index or constraint is changed
-- or removed.

-- CreateEnum
CREATE TYPE "ListingType" AS ENUM ('ACTIVITY', 'HOTEL');

-- CreateEnum
CREATE TYPE "HotelRateKind" AS ENUM ('REFUNDABLE', 'NON_REFUNDABLE');

-- AlterTable
ALTER TABLE "activities" ADD COLUMN "listingType" "ListingType" NOT NULL DEFAULT 'ACTIVITY';

-- AlterTable
ALTER TABLE "platform_settings" ADD COLUMN "staysEnabled" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "areas" (
    "id" TEXT NOT NULL,
    "cityId" TEXT NOT NULL,
    "nameEn" VARCHAR(80) NOT NULL,
    "nameAr" VARCHAR(80) NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "areas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hotel_details" (
    "id" TEXT NOT NULL,
    "activityId" TEXT NOT NULL,
    "starRating" INTEGER,
    "amenities" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "kidsFreeUnderAge" INTEGER NOT NULL DEFAULT 0,
    "freeKidsDontCount" BOOLEAN NOT NULL DEFAULT false,
    "extraBedPrice" DECIMAL(10,2),
    "breakfastPrice" DECIMAL(10,2),
    "freeCancelHours" INTEGER NOT NULL DEFAULT 24,
    "commissionPct" DECIMAL(5,2),
    "areaId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hotel_details_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hotel_room_types" (
    "id" TEXT NOT NULL,
    "activityId" TEXT NOT NULL,
    "nameEn" VARCHAR(120) NOT NULL,
    "nameAr" VARCHAR(120) NOT NULL,
    "descriptionEn" VARCHAR(2000) NOT NULL,
    "descriptionAr" VARCHAR(2000) NOT NULL,
    "photos" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "bedType" VARCHAR(30) NOT NULL,
    "sizeSqm" INTEGER,
    "baseAdults" INTEGER NOT NULL DEFAULT 2,
    "maxAdults" INTEGER NOT NULL DEFAULT 2,
    "maxKids" INTEGER NOT NULL DEFAULT 0,
    "maxExtraBeds" INTEGER NOT NULL DEFAULT 0,
    "totalRooms" INTEGER NOT NULL,
    "minNights" INTEGER NOT NULL DEFAULT 1,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "status" "ActivityStatus" NOT NULL DEFAULT 'PENDING',
    "statusReason" VARCHAR(500),
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "hotel_room_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hotel_room_rates" (
    "id" TEXT NOT NULL,
    "roomTypeId" TEXT NOT NULL,
    "kind" "HotelRateKind" NOT NULL,
    "pricePerNight" DECIMAL(10,2) NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hotel_room_rates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hotel_room_date_prices" (
    "id" TEXT NOT NULL,
    "roomTypeId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "refundablePrice" DECIMAL(10,2),
    "nonRefundablePrice" DECIMAL(10,2),
    "minNights" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hotel_room_date_prices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hotel_room_blocks" (
    "id" TEXT NOT NULL,
    "roomTypeId" TEXT NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "rooms" INTEGER,
    "note" VARCHAR(200),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hotel_room_blocks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "areas_cityId_sortOrder_idx" ON "areas"("cityId", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "areas_cityId_nameEn_key" ON "areas"("cityId", "nameEn");

-- CreateIndex
CREATE UNIQUE INDEX "hotel_details_activityId_key" ON "hotel_details"("activityId");

-- CreateIndex
CREATE INDEX "hotel_details_areaId_idx" ON "hotel_details"("areaId");

-- CreateIndex
CREATE INDEX "hotel_room_types_activityId_deletedAt_sortOrder_idx" ON "hotel_room_types"("activityId", "deletedAt", "sortOrder");

-- CreateIndex
CREATE INDEX "hotel_room_types_status_idx" ON "hotel_room_types"("status");

-- CreateIndex
CREATE UNIQUE INDEX "hotel_room_rates_roomTypeId_kind_key" ON "hotel_room_rates"("roomTypeId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "hotel_room_date_prices_roomTypeId_date_key" ON "hotel_room_date_prices"("roomTypeId", "date");

-- CreateIndex
CREATE INDEX "hotel_room_blocks_roomTypeId_startDate_endDate_idx" ON "hotel_room_blocks"("roomTypeId", "startDate", "endDate");

-- CreateIndex
CREATE INDEX "activities_listingType_status_idx" ON "activities"("listingType", "status");

-- AddForeignKey
ALTER TABLE "areas" ADD CONSTRAINT "areas_cityId_fkey" FOREIGN KEY ("cityId") REFERENCES "cities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hotel_details" ADD CONSTRAINT "hotel_details_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "activities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hotel_details" ADD CONSTRAINT "hotel_details_areaId_fkey" FOREIGN KEY ("areaId") REFERENCES "areas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hotel_room_types" ADD CONSTRAINT "hotel_room_types_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "activities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hotel_room_rates" ADD CONSTRAINT "hotel_room_rates_roomTypeId_fkey" FOREIGN KEY ("roomTypeId") REFERENCES "hotel_room_types"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hotel_room_date_prices" ADD CONSTRAINT "hotel_room_date_prices_roomTypeId_fkey" FOREIGN KEY ("roomTypeId") REFERENCES "hotel_room_types"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hotel_room_blocks" ADD CONSTRAINT "hotel_room_blocks_roomTypeId_fkey" FOREIGN KEY ("roomTypeId") REFERENCES "hotel_room_types"("id") ON DELETE CASCADE ON UPDATE CASCADE;
