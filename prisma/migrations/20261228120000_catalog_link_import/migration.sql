-- Importação de lista de preços por link de catálogo.
-- AlterTable
ALTER TABLE "products"
	ADD COLUMN IF NOT EXISTS "brand" TEXT,
	ADD COLUMN IF NOT EXISTS "imageUrl" TEXT,
	ADD COLUMN IF NOT EXISTS "packaging" TEXT,
	ADD COLUMN IF NOT EXISTS "packQuantity" INTEGER,
	ADD COLUMN IF NOT EXISTS "sourceUrl" TEXT,
	ADD COLUMN IF NOT EXISTS "promoMinQuantity" INTEGER,
	ADD COLUMN IF NOT EXISTS "promoLabel" TEXT;

-- AlterTable
ALTER TABLE "upload_history"
	ADD COLUMN IF NOT EXISTS "sourceUrl" TEXT,
	ADD COLUMN IF NOT EXISTS "validFrom" TIMESTAMP(3),
	ADD COLUMN IF NOT EXISTS "validTo" TIMESTAMP(3);
