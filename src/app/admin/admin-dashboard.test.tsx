/** @vitest-environment jsdom */

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DashboardInsights } from "@/components/dashboard/types";
import { render, screen } from "@/test/react";

vi.mock("@/components/dashboard/trend-chart", () => ({
	TrendChart: () => null,
}));
vi.mock("@/components/dashboard/supplier-bars", () => ({
	SupplierBars: () => null,
}));
vi.mock("./_dashboard/role-donut", () => ({
	RoleDonut: () => null,
}));

import AdminDashboard from "./admin-dashboard";

const roleStat = { total: 2, active: 2, inactive: 0 };

const metrics = {
	users: {
		total: 6,
		active: 6,
		inactive: 0,
		byRole: { admin: 2, supplier: 2, client: 2 },
		roleBreakdown: { admin: roleStat, supplier: roleStat, client: roleStat },
	},
	companies: { total: 3, suppliers: 1, clients: 1, representatives: 1 },
	uploads: {
		total: 0,
		today: 0,
		todayByType: { representatives: 0, clients: 0 },
		thisWeek: 0,
		thisMonth: 0,
		activeLists: 0,
		byStatus: { success: 0, processing: 0, failed: 0 },
	},
	// approved = Confirmados + Parciais, o grupo "Confirmados" das listas.
	preOrders: {
		total: 11,
		pending: 1,
		approved: 5,
		rejected: 4,
		totalValue: 500,
	},
	topProductsInPreOrders: [],
	topSuppliers: [],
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
		finalizedValue: 500,
		openValue: 100,
		approvalRatePct: 50,
	},
	savings: { finalizedSavings: 40, itemsWithBaseline: 7 },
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

const user = {
	id: "u1",
	name: "Admin",
	email: "admin@test.local",
	area: "ADMIN",
	company: null,
};

describe("AdminDashboard — vocabulário de status do Pedido nos cards", () => {
	beforeEach(() => {
		vi.unstubAllGlobals();
		vi.stubGlobal(
			"fetch",
			vi.fn(async (url: string) => {
				if (url === "/api/admin/dashboard") {
					return { ok: true, json: async () => ({ metrics }) };
				}
				if (url === "/api/admin/dashboard/insights") {
					return { ok: true, json: async () => ({ insights }) };
				}
				return { ok: false, json: async () => ({}) };
			}),
		);
	});

	it("o card do grupo Confirmados + Parciais chama 'Pedidos confirmados', como em Relatórios", async () => {
		render(<AdminDashboard user={user} />);

		const title = await screen.findByText("Pedidos confirmados");
		expect(title).toBeInTheDocument();
		expect(screen.getByText("5")).toBeInTheDocument();
		expect(screen.getByText("Taxa de confirmação")).toBeInTheDocument();
		expect(screen.getByText("7 itens confirmados")).toBeInTheDocument();
	});

	it("os rankings falam em pedidos confirmados", async () => {
		render(<AdminDashboard user={user} />);

		expect(
			await screen.findByText("Por valor de pedidos confirmados"),
		).toBeInTheDocument();
		expect(screen.getByText("Por gasto confirmado")).toBeInTheDocument();
		expect(screen.getAllByText("Nenhum pedido confirmado.")).toHaveLength(2);
	});

	it("não sobra o terceiro termo (finalizado / aprovação) nos cards do painel", async () => {
		render(<AdminDashboard user={user} />);
		await screen.findByText("Pedidos em aberto");

		// O funil (FunnelCard) segue o mesmo vocabulário.
		for (const old of [
			"Pedidos finalizados",
			"Do upload do cliente ao pedido finalizado",
			"Taxa de aprovação",
			"7 itens finalizados",
			"Por valor de pedidos finalizados",
			"Por gasto finalizado",
			"Nenhum pedido finalizado.",
		]) {
			expect(screen.queryByText(old)).not.toBeInTheDocument();
		}
		// "Solicitações de carteira pendentes" é sobre vínculo, não sobre Pedido.
		const text = document.body.textContent ?? "";
		expect(text).not.toMatch(/aprovad|aprovaç|rejeitad/i);
	});
});
