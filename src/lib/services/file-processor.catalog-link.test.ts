import { beforeEach, describe, expect, it, vi } from "vitest";
import { prismaMock, resetPrismaMock } from "@/test/prisma-mock";
import type {
	CatalogLinkProduct,
	ParsedCatalog,
} from "./catalog-link/isthmus-parser";

vi.mock("@/lib/db", () => ({ prisma: prismaMock }));

const { FileProcessor } = await import("./file-processor");

const LINK = "https://blobs.isthmus.api.br/marketingcatalogo/a.html";
const validFrom = new Date("2026-12-21T12:00:00Z");
const validTo = new Date("2026-12-24T12:00:00Z");

function product(
	code: string,
	overrides: Partial<CatalogLinkProduct> = {},
): CatalogLinkProduct {
	return {
		code,
		name: `Produto ${code}`,
		brand: "MARCA",
		category: "CAT",
		packaging: "24X500ML",
		packQuantity: 24,
		price: 10,
		promoMinQuantity: 7,
		promoLabel: "2,92% Off",
		sourceUrl: "https://loja.example/p",
		imageUrl: "https://blobs.isthmus.api.br/i.png",
		...overrides,
	};
}

function catalog(
	products: CatalogLinkProduct[],
	skipped: ParsedCatalog["skipped"] = [],
): ParsedCatalog {
	return { title: "Geral D-Mix", validFrom, validTo, products, skipped };
}

const run = (parsed: ParsedCatalog) =>
	FileProcessor.processCatalogLink(
		parsed,
		{ url: LINK, byteLength: 2_204_392 },
		"supplier-1",
		"user-1",
	);

/** Bound values of every raw statement that is not the lock. */
function bulkUpdates() {
	return prismaMock.$executeRaw.mock.calls
		.map(([query, ...values]) => ({
			sql: (query as TemplateStringsArray).join("?"),
			values,
		}))
		.filter((call) => call.sql.includes("UPDATE"));
}

