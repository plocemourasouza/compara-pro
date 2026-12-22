/** @vitest-environment jsdom */

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DashboardInsights } from "@/components/dashboard/types";
import { preOrderStatusBadge } from "@/lib/pre-order-status";
import { render, screen } from "@/test/react";

vi.mock("@/components/dashboard/trend-chart", () => ({
	TrendChart: () => null,
}));

import ClientDashboard from "./client-dashboard";

const order = (id: string, status: string) => ({
	id,
	supplierName: `Fornecedor ${id}`,
	status,
	totalAmount: 100,
	createdAt: "2026-12-10T12:00:00.000Z",
});

const metrics = {
	demands: 3,
	comparisons: 4,
	preOrders: { pending: 1, approved: 5, rejected: 4, totalValue: 500 },
	estimatedSavings: 75,
	suppliers: 2,
	recentPreOrders: [
		order("a", "ACTIVE"),
		order("b", "FINALIZED"),
		order("c", "REJECTED"),
		order("d", "PARTIAL"),
		order("e", "CANCELLED"),
	],
	desk: null,
	waitingOrders: [],
};

const insights: DashboardInsights = {
	funnel: {
		requirementUploads: 3,
		comparisons: 2,
		preOrdersCreated: 2,
		preOrdersFinalized: 1,
	},
	trend: [],
	gmv: {
		totalPreOrderValue: 0,
		finalizedValue: 0,
		openValue: 0,
		approvalRatePct: 50,
	},
	savings: { finalizedSavings: 0, itemsWithBaseline: 0, estimatedSavings: 75 },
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
		comparisonsNotConverted: 7,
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

function mockFetch(withInsights: boolean) {
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string) => {
			if (url === "/api/client/dashboard") {
				return { ok: true, json: async () => ({ metrics }) };
			}
			if (withInsights && url === "/api/client/dashboard/insights") {
				return { ok: true, json: async () => ({ insights }) };
			}
			return { ok: false, json: async () => ({}) };
		}),
	);
}

describe("ClientDashboard — status do Pedido vem do mapeamento compartilhado", () => {
	beforeEach(() => {
		vi.unstubAllGlobals();
	});

	it("Pedidos recentes usam Em análise / Confirmado / Recusado / Parcial / Cancelado", async () => {
		mockFetch(false);
		render(<ClientDashboard user={{ name: "Ana" }} />);

		expect(await screen.findByText("Cancelado")).toBeInTheDocument();
		expect(screen.getByText("Parcial")).toBeInTheDocument();
		expect(screen.getByText("Em análise")).toBeInTheDocument();
		expect(screen.getByText("Confirmado")).toBeInTheDocument();
		expect(screen.getByText("Recusado")).toBeInTheDocument();
	});

	it("nunca mostra o enum cru nem o vocabulário antigo", async () => {
		mockFetch(false);
		render(<ClientDashboard user={{ name: "Ana" }} />);
		await screen.findByText("Cancelado");

		const text = document.body.textContent ?? "";
		expect(text).not.toMatch(/CANCELLED|PARTIAL|FINALIZED|REJECTED|ACTIVE/);
		expect(text).not.toMatch(/pendente|aprovad|rejeitad/i);
	});

	it("o selo usa as classes do mapeamento compartilhado", async () => {
		mockFetch(false);
		render(<ClientDashboard user={{ name: "Ana" }} />);

		const partial = await screen.findByText("Parcial");
		expect(partial).toHaveClass(...preOrderStatusBadge("PARTIAL").split(" "));
		expect(screen.getByText("Cancelado")).toHaveClass(
			...preOrderStatusBadge("CANCELLED").split(" "),
		);
	});

	it("o card de contagem fala em análise / confirmados / recusados", async () => {
		mockFetch(false);
		render(<ClientDashboard user={{ name: "Ana" }} />);

		expect(await screen.findByText("Pedidos em análise")).toBeInTheDocument();
		expect(screen.getByText("5 confirmados · 4 recusados")).toBeInTheDocument();
	});

	it("os indicadores de insights também não usam aprovado/rejeitado", async () => {
		mockFetch(true);
		render(<ClientDashboard user={{ name: "Ana" }} />);

		// O card "Valor confirmado" e o último estágio do funil.
		expect(await screen.findAllByText("Pedidos confirmados")).toHaveLength(2);
		expect(
			screen.getByText("Confirmados / (confirmados + recusados)"),
		).toBeInTheDocument();
		const text = document.body.textContent ?? "";
		expect(text).not.toMatch(/aprovad|rejeitad/i);
	});

	it("os cards de insights usam 'confirmado', não um terceiro termo (finalizado / aprovação)", async () => {
		mockFetch(true);
		render(<ClientDashboard user={{ name: "Ana" }} />);

		expect(await screen.findByText("Economia confirmada")).toBeInTheDocument();
		expect(screen.getByText("Valor confirmado")).toBeInTheDocument();
		expect(screen.getByText("Taxa de confirmação")).toBeInTheDocument();
		expect(screen.getByText("Por gasto confirmado")).toBeInTheDocument();
		expect(screen.getByText("Nenhum pedido confirmado.")).toBeInTheDocument();
		// O funil (FunnelCard) segue o mesmo vocabulário.
		for (const old of [
			"Pedidos finalizados",
			"Do upload do cliente ao pedido finalizado",
			"Economia finalizada",
			"Valor finalizado",
			"Taxa de aprovação",
			"Por gasto finalizado",
			"Nenhum pedido finalizado.",
		]) {
			expect(screen.queryByText(old)).not.toBeInTheDocument();
		}
	});

	it("'Comparações sem pedido' explica que conta listas", async () => {
		mockFetch(true);
		render(<ClientDashboard user={{ name: "Ana" }} />);

		expect(
			await screen.findByText("Comparações sem pedido"),
		).toBeInTheDocument();
		expect(
			screen.getByText("Listas comparadas que ainda não viraram pedido"),
		).toBeInTheDocument();
	});
});
