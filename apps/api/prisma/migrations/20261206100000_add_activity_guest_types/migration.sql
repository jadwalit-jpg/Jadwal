-- Guest types (kids prices): priced apart from adults on PER_PERSON listings.
-- Additive only: new nullable columns, no existing column or row is modified.
-- A listing with no guest types (every listing today) prices exactly as before.

-- AlterTable
ALTER TABLE "activities" ADD COLUMN "guestTypes" JSONB;
ALTER TABLE "activities" ADD COLUMN "adultLabel" TEXT;
ALTER TABLE "activities" ADD COLUMN "adultLabelAr" TEXT;

-- AlterTable
ALTER TABLE "activity_special_prices" ADD COLUMN "guestTypePrices" JSONB;
