import type { Prisma } from "@/generated/prisma";
import { lockSupplierImport } from "../supplier-import-guard";
import type { CatalogLinkProduct } from "./isthmus-parser";

const BATCH_SIZE = 500;
/** Codes per lookup: each one is a bind parameter. */
const LOOKUP_SIZE = 5000;

function batches<T>(items: T[], size = BATCH_SIZE): T[][] {
	const result: T[][] = [];
	for (let i = 0; i < items.length; i += size) {
		result.push(items.slice(i, i + size));
	}
	return result;
}

/**
 * Makes `products` the supplier's current list: matched by code, everything
 * else of the supplier ends inactive. Runs inside the caller's transaction, so
 * buyers never see a half-written list.
 *
 * `sku`, `description`, `unit` and `quantity` are not in the catalog and keep
 * the value they had.
 */
export async function saveCatalogProducts(
	tx: Prisma.TransactionClient,
	companyId: string,
	uploadId: string,
	products: CatalogLinkProduct[],
): Promise<void> {
	// (companyId, code) has no unique constraint: without this lock, two imports
	// of the same supplier at once would both create the new codes.
	await lockSupplierImport(tx, companyId);

	// A repeated code keeps its last card, as the spreadsheet import does.
	const byCode = new Map(products.map((product) => [product.code, product]));

	// All rows of one code come in the same chunk, so the order holds per code.
	const idByCode = new Map<string, string>();
	for (const codes of batches([...byCode.keys()], LOOKUP_SIZE)) {
		const existing = await tx.product.findMany({
			where: { companyId, deletedAt: null, code: { in: codes } },
			select: { id: true, code: true },
			orderBy: [{ isActive: "desc" }, { createdAt: "asc" }],
		});
		for (const { id, code } of existing) {
			if (code && !idByCode.has(code)) idByCode.set(code, id);
		}
	}

	const toCreate: CatalogLinkProduct[] = [];
	const toUpdate: (CatalogLinkProduct & { id: string })[] = [];
	for (const product of byCode.values()) {
		const id = idByCode.get(product.code);
		if (id) toUpdate.push({ id, ...product });
		else toCreate.push(product);
	}

	await tx.product.updateMany({
		where: { companyId, deletedAt: null },
		data: { isActive: false },
	});

	for (const batch of batches(toCreate)) {
		await tx.product.createMany({
			data: batch.map((product) => ({
				...product,
				companyId,
				isActive: true,
				lastUploadId: uploadId,
			})),
		});
	}

	// Each row has its own values, which updateMany cannot express. "updatedAt"
	// is set by hand (UTC, as Prisma does): comparison freshness depends on it.
	for (const batch of batches(toUpdate)) {
		await tx.$executeRaw`
			UPDATE "products" AS p SET
				"name" = d."name",
				"brand" = d."brand",
				"category" = d."category",
				"packaging" = d."packaging",
				"packQuantity" = d."packQuantity",
				"price" = d."price",
				"promoMinQuantity" = d."promoMinQuantity",
				"promoLabel" = d."promoLabel",
				"sourceUrl" = d."sourceUrl",
				"imageUrl" = d."imageUrl",
				"isActive" = true,
				"lastUploadId" = ${uploadId},
				"updatedAt" = clock_timestamp() AT TIME ZONE 'UTC'
			FROM jsonb_to_recordset(${JSON.stringify(batch)}::jsonb) AS d(
				"id" text,
				"name" text,
				"brand" text,
				"category" text,
				"packaging" text,
				"packQuantity" integer,
				"price" double precision,
				"promoMinQuantity" integer,
				"promoLabel" text,
				"sourceUrl" text,
				"imageUrl" text
			)
			WHERE p."id" = d."id" AND p."companyId" = ${companyId}
		`;
	}
}
