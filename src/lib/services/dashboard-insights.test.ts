import { describe, expect, it, vi } from "vitest";
import { buildDashboardInsights, dayKey, pct } from "./dashboard-insights";

describe("pct", () => {
	it("retorna percentual com 1 casa decimal", () => {
		expect(pct(3, 4)).toBe(75);
		expect(pct(1, 3)).toBe(33.3);
	});

	it("denominador <= 0 → null (UI renderiza '—')", () => {
		expect(pct(0, 0)).toBeNull();
		expect(pct(5, 0)).toBeNull();
		expect(pct(5, -1)).toBeNull();
	});
});

describe("dayKey", () => {
	it("formata yyyy-mm-dd em UTC", () => {
		expect(dayKey(new Date("2026-06-28T15:30:00.000Z"))).toBe("2026-06-28");
	});
});

describe("buildDashboardInsights — escopo vazio (sem I/O)", () => {
	it("representante sem carteira → insights zerado", async () => {
		const out = await buildDashboardInsights({
			kind: "representative",
			supplierCompanyIds: [],
		});
		expect(out.funnel.preOrdersCreated).toBe(0);
		expect(out.gmv.approvalRatePct).toBeNull();
		expect(out.matching.matchRatePct).toBeNull();
		expect(out.leaderboards.topSuppliers).toEqual([]);
		expect(out.supplierBars).toEqual([]);
		expect(out.trend).toHaveLength(30);
	});

	it("cliente sem empresa → insights zerado", async () => {
		const out = await buildDashboardInsights({
			kind: "client",
			clientCompanyId: "",
		});
		expect(out.funnel.requirementUploads).toBe(0);
		expect(out.savings.estimatedSavings).toBe(0);
		expect(out.uploadHealth.failedRatePct).toBeNull();
		expect(out.trend).toHaveLength(30);
	});
});

