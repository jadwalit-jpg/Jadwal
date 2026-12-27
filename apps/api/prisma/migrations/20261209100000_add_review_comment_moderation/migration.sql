-- Review comments with admin approval.
-- Additive only: new nullable columns and one index. No existing column or row
-- is modified; every review today keeps its stars and has no comment state.

-- AlterTable
ALTER TABLE "reviews" ADD COLUMN "commentStatus" TEXT;
ALTER TABLE "reviews" ADD COLUMN "commentModeratedAt" TIMESTAMP(3);
ALTER TABLE "reviews" ADD COLUMN "commentModeratedById" TEXT;

-- CreateIndex
CREATE INDEX "reviews_commentStatus_idx" ON "reviews"("commentStatus");
