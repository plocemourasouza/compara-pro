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
});