describe("buildDashboardInsights — valor confirmado inclui Parcial (só itens atendidos)", () => {
	type Where = Record<string, unknown> | undefined;
	const isPartialAccepted = (where: Where) => {
		const po = where?.preOrder as { status?: string } | undefined;
		return where?.status === "ACCEPTED" && po?.status === "PARTIAL";
	};

	async function setup() {
		const { prismaMock, resetPrismaMock } = await import("@/test/prisma-mock");
		resetPrismaMock();
		vi.resetModules();
		vi.doMock("@/lib/db", () => ({ prisma: prismaMock }));
		const models = [
			"uploadHistory",
			"comparison",
			"comparisonMatch",
			"preOrder",
			"preOrderItem",
			"supplierLinkRequest",
			"company",
			"product",
			"representativeSupplier",
			"supplierClient",
			"uploadedProduct",
		] as const;
		for (const m of models) {
			const model = prismaMock[m] as unknown as Record<
				string,
				{ mockResolvedValue: (v: unknown) => void }
			>;
			model.count?.mockResolvedValue(0);
			model.findMany?.mockResolvedValue([]);
			model.groupBy?.mockResolvedValue([]);
			model.aggregate?.mockResolvedValue({ _sum: {} });
		}
		return prismaMock;
	}

	function mockConfirmed(prismaMock: Awaited<ReturnType<typeof setup>>) {
		(
			prismaMock.preOrder.aggregate as unknown as {
				mockImplementation: (f: (a: { where?: Where }) => unknown) => void;
			}
		).mockImplementation((a) =>
			Promise.resolve({
				_sum: { totalAmount: a.where?.status === "FINALIZED" ? 100 : 0 },
			}),
		);
		(
			prismaMock.preOrderItem.findMany as unknown as {
				mockImplementation: (f: (a: { where?: Where }) => unknown) => void;
			}
		).mockImplementation((a) =>
			Promise.resolve(
				isPartialAccepted(a.where)
					? [
							{
								totalPrice: 30,
								preOrder: { supplierId: "s1", clientId: "c1" },
							},
							{
								totalPrice: 20,
								preOrder: { supplierId: "s1", clientId: "c1" },
							},
						]
					: [],
			),
		);
	}

	it("admin: finalizedValue = FINALIZED + itens ACCEPTED de Parcial", async () => {
		const prismaMock = await setup();
		mockConfirmed(prismaMock);
		const { buildDashboardInsights: build } = await import(
			"./dashboard-insights"
		);
		const out = await build({ kind: "admin" });
		expect(out.gmv.finalizedValue).toBe(150);
	});

	it("cliente: finalizedValue e gasto por cliente somam o Parcial atendido", async () => {
		const prismaMock = await setup();
		mockConfirmed(prismaMock);
		const { buildDashboardInsights: build } = await import(
			"./dashboard-insights"
		);
		const out = await build({ kind: "client", clientCompanyId: "c1" });
		expect(out.gmv.finalizedValue).toBe(150);
	});

	it("representante: finalizedValue e topSuppliers somam o Parcial atendido", async () => {
		const prismaMock = await setup();
		mockConfirmed(prismaMock);
		(
			prismaMock.preOrder.groupBy as unknown as {
				mockImplementation: (
					f: (a: { by: string[]; where?: Where }) => unknown,
				) => void;
			}
		).mockImplementation((a) =>
			Promise.resolve(
				a.where?.status === "FINALIZED" && a.by[0] === "supplierId"
					? [{ supplierId: "s1", _sum: { totalAmount: 100 } }]
					: [],
			),
		);
		const { buildDashboardInsights: build } = await import(
			"./dashboard-insights"
		);
		const out = await build({
			kind: "representative",
			supplierCompanyIds: ["s1"],
		});
		expect(out.gmv.finalizedValue).toBe(150);
		expect(out.leaderboards.topSuppliers[0]?.finalizedValue).toBe(150);
	});

	it("itens NOT_FULFILLED não entram: a consulta só pede ACCEPTED", async () => {
		const prismaMock = await setup();
		mockConfirmed(prismaMock);
		const { buildDashboardInsights: build } = await import(
			"./dashboard-insights"
		);
		await build({ kind: "admin" });
		const calls = prismaMock.preOrderItem.findMany.mock.calls.map(
			(c) => c[0]?.where as Where,
		);
		expect(calls.some((w) => isPartialAccepted(w))).toBe(true);
	});
});

describe("buildDashboardInsights — taxa de aprovação conta Parcial como aprovado", () => {
	type Scope = Parameters<typeof buildDashboardInsights>[0];
	const scopes: Array<[string, Scope]> = [
		["admin", { kind: "admin" }],
		["cliente", { kind: "client", clientCompanyId: "c1" }],
		["representante", { kind: "representative", supplierCompanyIds: ["s1"] }],
	];

	it.each(scopes)("%s: (finalizado+parcial)/(+recusado)", async (_n, scope) => {
		const { prismaMock, resetPrismaMock } = await import("@/test/prisma-mock");
		resetPrismaMock();
		vi.resetModules();
		vi.doMock("@/lib/db", () => ({ prisma: prismaMock }));
		for (const m of [
			"uploadHistory",
			"comparison",
			"comparisonMatch",
			"preOrder",
			"preOrderItem",
			"supplierLinkRequest",
			"company",
			"product",
			"representativeSupplier",
			"supplierClient",
			"uploadedProduct",
		] as const) {
			const model = prismaMock[m] as unknown as Record<
				string,
				{ mockResolvedValue: (v: unknown) => void }
			>;
			model.count?.mockResolvedValue(0);
			model.findMany?.mockResolvedValue([]);
			model.groupBy?.mockResolvedValue([]);
			model.aggregate?.mockResolvedValue({ _sum: {} });
		}
		(
			prismaMock.preOrder.groupBy as unknown as {
				mockImplementation: (f: (a: { by: string[] }) => unknown) => void;
			}
		).mockImplementation((a) =>
			Promise.resolve(
				a.by[0] === "status"
					? [
							{ status: "FINALIZED", _count: { status: 1 } },
							{ status: "PARTIAL", _count: { status: 1 } },
							{ status: "REJECTED", _count: { status: 2 } },
						]
					: [],
			),
		);
		const { buildDashboardInsights: build } = await import(
			"./dashboard-insights"
		);
		const out = await build(scope);
		expect(out.gmv.approvalRatePct).toBe(50);
	});

	it.each(scopes)(
		"%s: o funil conta Parcial entre os confirmados, como os cards",
		async (_n, scope) => {
			const { build, prismaMock } = await setupInsights();
			(
				prismaMock.preOrder.groupBy as unknown as Stub<{ by: string[] }>
			).mockImplementation((a) =>
				Promise.resolve(
					a.by[0] === "status"
						? [
								{ status: "ACTIVE", _count: { status: 4 } },
								{ status: "FINALIZED", _count: { status: 1 } },
								{ status: "PARTIAL", _count: { status: 1 } },
								{ status: "REJECTED", _count: { status: 2 } },
							]
						: [],
				),
			);

			const out = await build(scope);

			expect(out.funnel.preOrdersFinalized).toBe(2);
		},
	);
});

