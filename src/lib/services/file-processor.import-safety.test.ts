import { beforeEach, describe, expect, it, vi } from "vitest";
import { prismaMock, resetPrismaMock } from "@/test/prisma-mock";
import type {
	CatalogLinkProduct,
	ParsedCatalog,
} from "./catalog-link/isthmus-parser";

vi.mock("@/lib/db", () => ({ prisma: prismaMock }));

const { FileProcessor } = await import("./file-processor");

const BUSY = {
	status: 409,
	message:
		"Já existe uma importação em andamento para este fornecedor. Aguarde e tente novamente.",
};

const product = (code: string): CatalogLinkProduct => ({
	code,
	name: `Produto ${code}`,
	brand: null,
	category: null,
	packaging: null,
	packQuantity: null,
	price: 10,
	promoMinQuantity: null,
	promoLabel: null,
	sourceUrl: null,
	imageUrl: null,
});

const runLink = (
	products: CatalogLinkProduct[],
	skipped: ParsedCatalog["skipped"] = [],
) =>
	FileProcessor.processCatalogLink(
		{
			title: "Lista",
			validFrom: null,
			validTo: null,
			products,
			skipped,
		},
		{ url: "https://blobs.isthmus.api.br/a.html", byteLength: 1 },
		"supplier-1",
		"user-1",
	);

const runFile = (
	type: "SUPPLIER_PRODUCTS" | "CLIENT_REQUIREMENTS",
	content = "code,name,price\n1,Cafe,10\n",
) =>
	FileProcessor.processFile(
		new File([content], "lista.csv", { type: "text/csv" }),
		type,
		"supplier-1",
		"user-1",
	);

const runningImport = () =>
	prismaMock.uploadHistory.findFirst.mockImplementation((async (args: {
		where: { status: string };
	}) =>
		args.where.status === "PROCESSING" ? { id: "other" } : null) as never);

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

describe("spreadsheet import over a link-imported product", () => {
	it("clears the promotion and keeps photo, brand, pack and page", async () => {
		prismaMock.product.findFirst.mockResolvedValue({ id: "p-1" } as never);

		await runFile("SUPPLIER_PRODUCTS");

		const data = prismaMock.product.update.mock.calls[0]?.[0]?.data;
		expect(data).toMatchObject({
			price: 10,
			promoMinQuantity: null,
			promoLabel: null,
		});
		for (const kept of [
			"imageUrl",
			"brand",
			"packaging",
			"packQuantity",
			"sourceUrl",
		]) {
			expect(data).not.toHaveProperty(kept);
		}
	});
});

describe("size limits", () => {
	it("returns at most 200 row errors and counts them all", async () => {
		const skipped = Array.from({ length: 250 }, (_, i) => ({
			index: i + 1,
			reason: "Produto sem código",
		}));

		const result = await runLink([product("1")], skipped);

		expect(result.errorRows).toBe(250);
		expect(result.errors).toHaveLength(200);
	});

	it("looks existing codes up in chunks of 5,000", async () => {
		const products = Array.from({ length: 12_000 }, (_, i) => product(`${i}`));

		await runLink(products);

		const sizes = prismaMock.product.findMany.mock.calls.map(
			([args]) =>
				(args?.where?.code as { in: string[] } | undefined)?.in.length,
		);
		expect(sizes).toEqual([5000, 5000, 2000]);
	});
});

describe("one import per supplier at a time", () => {
	it("link: a held lock → 409, nothing written, history row FAILED", async () => {
		prismaMock.$queryRaw.mockResolvedValue([{ locked: false }]);

		await expect(runLink([product("1")])).rejects.toMatchObject(BUSY);

		const sql = prismaMock.$queryRaw.mock.calls[0]?.[0] as TemplateStringsArray;
		expect(sql.join("?")).toContain("pg_try_advisory_xact_lock(hashtext(?))");
		expect(prismaMock.product.updateMany).not.toHaveBeenCalled();
		expect(prismaMock.product.createMany).not.toHaveBeenCalled();
		expect(prismaMock.uploadHistory.update).toHaveBeenCalledWith({
			where: { id: "up-1" },
			data: { status: "FAILED", processedAt: expect.any(Date) },
		});
	});

	it.each([
		["link", () => runLink([product("1")])],
		["spreadsheet", () => runFile("SUPPLIER_PRODUCTS")],
	])(
		"%s: another recent PROCESSING upload → 409 and FAILED",
		async (_, run) => {
			vi.useFakeTimers({
				toFake: ["Date"],
				now: new Date("2026-12-28T12:00:00Z"),
			});
			runningImport();

			await expect(run()).rejects.toMatchObject(BUSY);
			vi.useRealTimers();

			expect(prismaMock.uploadHistory.findFirst).toHaveBeenCalledWith({
				where: {
					companyId: "supplier-1",
					uploadType: "SUPPLIER_PRODUCTS",
					status: "PROCESSING",
					id: { not: "up-1" },
					uploadedAt: { gte: new Date("2026-12-28T11:50:00Z") },
				},
				select: { id: true },
			});
			expect(prismaMock.product.updateMany).not.toHaveBeenCalled();
			expect(prismaMock.uploadHistory.update).toHaveBeenCalledTimes(1);
			expect(prismaMock.uploadHistory.update).toHaveBeenCalledWith({
				where: { id: "up-1" },
				data: { status: "FAILED", processedAt: expect.any(Date) },
			});
		},
	);

	it("a buyer's requirements upload is not blocked", async () => {
		runningImport();
		await expect(runFile("CLIENT_REQUIREMENTS")).resolves.toMatchObject({
			uploadId: "up-1",
		});
	});

	it("a supplier file that fails does not stay PROCESSING and block the retry", async () => {
		prismaMock.product.updateMany.mockRejectedValue(new Error("db down"));

		await expect(runFile("SUPPLIER_PRODUCTS")).rejects.toThrow(
			"Failed to process file",
		);

		expect(prismaMock.uploadHistory.update).toHaveBeenLastCalledWith({
			where: { id: "up-1" },
			data: { status: "FAILED", processedAt: expect.any(Date) },
		});
	});
});
