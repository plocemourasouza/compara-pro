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

	it("fica velha se um produto da carteira foi editado depois", () => {
		expect(
			isComparisonFresh(created, null, null, t("2026-12-14T12:00:01Z")),
		).toBe(false);
	});

	it("continua fresca se a última edição de produto é anterior", () => {
		expect(
			isComparisonFresh(created, null, null, t("2026-12-14T11:59:59Z")),
		).toBe(true);
	});
});

describe("OptimizedProductMatcher.getOrCreateCurrentComparison", () => {
	beforeEach(() => {
		resetPrismaMock();
	});

	function setupCarteira(
		listAt: Date | null,
		linkAt: Date | null,
		opts: {
			productAt?: Date | null;
			unlinkedOffer?: boolean;
			changedOfferProduct?: boolean;
		} = {},
	) {
		const links = [
			{ supplierCompanyId: "sup-1", representativeCompanyId: "agency-1" },
		];
		prismaMock.supplierClient.findMany.mockResolvedValue(links as never);
		prismaMock.representativeSupplier.findMany.mockResolvedValue(
			links as never,
		);
		prismaMock.uploadHistory.aggregate.mockResolvedValue({
			_max: { processedAt: listAt },
		} as never);
		prismaMock.supplierClient.aggregate.mockResolvedValue({
			_max: { createdAt: linkAt },
		} as never);
		prismaMock.product.aggregate.mockResolvedValue({
			_max: { updatedAt: opts.productAt ?? null },
		} as never);
		// Duas checagens sobre as ofertas guardadas: distingue pelo filtro.
		prismaMock.supplierMatch.findFirst.mockImplementation(((args: {
			where?: { supplierProduct?: unknown };
		}) => {
			const hit = args.where?.supplierProduct
				? opts.changedOfferProduct
				: opts.unlinkedOffer;
			return Promise.resolve(hit ? { id: "sm-hit" } : null);
		}) as never);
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

	it("recalcula quando um produto da carteira foi editado depois da comparação", async () => {
		prismaMock.comparison.findFirst.mockResolvedValue({
			id: "cmp-old",
			createdAt: t("2026-12-14T12:00:00Z"),
		} as never);
		// Sem lista nova nem vínculo novo: só a edição manual do produto.
		setupCarteira(t("2026-12-14T10:00:00Z"), t("2026-12-10T10:00:00Z"), {
			productAt: t("2026-12-15T09:00:00Z"),
		});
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

	it("a edição de produto considera inativos e excluídos (desativar também invalida)", async () => {
		prismaMock.comparison.findFirst.mockResolvedValue({
			id: "cmp-old",
			createdAt: t("2026-12-14T12:00:00Z"),
		} as never);
		setupCarteira(null, null);

		await OptimizedProductMatcher.getOrCreateCurrentComparison(
			"up-1",
			"client-1",
		);

		expect(prismaMock.product.aggregate.mock.calls[0]?.[0]).toEqual({
			where: { companyId: { in: ["sup-1"] } },
			_max: { updatedAt: true },
		});
	});

	it("recalcula quando a comparação guarda oferta de fornecedor que saiu da carteira", async () => {
		prismaMock.comparison.findFirst.mockResolvedValue({
			id: "cmp-old",
			createdAt: t("2026-12-14T12:00:00Z"),
		} as never);
		// Remover vínculo não move nenhum timestamp: só a checagem de conjunto pega.
		setupCarteira(t("2026-12-14T10:00:00Z"), t("2026-12-10T10:00:00Z"), {
			unlinkedOffer: true,
		});
		const create = vi
			.spyOn(OptimizedProductMatcher, "createComparison")
			.mockResolvedValue({ comparisonId: "cmp-new", metrics: {} } as never);

		const result = await OptimizedProductMatcher.getOrCreateCurrentComparison(
			"up-1",
			"client-1",
		);

		expect(result).toEqual({ comparisonId: "cmp-new", reused: false });
		expect(prismaMock.supplierMatch.findFirst.mock.calls[0]?.[0]).toMatchObject(
			{
				where: {
					comparisonMatch: { comparisonId: "cmp-old" },
					supplierCompanyId: { notIn: ["sup-1"] },
				},
			},
		);
		create.mockRestore();
	});

	it("recalcula quando um produto ofertado foi movido para fornecedor fora da carteira", async () => {
		const createdAt = t("2026-12-14T12:00:00Z");
		prismaMock.comparison.findFirst.mockResolvedValue({
			id: "cmp-old",
			createdAt,
		} as never);
		// O produto saiu de sup-1: o agregado da carteira não o enxerga mais e a
		// oferta guardada ainda aponta para sup-1, que segue vinculado.
		setupCarteira(t("2026-12-14T10:00:00Z"), t("2026-12-10T10:00:00Z"), {
			productAt: t("2026-12-13T10:00:00Z"),
			changedOfferProduct: true,
		});
		const create = vi
			.spyOn(OptimizedProductMatcher, "createComparison")
			.mockResolvedValue({ comparisonId: "cmp-new", metrics: {} } as never);

		const result = await OptimizedProductMatcher.getOrCreateCurrentComparison(
			"up-1",
			"client-1",
		);

		expect(result).toEqual({ comparisonId: "cmp-new", reused: false });
		expect(prismaMock.supplierMatch.findFirst).toHaveBeenCalledWith({
			where: {
				comparisonMatch: { comparisonId: "cmp-old" },
				supplierProduct: { updatedAt: { gte: createdAt } },
			},
			select: { id: true },
		});
		create.mockRestore();
	});

	it("fornecedor da carteira sem oferta na comparação não invalida (subconjunto, não igualdade)", async () => {
		prismaMock.comparison.findFirst.mockResolvedValue({
			id: "cmp-old",
			createdAt: t("2026-12-14T12:00:00Z"),
		} as never);
		const links = ["sup-1", "sup-sem-oferta"].map((supplierCompanyId) => ({
			supplierCompanyId,
			representativeCompanyId: "agency-1",
		}));
		prismaMock.supplierClient.findMany.mockResolvedValue(links as never);
		prismaMock.representativeSupplier.findMany.mockResolvedValue(
			links as never,
		);
		prismaMock.uploadHistory.aggregate.mockResolvedValue({
			_max: { processedAt: t("2026-12-14T10:00:00Z") },
		} as never);
		prismaMock.supplierClient.aggregate.mockResolvedValue({
			_max: { createdAt: t("2026-12-10T10:00:00Z") },
		} as never);
		prismaMock.product.aggregate.mockResolvedValue({
			_max: { updatedAt: t("2026-12-13T10:00:00Z") },
		} as never);
		prismaMock.supplierMatch.findFirst.mockResolvedValue(null as never);
		const create = vi.spyOn(OptimizedProductMatcher, "createComparison");

		const result = await OptimizedProductMatcher.getOrCreateCurrentComparison(
			"up-1",
			"client-1",
		);

		expect(result).toEqual({ comparisonId: "cmp-old", reused: true });
		expect(create).not.toHaveBeenCalled();
		create.mockRestore();
	});
});