// Modelos que os builders consultam; tudo zerado, cada teste sobrescreve o seu.
const INSIGHT_MODELS = [
	"uploadHistory",
	"comparison",
	"comparisonMatch",
	"preOrder",
	"preOrderItem",
	"supplierLinkRequest",
	"company",
	"product",
	"representativeSupplier",
	"supplierClient",
	"uploadedProduct",
] as const;

type AnyWhere = Record<string, unknown> | undefined;
type Stub<A> = { mockImplementation: (f: (a: A) => unknown) => void };

async function setupInsights() {
	const { prismaMock, resetPrismaMock } = await import("@/test/prisma-mock");
	resetPrismaMock();
	vi.resetModules();
	vi.doMock("@/lib/db", () => ({ prisma: prismaMock }));
	for (const m of INSIGHT_MODELS) {
		const model = prismaMock[m] as unknown as Record<
			string,
			{ mockResolvedValue: (v: unknown) => void }
		>;
		model.count?.mockResolvedValue(0);
		model.findMany?.mockResolvedValue([]);
		model.groupBy?.mockResolvedValue([]);
		model.aggregate?.mockResolvedValue({ _sum: {} });
	}
	(
		prismaMock.$queryRaw as unknown as {
			mockResolvedValue: (v: unknown) => void;
		}
	).mockResolvedValue([]);
	const { buildDashboardInsights: build } = await import(
		"./dashboard-insights"
	);
	return { prismaMock, build };
}

