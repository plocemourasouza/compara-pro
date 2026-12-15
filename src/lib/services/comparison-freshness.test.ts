import { beforeEach, describe, expect, it, vi } from "vitest";
import { prismaMock, resetPrismaMock } from "@/test/prisma-mock";

vi.mock("@/lib/db", () => ({ prisma: prismaMock }));

const { OptimizedProductMatcher, isComparisonFresh } = await import(
	"./optimized-product-matcher"
);

const t = (iso: string) => new Date(iso);

describe("isComparisonFresh", () => {
	const created = t("2026-12-14T12:00:00Z");

	it("é fresca quando é mais nova que a lista de fornecedor e que o vínculo", () => {
		expect(
			isComparisonFresh(
				created,
				t("2026-12-14T10:00:00Z"),
				t("2026-12-13T10:00:00Z"),
			),
		).toBe(true);
	});

	it("fica velha se uma lista de fornecedor foi processada depois", () => {
		expect(isComparisonFresh(created, t("2026-12-14T13:00:00Z"), null)).toBe(
			false,
		);
	});

	it("fica velha se um vínculo de carteira foi criado depois", () => {
		expect(isComparisonFresh(created, null, t("2026-12-14T12:00:01Z"))).toBe(
			false,
		);
	});

	it("sem listas nem vínculos, é fresca", () => {
		expect(isComparisonFresh(created, null, null)).toBe(true);
	});

	it("empate de instante recalcula (não prova que é fresca)", () => {
		expect(isComparisonFresh(created, created, null)).toBe(false);
	});
});

describe("OptimizedProductMatcher.getOrCreateCurrentComparison", () => {
	beforeEach(() => {
		resetPrismaMock();
	});

	function setupCarteira(listAt: Date | null, linkAt: Date | null) {
		prismaMock.supplierClient.findMany.mockResolvedValue([
			{ supplierCompanyId: "sup-1" },
		] as never);
		prismaMock.uploadHistory.aggregate.mockResolvedValue({
			_max: { processedAt: listAt },
		} as never);
		prismaMock.supplierClient.aggregate.mockResolvedValue({
			_max: { createdAt: linkAt },
		} as never);
	}

	it("reutiliza a comparação fresca sem criar outra", async () => {
		prismaMock.comparison.findFirst.mockResolvedValue({
			id: "cmp-old",
			createdAt: t("2026-12-14T12:00:00Z"),
		} as never);
		setupCarteira(t("2026-12-14T10:00:00Z"), t("2026-12-10T10:00:00Z"));
		const create = vi.spyOn(OptimizedProductMatcher, "createComparison");

		const result = await OptimizedProductMatcher.getOrCreateCurrentComparison(
			"up-1",
			"client-1",
		);

		expect(result).toEqual({ comparisonId: "cmp-old", reused: true });
		expect(create).not.toHaveBeenCalled();
		expect(prismaMock.comparison.create).not.toHaveBeenCalled();
		expect(prismaMock.comparison.findFirst.mock.calls[0]?.[0]).toMatchObject({
			where: { clientUploadId: "up-1", clientId: "client-1" },
			orderBy: { createdAt: "desc" },
		});
		create.mockRestore();
	});

	it("recalcula quando a comparação é velha", async () => {
		prismaMock.comparison.findFirst.mockResolvedValue({
			id: "cmp-old",
			createdAt: t("2026-12-14T12:00:00Z"),
		} as never);
		setupCarteira(t("2026-12-14T13:00:00Z"), null);
		const create = vi
			.spyOn(OptimizedProductMatcher, "createComparison")
			.mockResolvedValue({ comparisonId: "cmp-new", metrics: {} } as never);

		const result = await OptimizedProductMatcher.getOrCreateCurrentComparison(
			"up-1",
			"client-1",
		);

		expect(result).toEqual({ comparisonId: "cmp-new", reused: false });
		expect(create).toHaveBeenCalledWith("up-1", "client-1", undefined);
		create.mockRestore();
	});

	it("cria quando ainda não existe comparação", async () => {
		prismaMock.comparison.findFirst.mockResolvedValue(null as never);
		const create = vi
			.spyOn(OptimizedProductMatcher, "createComparison")
			.mockResolvedValue({ comparisonId: "cmp-new", metrics: {} } as never);

		const result = await OptimizedProductMatcher.getOrCreateCurrentComparison(
			"up-1",
			"client-1",
		);

		expect(result).toEqual({ comparisonId: "cmp-new", reused: false });
		create.mockRestore();
	});

	it("só considera listas ativas e concluídas dos fornecedores da carteira", async () => {
		prismaMock.comparison.findFirst.mockResolvedValue({
			id: "cmp-old",
			createdAt: t("2026-12-14T12:00:00Z"),
		} as never);
		setupCarteira(null, null);

		await OptimizedProductMatcher.getOrCreateCurrentComparison(
			"up-1",
			"client-1",
		);

		expect(prismaMock.uploadHistory.aggregate.mock.calls[0]?.[0]).toMatchObject(
			{
				where: {
					companyId: { in: ["sup-1"] },
					uploadType: "SUPPLIER_PRODUCTS",
					isActive: true,
					status: "COMPLETED",
				},
				_max: { processedAt: true },
			},
		);
		expect(
			prismaMock.supplierClient.aggregate.mock.calls[0]?.[0],
		).toMatchObject({
			where: { clientCompanyId: "client-1" },
			_max: { createdAt: true },
		});
	});
});
