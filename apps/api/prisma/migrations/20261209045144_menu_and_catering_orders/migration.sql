-- CreateEnum
CREATE TYPE "OrderStage" AS ENUM ('NEW', 'DEPOSIT_PAID', 'CONFIRMED', 'DELIVERED', 'CANCELLED');

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "depositMinor" INTEGER,
ADD COLUMN     "eventDate" TIMESTAMP(3),
ADD COLUMN     "fulfilment" TEXT,
ADD COLUMN     "guests" INTEGER,
ADD COLUMN     "items" JSONB,
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "postcode" TEXT,
ADD COLUMN     "stage" "OrderStage" NOT NULL DEFAULT 'NEW';

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "allergens" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "category" TEXT,
ADD COLUMN     "options" JSONB,
ADD COLUMN     "sortOrder" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "storeSettings" JSONB;