describe("buildDashboardInsights — Top representantes pelo representante do Pedido", () => {
	async function arrange() {
		const ctx = await setupInsights();
		const { prismaMock } = ctx;
		// s1 é representado por r1 e r3; só r1 fechou Pedido. r2 tem um Parcial.
		(
			prismaMock.representativeSupplier.findMany as unknown as {
				mockResolvedValue: (v: unknown) => void;
			}
		).mockResolvedValue([
			{
				representativeCompanyId: "r1",
				supplierCompanyId: "s1",
				representativeCompany: { name: "Rep Um" },
			},
			{
				representativeCompanyId: "r3",
				supplierCompanyId: "s1",
				representativeCompany: { name: "Rep Três" },
			},
		]);
		(
			prismaMock.preOrder.groupBy as unknown as Stub<{
				by: string[];
				where?: AnyWhere;
			}>
		).mockImplementation((a) => {
			if (a.where?.status !== "FINALIZED") return Promise.resolve([]);
			if (a.by[0] === "supplierId") {
				return Promise.resolve([
					{ supplierId: "s1", _sum: { totalAmount: 100 } },
				]);
			}
			if (a.by[0] === "representativeId") {
				return Promise.resolve([
					{ representativeId: "r1", _sum: { totalAmount: 100 } },
				]);
			}
			return Promise.resolve([]);
		});
		(
			prismaMock.preOrder.aggregate as unknown as Stub<{ where?: AnyWhere }>
		).mockImplementation((a) =>
			Promise.resolve({
				_sum: { totalAmount: a.where?.status === "FINALIZED" ? 100 : 0 },
			}),
		);
		(
			prismaMock.preOrderItem.findMany as unknown as Stub<{
				where?: AnyWhere;
			}>
		).mockImplementation((a) => {
			const po = a.where?.preOrder as { status?: string } | undefined;
			return Promise.resolve(
				a.where?.status === "ACCEPTED" && po?.status === "PARTIAL"
					? [
							{
								totalPrice: 30,
								preOrder: {
									supplierId: "s1",
									clientId: "c1",
									representativeId: "r1",
								},
							},
							{
								totalPrice: 20,
								preOrder: {
									supplierId: "s2",
									clientId: "c1",
									representativeId: "r2",
								},
							},
						]
					: [],
			);
		});
		(
			prismaMock.company.findMany as unknown as {
				mockResolvedValue: (v: unknown) => void;
			}
		).mockResolvedValue([
			{ id: "r1", name: "Rep Um" },
			{ id: "r2", name: "Rep Dois" },
			{ id: "c1", name: "Cliente Um" },
		]);
		return ctx;
	}

	it("credita o valor só à agência do Pedido, somando o Parcial atendido", async () => {
		const { build } = await arrange();

		const out = await build({ kind: "admin" });

		expect(out.leaderboards.topRepresentatives).toEqual([
			{ representativeId: "r1", name: "Rep Um", finalizedValue: 130 },
			{ representativeId: "r2", name: "Rep Dois", finalizedValue: 20 },
		]);
	});

	it("agência que só compartilha o fornecedor, sem Pedido, não entra no ranking", async () => {
		const { build } = await arrange();

		const out = await build({ kind: "admin" });

		const ids = out.leaderboards.topRepresentatives.map(
			(r) => r.representativeId,
		);
		expect(ids).not.toContain("r3");
		// O ranking nunca soma mais que o valor confirmado da plataforma.
		const ranked = out.leaderboards.topRepresentatives.reduce(
			(sum, r) => sum + r.finalizedValue,
			0,
		);
		expect(out.gmv.finalizedValue).toBe(150);
		expect(ranked).toBe(out.gmv.finalizedValue);
	});

	it("agrupa os Confirmados por representativeId", async () => {
		const { build, prismaMock } = await arrange();

		await build({ kind: "admin" });

		const groupBy = prismaMock.preOrder.groupBy as unknown as {
			mock: { calls: Array<[{ by: string[]; where?: AnyWhere }]> };
		};
		expect(
			groupBy.mock.calls.some(
				([a]) =>
					a.by[0] === "representativeId" && a.where?.status === "FINALIZED",
			),
		).toBe(true);
	});
});

