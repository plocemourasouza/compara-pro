/** @vitest-environment jsdom */

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DashboardInsights } from "@/components/dashboard/types";
import { preOrderStatusBadge } from "@/lib/pre-order-status";
import { render, screen } from "@/test/react";

vi.mock("@/components/dashboard/trend-chart", () => ({
	TrendChart: () => null,
}));
vi.mock("@/components/dashboard/supplier-bars", () => ({
	SupplierBars: () => null,
}));

import SupplierDashboard from "./supplier-dashboard";

const order = (id: string, status: string) => ({
	id,
	clientName: `Cliente ${id}`,
	supplierName: `Fornecedor ${id}`,
	status,
	totalAmount: 100,
	createdAt: "2026-12-10T12:00:00.000Z",
});

const metrics = {
	products: { active: 10, total: 12 },
	activeCatalog: null,
	preOrders: { pending: 1, approved: 5, rejected: 4, totalValue: 500 },
	uploads: { total: 0, failed: 0 },
	clients: 2,
	suppliers: 3,
	pendingRequests: 0,
	savings: 40,
	catalogs: [],
	waitingOrders: [],
	recentPreOrders: [
		order("a", "ACTIVE"),
		order("b", "FINALIZED"),
		order("c", "REJECTED"),
		order("d", "PARTIAL"),
		order("e", "CANCELLED"),
	],
};

const insights: DashboardInsights = {
	funnel: {
		requirementUploads: 0,
		comparisons: 0,
		preOrdersCreated: 0,
		preOrdersFinalized: 0,
	},
	trend: [],
	gmv: {
		totalPreOrderValue: 0,
		finalizedValue: 0,
		openValue: 0,
		approvalRatePct: 50,
	},
	savings: { finalizedSavings: 0, itemsWithBaseline: 0 },
	matching: {
		totalProducts: 0,
		matchedProducts: 0,
		matchRatePct: null,
		byType: { SKU: 0, CODE: 0, NAME: 0, MANUAL: 0 },
		lowConfidenceCount: 0,
	},
	attention: {
		pendingLinkRequests: 0,
		agingLinkRequests: 0,
		activePreOrders: 1,
		listsBreakdown: {
			representatives: 0,
			suppliers: 0,
			products: 0,
			totalValue: 0,
		},
		preOrdersBreakdown: {
			clients: 0,
			suppliers: 0,
			products: 0,
			totalValue: 0,
		},
	},
	leaderboards: { topRepresentatives: [], topClients: [], topSuppliers: [] },
	uploadHealth: {
		total: 0,
		failed: 0,
		failedRatePct: null,
		totalErrorRows: 0,
	},
	supplierBars: [],
};

function mockFetch(
	withInsights: boolean,
	insightsOverride: Partial<DashboardInsights> = {},
) {
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string) => {
			if (url === "/api/supplier/dashboard") {
				return { ok: true, json: async () => ({ metrics }) };
			}
			if (withInsights && url === "/api/supplier/dashboard/insights") {
				return {
					ok: true,
					json: async () => ({
						insights: { ...insights, ...insightsOverride },
					}),
				};
			}
			return { ok: false, json: async () => ({}) };
		}),
	);
}

describe("SupplierDashboard — status do Pedido vem do mapeamento compartilhado", () => {
	beforeEach(() => {
		vi.unstubAllGlobals();
	});

	it("Pedidos recentes usam Em análise / Confirmado / Recusado / Parcial / Cancelado", async () => {
		mockFetch(false);
		render(<SupplierDashboard user={{ name: "Rui" }} />);

		expect(await screen.findByText("Cancelado")).toBeInTheDocument();
		expect(screen.getByText("Parcial")).toBeInTheDocument();
		expect(screen.getByText("Em análise")).toBeInTheDocument();
		expect(screen.getByText("Confirmado")).toBeInTheDocument();
		expect(screen.getByText("Recusado")).toBeInTheDocument();
	});

	it("nunca mostra o enum cru nem o vocabulário antigo", async () => {
		mockFetch(false);
		render(<SupplierDashboard user={{ name: "Rui" }} />);
		await screen.findByText("Cancelado");

		const text = document.body.textContent ?? "";
		expect(text).not.toMatch(/CANCELLED|PARTIAL|FINALIZED|REJECTED|ACTIVE/);
		expect(text).not.toMatch(/pendente|aprovad|rejeitad/i);
	});

	it("o selo usa as classes do mapeamento compartilhado", async () => {
		mockFetch(false);
		render(<SupplierDashboard user={{ name: "Rui" }} />);

		const partial = await screen.findByText("Parcial");
		expect(partial).toHaveClass(...preOrderStatusBadge("PARTIAL").split(" "));
		expect(screen.getByText("Cancelado")).toHaveClass(
			...preOrderStatusBadge("CANCELLED").split(" "),
		);
	});

	it("os cards de contagem falam em análise / confirmados / recusados", async () => {
		mockFetch(false);
		render(<SupplierDashboard user={{ name: "Rui" }} />);

		expect(await screen.findByText("Pedidos em análise")).toBeInTheDocument();
		expect(screen.getByText("5 confirmados · 4 recusados")).toBeInTheDocument();
		expect(screen.getByText("Valor confirmado")).toBeInTheDocument();
		expect(screen.getByText("5 pedidos confirmados")).toBeInTheDocument();
		expect(screen.getByText("Em pedidos confirmados")).toBeInTheDocument();
	});

	it("os indicadores de insights também não usam aprovado/rejeitado", async () => {
		mockFetch(true);
		render(<SupplierDashboard user={{ name: "Rui" }} />);

		expect(
			await screen.findByText("Confirmados / (confirmados + recusados)"),
		).toBeInTheDocument();
		expect(screen.getByText("Pedidos confirmados")).toBeInTheDocument();
		const text = document.body.textContent ?? "";
		expect(text).not.toMatch(/aprovad|rejeitad/i);
	});

	it("os cards de insights usam 'confirmado', não um terceiro termo (finalizado / aprovação)", async () => {
		mockFetch(true, {
			supplierBars: [{ supplierId: "s1", name: "S1", total: 10, products: [] }],
		});
		render(<SupplierDashboard user={{ name: "Rui" }} />);

		expect(await screen.findByText("Taxa de confirmação")).toBeInTheDocument();
		// O KPI de cima e o card de insights mostram o mesmo número com o mesmo nome.
		expect(screen.getAllByText("Valor confirmado")).toHaveLength(2);
		expect(
			screen.getByText("Por valor de pedidos confirmados"),
		).toBeInTheDocument();
		expect(
			screen.getByText("Por gasto confirmado na carteira"),
		).toBeInTheDocument();
		expect(screen.getAllByText("Nenhum pedido confirmado.")).toHaveLength(2);
		expect(
			screen.getByText(
				"Valor confirmado, empilhado pelos principais produtos.",
			),
		).toBeInTheDocument();
		// O funil (FunnelCard) segue o mesmo vocabulário.
		for (const old of [
			"Pedidos finalizados",
			"Do upload do cliente ao pedido finalizado",
			"Valor finalizado",
			"Taxa de aprovação",
			"Por valor de pedidos finalizados",
			"Por gasto finalizado na carteira",
			"Nenhum pedido finalizado.",
			"Valor finalizado, empilhado pelos principais produtos.",
		]) {
			expect(screen.queryByText(old)).not.toBeInTheDocument();
		}
	});
});
