-- CreateEnum
CREATE TYPE "PreOrderItemStatus" AS ENUM ('PENDING', 'ACCEPTED', 'NOT_FULFILLED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "NotificationType" ADD VALUE 'PRE_ORDER_PARTIAL';
ALTER TYPE "NotificationType" ADD VALUE 'PRE_ORDER_CANCELLED';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "PreOrderStatus" ADD VALUE 'PARTIAL';
ALTER TYPE "PreOrderStatus" ADD VALUE 'CANCELLED';

-- AlterTable
ALTER TABLE "pre_order_items" ADD COLUMN     "notFulfilledReason" TEXT,
ADD COLUMN     "status" "PreOrderItemStatus" NOT NULL DEFAULT 'PENDING';

-- AlterTable
ALTER TABLE "pre_orders" ADD COLUMN     "cancelReason" TEXT,
ADD COLUMN     "cancelledAt" TIMESTAMP(3),
ADD COLUMN     "deliveryForecast" DATE,
ADD COLUMN     "rejectionReason" TEXT,
ADD COLUMN     "responseNote" TEXT;

-- Backfill: items of already confirmed Pedidos were fully accepted.
UPDATE "pre_order_items" AS i
SET "status" = 'ACCEPTED'
FROM "pre_orders" AS p
WHERE p."id" = i."preOrderId" AND p."status" = 'FINALIZED';