describe("buildDashboardInsights — representante: Pedidos só da própria agência", () => {
	type PreOrderCall = [{ where?: AnyWhere }];
	type Calls = { mock: { calls: PreOrderCall[] } };

	/** Filtro de Pedido de cada consulta do builder (direto ou via item). */
	function preOrderWheres(prismaMock: {
		preOrder: Record<"count" | "groupBy" | "aggregate" | "findMany", unknown>;
		preOrderItem: Record<"count" | "findMany", unknown>;
	}): AnyWhere[] {
		const calls = (stub: unknown) => (stub as Calls).mock.calls;
		const direct = [
			...calls(prismaMock.preOrder.count),
			...calls(prismaMock.preOrder.groupBy),
			...calls(prismaMock.preOrder.aggregate),
			...calls(prismaMock.preOrder.findMany),
		].map(([args]) => args.where);
		const viaItem = [
			...calls(prismaMock.preOrderItem.count),
			...calls(prismaMock.preOrderItem.findMany),
		].flatMap(([args]) => {
			const branches = (args.where?.OR as AnyWhere[] | undefined) ?? [
				args.where,
			];
			return branches.map((branch) => branch?.preOrder as AnyWhere);
		});
		return [...direct, ...viaItem];
	}

	it("com a agência no escopo, toda consulta de Pedido filtra por representativeId", async () => {
		const { build, prismaMock } = await setupInsights();

		await build({
			kind: "representative",
			supplierCompanyIds: ["s1"],
			representativeCompanyId: "agency-1",
		});

		const wheres = preOrderWheres(prismaMock);
		expect(wheres.length).toBeGreaterThanOrEqual(12);
		for (const where of wheres) {
			expect(where).toMatchObject({ representativeId: "agency-1" });
			expect(where).not.toHaveProperty("supplierId");
		}
	});

	it("agência sem fornecedores hoje ainda vê o histórico; o portfólio fica vazio", async () => {
		const { build, prismaMock } = await setupInsights();
		(
			prismaMock.preOrder.count as unknown as {
				mockResolvedValue: (v: unknown) => void;
			}
		).mockResolvedValue(3);

		const out = await build({
			kind: "representative",
			supplierCompanyIds: [],
			representativeCompanyId: "agency-1",
		});

		expect(out.funnel.preOrdersCreated).toBe(3);
		for (const where of preOrderWheres(prismaMock)) {
			expect(where).toMatchObject({ representativeId: "agency-1" });
		}
		// Carteira, catálogo e solicitações seguem os vínculos atuais (nenhum).
		expect(prismaMock.supplierClient.findMany).toHaveBeenCalledWith(
			expect.objectContaining({
				where: {
					supplierCompanyId: { in: [] },
					representativeCompanyId: "agency-1",
				},
			}),
		);
		expect(prismaMock.product.count).toHaveBeenCalledWith({
			where: { companyId: { in: [] }, isActive: true, deletedAt: null },
		});
		expect(prismaMock.supplierLinkRequest.count).toHaveBeenCalledWith({
			where: { supplierCompanyId: { in: [] }, status: "PENDING" },
		});
	});

	it.each([
		["agência dona", "agency-x", ["client-x"]],
		["outra agência do mesmo fornecedor", "agency-y", []],
		["suporte do ADMIN", undefined, ["client-x"]],
	])(
		"carteira e demanda contam só as linhas da agência: %s",
		async (_label, representativeCompanyId, clientIds) => {
			const { build, prismaMock } = await setupInsights();
			(
				prismaMock.supplierClient.findMany as unknown as Stub<{
					where: { representativeCompanyId?: string };
				}>
			).mockImplementation((a) =>
				Promise.resolve(
					a.where.representativeCompanyId === undefined ||
						a.where.representativeCompanyId === "agency-x"
						? [{ clientCompanyId: "client-x" }]
						: [],
				),
			);

			await build({
				kind: "representative",
				supplierCompanyIds: ["s1"],
				representativeCompanyId,
			});

			expect(prismaMock.uploadHistory.count).toHaveBeenCalledWith({
				where: {
					companyId: { in: clientIds },
					uploadType: "CLIENT_REQUIREMENTS",
				},
			});
			expect(prismaMock.uploadedProduct.count).toHaveBeenCalledWith({
				where: {
					upload: {
						uploadType: "CLIENT_REQUIREMENTS",
						companyId: { in: clientIds },
					},
				},
			});
		},
	);

	const supplierReach = (supplierCompanyId: unknown) => ({
		supplierMatches: { some: { supplierCompanyId, isActive: true } },
	});

	// O par fornecedor×cliente é que pertence à agência: o mesmo comprador pode
	// ser dela por um fornecedor e de outra agência por outro.
	it.each([
		[
			"agência: só os pares da própria carteira",
			"agency-x",
			{
				OR: [
					{
						...supplierReach("s1"),
						comparison: { clientId: { in: ["client-x", "client-z"] } },
					},
					{
						...supplierReach("s2"),
						comparison: { clientId: { in: ["client-w"] } },
					},
				],
			},
		],
		[
			"suporte do ADMIN: todo match dos fornecedores",
			undefined,
			supplierReach({ in: ["s1", "s2"] }),
		],
	])(
		"comparações, tipos de match e baixa confiança — %s",
		async (_label, representativeCompanyId, reach) => {
			const { build, prismaMock } = await setupInsights();
			(
				prismaMock.supplierClient.findMany as unknown as {
					mockResolvedValue: (v: unknown) => void;
				}
			).mockResolvedValue([
				{ supplierCompanyId: "s1", clientCompanyId: "client-x" },
				{ supplierCompanyId: "s1", clientCompanyId: "client-z" },
				// client-x é desta agência só pelo s1; pelo s2 é de outra.
				{ supplierCompanyId: "s2", clientCompanyId: "client-w" },
			]);

			await build({
				kind: "representative",
				supplierCompanyIds: ["s1", "s2"],
				representativeCompanyId,
			});

			expect(prismaMock.comparison.count).toHaveBeenCalledWith({
				where: { matches: { some: reach } },
			});
			expect(prismaMock.comparisonMatch.groupBy).toHaveBeenCalledWith(
				expect.objectContaining({ where: reach }),
			);
			expect(prismaMock.comparisonMatch.count).toHaveBeenCalledWith({
				where: { ...reach, confidence: { lt: expect.any(Number) } },
			});
		},
	);

	it("agência sem carteira não conta match de ninguém", async () => {
		const { build, prismaMock } = await setupInsights();

		await build({
			kind: "representative",
			supplierCompanyIds: ["s1"],
			representativeCompanyId: "agency-x",
		});

		// OR vazio não casa com nenhuma linha.
		expect(prismaMock.comparisonMatch.count).toHaveBeenCalledWith({
			where: { OR: [], confidence: { lt: expect.any(Number) } },
		});
	});

	it("sem agência (suporte do ADMIN), os Pedidos de todas as agências entram", async () => {
		const { build, prismaMock } = await setupInsights();

		await build({ kind: "representative", supplierCompanyIds: ["s1"] });

		const wheres = preOrderWheres(prismaMock);
		expect(wheres.length).toBeGreaterThanOrEqual(12);
		for (const where of wheres) {
			expect(where).toMatchObject({ supplierId: { in: ["s1"] } });
			expect(where).not.toHaveProperty("representativeId");
		}
	});
});

