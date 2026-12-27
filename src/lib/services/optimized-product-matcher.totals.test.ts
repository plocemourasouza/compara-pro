import { beforeEach, describe, expect, it, vi } from "vitest";
import { prismaMock, resetPrismaMock } from "@/test/prisma-mock";

vi.mock("@/lib/db", () => ({ prisma: prismaMock }));

const { OptimizedProductMatcher } = await import("./optimized-product-matcher");

function requested(id: string, sku: string, quantity: number | null) {
	return {
		id,
		sku,
		code: null,
		name: `Item ${sku}`,
		price: null,
		description: null,
		category: null,
		unit: "UN",
		quantity,
	};
}

function offer(sku: string, price: number) {
	return {
		id: `prod-${sku}`,
		sku,
		code: null,
		name: `Item ${sku}`,
		price,
		description: null,
		category: null,
		unit: "UN",
		quantity: 1000,
		lastUploadId: "list-1",
		company: { id: "sup-1", name: "Alfa", type: "SUPPLIER" },
	};
}

async function storedTotal(
	items: ReturnType<typeof requested>[],
	offers: ReturnType<typeof offer>[],
) {
	prismaMock.uploadHistory.findFirst.mockResolvedValue({
		id: "up-1",
		products: items,
	} as never);
	const links = [
		{ supplierCompanyId: "sup-1", representativeCompanyId: "agency-1" },
	];
	prismaMock.supplierClient.findMany.mockResolvedValue(links as never);
	prismaMock.representativeSupplier.findMany.mockResolvedValue(links as never);
	prismaMock.product.findMany.mockResolvedValue(offers as never);
	prismaMock.$transaction.mockImplementation((async (
		run: (tx: typeof prismaMock) => Promise<unknown>,
	) => run(prismaMock)) as never);
	prismaMock.comparison.create.mockResolvedValue({ id: "cmp-1" } as never);
	prismaMock.comparisonMatch.createManyAndReturn.mockResolvedValue([] as never);

	await OptimizedProductMatcher.createComparison("up-1", "buyer-a");

	return prismaMock.comparison.create.mock.calls[0]?.[0].data.bestPriceTotal;
}

describe("OptimizedProductMatcher.createComparison bestPriceTotal", () => {
	beforeEach(() => {
		resetPrismaMock();
		OptimizedProductMatcher.invalidateCache("all");
	});

	it("soma melhor preço × quantidade pedida de cada item", async () => {
		const total = await storedTotal(
			[requested("a", "PAR-M6", 500), requested("b", "CAN-AZ", 100)],
			[offer("PAR-M6", 0.5), offer("CAN-AZ", 1.25)],
		);

		expect(total).toBe(375);
	});

	it("quantidade ausente, zero ou negativa conta 1, como o Valor Total da tela", async () => {
		const total = await storedTotal(
			[
				requested("a", "A-1", null),
				requested("b", "B-2", 0),
				requested("c", "C-3", -4),
			],
			[offer("A-1", 10), offer("B-2", 20), offer("C-3", 30)],
		);

		expect(total).toBe(60);
	});

	it("item sem oferta não entra no total", async () => {
		const total = await storedTotal(
			[requested("a", "A-1", 3), requested("b", "SEM-OFERTA", 99)],
			[offer("A-1", 10)],
		);

		expect(total).toBe(30);
	});
});