describe("FileProcessor.processCatalogLink", () => {
	beforeEach(() => {
		resetPrismaMock();
		vi.spyOn(console, "error").mockImplementation(() => {});
		prismaMock.uploadHistory.create.mockResolvedValue({ id: "up-1" } as never);
		prismaMock.uploadHistory.findFirst.mockResolvedValue(null);
		prismaMock.product.findMany.mockResolvedValue([]);
		prismaMock.$queryRaw.mockResolvedValue([{ locked: true }]);
		prismaMock.$transaction.mockImplementation(((
			fn: (tx: typeof prismaMock) => unknown,
		) => fn(prismaMock)) as never);
	});

	it("records the upload with the link and its validity", async () => {
		const result = await run(catalog([product("1")]));

		expect(prismaMock.uploadHistory.create).toHaveBeenCalledWith({
			data: {
				companyId: "supplier-1",
				uploadedById: "user-1",
				fileName: "Geral D-Mix",
				fileSize: 2_204_392,
				uploadType: "SUPPLIER_PRODUCTS",
				status: "PROCESSING",
				totalRows: 1,
				processedRows: 0,
				errorRows: 0,
				sourceUrl: LINK,
				validFrom,
				validTo,
			},
		});
		expect(result).toEqual({
			uploadId: "up-1",
			totalRows: 1,
			processedRows: 1,
			errorRows: 0,
			errors: [],
			priceChangeIndicator: "FIRST_UPLOAD",
		});
	});

	it("creates new codes and updates known ones, scoped to the supplier", async () => {
		prismaMock.product.findMany.mockResolvedValue([
			{ id: "p-1", code: "1" },
		] as never);

		await run(catalog([product("1", { price: 12 }), product("2")]));

		expect(prismaMock.product.findMany).toHaveBeenCalledTimes(1);
		expect(prismaMock.product.findMany).toHaveBeenCalledWith(
			expect.objectContaining({
				where: {
					companyId: "supplier-1",
					deletedAt: null,
					code: { in: ["1", "2"] },
				},
			}),
		);
		expect(prismaMock.product.createMany).toHaveBeenCalledTimes(1);
		expect(prismaMock.product.createMany).toHaveBeenCalledWith({
			data: [
				{
					...product("2"),
					companyId: "supplier-1",
					isActive: true,
					lastUploadId: "up-1",
				},
			],
		});
		const [update, ...others] = bulkUpdates();
		expect(others).toEqual([]);
		expect(update?.values).toContain("supplier-1");
		expect(update?.values).toContain("up-1");
		const rows = JSON.parse(
			String(update?.values.find((v) => String(v).startsWith("["))),
		);
		expect(rows).toEqual([{ id: "p-1", ...product("1", { price: 12 }) }]);
	});

	it("deactivates the previous catalog before writing, and previous uploads", async () => {
		await run(catalog([product("1")]));

		expect(prismaMock.product.updateMany).toHaveBeenCalledWith({
			where: { companyId: "supplier-1", deletedAt: null },
			data: { isActive: false },
		});
		const reset = prismaMock.product.updateMany.mock.invocationCallOrder[0];
		const write = prismaMock.product.createMany.mock.invocationCallOrder[0];
		expect(reset).toBeLessThan(write ?? 0);
		expect(prismaMock.uploadHistory.updateMany).toHaveBeenCalledWith({
			where: {
				companyId: "supplier-1",
				uploadType: "SUPPLIER_PRODUCTS",
				id: { not: "up-1" },
			},
			data: { isActive: false },
		});
		expect(prismaMock.uploadHistory.update).toHaveBeenLastCalledWith({
			where: { id: "up-1" },
			data: expect.objectContaining({
				status: "COMPLETED",
				isActive: true,
				processedRows: 1,
				errorRows: 0,
				priceChangeIndicator: "FIRST_UPLOAD",
				processedAt: expect.any(Date),
			}),
		});
	});

	it("writes thousands of rows in a handful of statements", async () => {
		const products = Array.from({ length: 2260 }, (_, i) => product(`${i}`));
		prismaMock.product.findMany.mockResolvedValue(
			products.slice(0, 1200).map((p) => ({
				id: `p-${p.code}`,
				code: p.code,
			})) as never,
		);

		const result = await run(catalog(products));

		expect(result.processedRows).toBe(2260);
		expect(bulkUpdates()).toHaveLength(3);
		expect(prismaMock.product.createMany).toHaveBeenCalledTimes(3);
		expect(prismaMock.product.update).not.toHaveBeenCalled();
		expect(prismaMock.product.create).not.toHaveBeenCalled();
	});

	it("a repeated code is written once, last card wins", async () => {
		const result = await run(
			catalog([product("1", { price: 10 }), product("1", { price: 11 })]),
		);

		expect(result.processedRows).toBe(2);
		const data = prismaMock.product.createMany.mock.calls[0]?.[0]?.data;
		expect(data).toEqual([expect.objectContaining({ code: "1", price: 11 })]);
	});

	it("reports skipped cards as row errors", async () => {
		const result = await run(
			catalog([product("1")], [{ index: 2, reason: "Produto sem código" }]),
		);

		expect(result).toMatchObject({
			totalRows: 2,
			processedRows: 1,
			errorRows: 1,
			errors: [{ row: 2, message: "Produto sem código" }],
		});
	});

	it("refuses an empty catalog without touching the supplier's list", async () => {
		await expect(run(catalog([]))).rejects.toMatchObject({
			code: "NOT_RECOGNIZED",
		});
		expect(prismaMock.uploadHistory.create).not.toHaveBeenCalled();
		expect(prismaMock.product.updateMany).not.toHaveBeenCalled();
	});

	it("a failed write marks the upload FAILED and rejects", async () => {
		prismaMock.$transaction.mockRejectedValue(new Error("db down"));

		await expect(run(catalog([product("1")]))).rejects.toThrow("db down");
		expect(prismaMock.uploadHistory.update).toHaveBeenCalledTimes(1);
		expect(prismaMock.uploadHistory.update).toHaveBeenCalledWith({
			where: { id: "up-1" },
			data: { status: "FAILED", processedAt: expect.any(Date) },
		});
	});
});