describe("buildDashboardInsights — cliente: comparações contam por lista, não por rodada", () => {
	const notConvertedWhere = {
		companyId: "c1",
		uploadType: "CLIENT_REQUIREMENTS",
		comparisons: { some: {}, every: { preOrders: { none: {} } } },
	};

	async function arrange() {
		const ctx = await setupInsights();
		const { prismaMock } = ctx;
		// 26 rodadas no banco; 8 listas comparadas; 7 nunca viraram Pedido.
		(
			prismaMock.comparison.count as unknown as {
				mockResolvedValue: (v: unknown) => void;
			}
		).mockResolvedValue(26);
		(
			prismaMock.comparison.findMany as unknown as {
				mockResolvedValue: (v: unknown) => void;
			}
		).mockResolvedValue(
			Array.from({ length: 8 }, (_, i) => ({
				id: `cmp-${i}`,
				totalProducts: 1,
			})),
		);
		(
			prismaMock.uploadHistory.count as unknown as Stub<{ where?: AnyWhere }>
		).mockImplementation((a) => Promise.resolve(a.where?.comparisons ? 7 : 0));
		return ctx;
	}

	it("'Comparações sem pedido' conta listas sem nenhum Pedido em nenhuma rodada", async () => {
		const { build, prismaMock } = await arrange();

		const out = await build({ kind: "client", clientCompanyId: "c1" });

		expect(out.attention.comparisonsNotConverted).toBe(7);
		expect(prismaMock.uploadHistory.count).toHaveBeenCalledWith({
			where: notConvertedWhere,
		});
	});

	it("o funil conta uma comparação por lista", async () => {
		const { build } = await arrange();

		const out = await build({ kind: "client", clientCompanyId: "c1" });

		expect(out.funnel.comparisons).toBe(8);
	});
});

