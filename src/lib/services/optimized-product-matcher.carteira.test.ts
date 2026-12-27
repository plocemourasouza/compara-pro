import { beforeEach, describe, expect, it, vi } from "vitest";
import { prismaMock, resetPrismaMock } from "@/test/prisma-mock";

vi.mock("@/lib/db", () => ({ prisma: prismaMock }));

const { OptimizedProductMatcher } = await import("./optimized-product-matcher");

const row = (supplierCompanyId: string, representativeCompanyId: string) => ({
	supplierCompanyId,
	representativeCompanyId,
});

describe("matching: só fornecedores com agência ativa na carteira", () => {
	beforeEach(() => {
		resetPrismaMock();
		OptimizedProductMatcher.invalidateCache("all");
		prismaMock.supplierClient.findMany.mockResolvedValue([
			row("sup-on", "agency-1"),
			row("sup-off", "agency-1"),
		] as never);
		// sup-off só é representado por outra agência: a linha está obsoleta.
		prismaMock.representativeSupplier.findMany.mockResolvedValue([
			row("sup-on", "agency-1"),
			row("sup-off", "agency-2"),
		] as never);
	});

	it("não busca produtos do fornecedor cuja agência da carteira se desvinculou", async () => {
		prismaMock.uploadHistory.findFirst.mockResolvedValue({
			id: "up-1",
			products: [],
		} as never);
		prismaMock.product.findMany.mockResolvedValue([] as never);
		prismaMock.$transaction.mockImplementation((async (
			run: (tx: typeof prismaMock) => Promise<unknown>,
		) => run(prismaMock)) as never);
		prismaMock.comparison.create.mockResolvedValue({ id: "cmp-1" } as never);
		prismaMock.comparisonMatch.createManyAndReturn.mockResolvedValue(
			[] as never,
		);

		await OptimizedProductMatcher.createComparison("up-1", "buyer-a");

		expect(
			prismaMock.product.findMany.mock.calls[0]?.[0]?.where?.companyId,
		).toEqual({ in: ["sup-on"] });
	});

	function stored(linkCreatedAt: Date) {
		prismaMock.comparison.findFirst.mockResolvedValue({
			id: "cmp-old",
			createdAt: new Date("2026-12-10T00:00:00Z"),
		} as never);
		prismaMock.representativeSupplier.findMany.mockResolvedValue([
			{ ...row("sup-on", "agency-1"), createdAt: linkCreatedAt },
		] as never);
		prismaMock.uploadHistory.aggregate.mockResolvedValue({
			_max: { processedAt: null },
		} as never);
		prismaMock.supplierClient.aggregate.mockResolvedValue({
			_max: { createdAt: null },
		} as never);
		prismaMock.product.aggregate.mockResolvedValue({
			_max: { updatedAt: null },
		} as never);
		prismaMock.supplierMatch.findFirst.mockResolvedValue(null);
	}

	it("comparação guardada: oferta de fornecedor desvinculado conta como obsoleta", async () => {
		stored(new Date("2026-12-01T00:00:00Z"));

		await OptimizedProductMatcher.getOrCreateCurrentComparison(
			"up-1",
			"buyer-a",
		);

		expect(
			prismaMock.supplierMatch.findFirst.mock.calls[0]?.[0]?.where
				?.supplierCompanyId,
		).toEqual({ notIn: ["sup-on"] });
	});

	it("comparação guardada é recalculada depois que a agência volta a representar", async () => {
		stored(new Date("2026-12-11T00:00:00Z"));
		const create = vi
			.spyOn(OptimizedProductMatcher, "createComparison")
			.mockResolvedValue({ comparisonId: "cmp-new" } as never);

		await expect(
			OptimizedProductMatcher.getOrCreateCurrentComparison("up-1", "buyer-a"),
		).resolves.toEqual({ comparisonId: "cmp-new", reused: false });
		create.mockRestore();
	});
});