describe("buildDashboardInsights — cliente: economia estimada vem dos itens", () => {
	async function arrange() {
		const ctx = await setupInsights();
		const { prismaMock } = ctx;
		// previousTotal só existe em dado de seed: não pode entrar na conta.
		(
			prismaMock.comparison.findMany as unknown as {
				mockResolvedValue: (v: unknown) => void;
			}
		).mockResolvedValue([
			{
				id: "cmp-latest",
				totalProducts: 4,
				previousTotal: 1000,
				bestPriceTotal: 100,
			},
		]);
		// A soma é feita no banco. Os itens equivalentes seriam:
		// (10 − 8) × 5 = 10; melhor preço acima do alvo = 0;
		// sem quantidade conta 1 unidade: (5 − 4) × 1 = 1; sem melhor preço = 0.
		rawQuery(prismaMock).mockResolvedValue([{ total: 11 }]);
		return ctx;
	}

	type RawQueryMock = {
		mockResolvedValue: (v: unknown) => void;
		mock: { calls: [string[], ...unknown[]][] };
	};
	const rawQuery = (prismaMock: { $queryRaw: unknown }) =>
		prismaMock.$queryRaw as RawQueryMock;

	it("soma (preço-alvo − melhor preço) × quantidade dos itens com alvo", async () => {
		const { build } = await arrange();

		const out = await build({ kind: "client", clientCompanyId: "c1" });

		expect(out.savings.estimatedSavings).toBe(11);
	});

	it("a conta no banco é a de calcItemSavings: piso em zero, quantidade ausente = 1, só itens com alvo e melhor preço", async () => {
		const { build, prismaMock } = await arrange();

		await build({ kind: "client", clientCompanyId: "c1" });

		const [strings] = rawQuery(prismaMock).mock.calls[0] ?? [[]];
		const sql = strings.join("?").replace(/\s+/g, " ");
		expect(sql).toContain(
			'GREATEST(up."targetPrice" - cm."bestPrice", 0) * COALESCE(up."quantity", 1)',
		);
		expect(sql).toContain('up."targetPrice" IS NOT NULL');
		expect(sql).toContain('cm."bestPrice" IS NOT NULL');
		expect(sql).toContain('up."id" = cm."clientProductId"');
	});

	it("consulta só a comparação mais recente de cada lista, sem carregar os itens", async () => {
		const { build, prismaMock } = await arrange();

		await build({ kind: "client", clientCompanyId: "c1" });

		const calls = rawQuery(prismaMock).mock.calls;
		expect(calls).toHaveLength(1);
		const [strings, ids] = calls[0] ?? [[]];
		expect(strings.join("?")).toContain('cm."comparisonId" IN (?)');
		expect((ids as { values: unknown[] }).values).toEqual(["cmp-latest"]);
		expect(prismaMock.comparisonMatch.findMany).not.toHaveBeenCalled();
	});

	it("summarizeClientComparisons devolve o mesmo valor para o painel do comprador", async () => {
		await arrange();
		const { summarizeClientComparisons } = await import("./dashboard-insights");

		expect(await summarizeClientComparisons("c1")).toEqual({
			comparisons: 1,
			estimatedSavings: 11,
		});
	});

	it("sem comparação não consulta itens e devolve zero", async () => {
		const { prismaMock } = await setupInsights();
		const { summarizeClientComparisons } = await import("./dashboard-insights");

		expect(await summarizeClientComparisons("c1")).toEqual({
			comparisons: 0,
			estimatedSavings: 0,
		});
		expect(prismaMock.comparisonMatch.findMany).not.toHaveBeenCalled();
		expect(prismaMock.$queryRaw).not.toHaveBeenCalled();
	});
});
