/** @vitest-environment jsdom */

import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@/test/react";

// O gráfico real não desenha em jsdom (sem dimensões): expõe só as fatias.
vi.mock("recharts", () => ({
	ResponsiveContainer: ({ children }: { children: ReactNode }) => (
		<div>{children}</div>
	),
	PieChart: ({ children }: { children: ReactNode }) => <div>{children}</div>,
	Pie: ({ data }: { data: Array<{ name: string; value: number }> }) => (
		<ul>
			{data.map((d) => (
				<li key={d.name} data-testid="slice">
					{d.name}: {d.value}
				</li>
			))}
		</ul>
	),
	Cell: () => null,
	Legend: () => null,
	Tooltip: () => null,
}));

import { ReportsClient } from "./reports-client";

const metrics = {
	users: { total: 5, active: 4, byRole: { admin: 1, supplier: 2, client: 1 } },
	companies: { total: 3, suppliers: 1, clients: 1, representatives: 1 },
	uploads: { total: 9 },
	preOrders: {
		total: 11,
		pending: 1,
		approved: 5,
		rejected: 4,
		totalValue: 500,
	},
	topProductsInPreOrders: [],
};

const user = {
	id: "u1",
	name: "Admin",
	email: "admin@test.local",
	area: "ADMIN" as const,
	company: null,
};

function readBlob(blob: Blob): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(String(reader.result));
		reader.onerror = () => reject(reader.error);
		reader.readAsText(blob);
	});
}

describe("ReportsClient — vocabulário de status do Pedido", () => {
	beforeEach(() => {
		vi.unstubAllGlobals();
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => ({ ok: true, json: async () => ({ metrics }) })),
		);
	});

	it("o gráfico 'Pedidos por Status' usa Em análise / Confirmados / Recusados", async () => {
		render(<ReportsClient user={user} />);

		expect(await screen.findByText("Em análise: 1")).toBeInTheDocument();
		expect(screen.getByText("Confirmados: 5")).toBeInTheDocument();
		expect(screen.getByText("Recusados: 4")).toBeInTheDocument();
	});

	it("o card de Pedidos usa o mesmo vocabulário", async () => {
		render(<ReportsClient user={user} />);

		expect(
			await screen.findByText("1 em análise · 5 confirmados · 4 recusados"),
		).toBeInTheDocument();
	});

	it("a tela não usa mais Pendente / Aprovado / Rejeitado", async () => {
		render(<ReportsClient user={user} />);
		await screen.findByText("Em análise: 1");

		expect(document.body.textContent ?? "").not.toMatch(
			/pendente|aprovad|rejeitad/i,
		);
	});

	it("o CSV exportado usa o mesmo vocabulário", async () => {
		let exported: Blob | null = null;
		URL.createObjectURL = vi.fn((blob: Blob) => {
			exported = blob;
			return "blob:relatorio";
		}) as unknown as typeof URL.createObjectURL;
		URL.revokeObjectURL = vi.fn();
		vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

		render(<ReportsClient user={user} />);
		await screen.findByText("Em análise: 1");
		fireEvent.click(screen.getByRole("button", { name: /Exportar CSV/ }));

		expect(exported).not.toBeNull();
		const csv = await readBlob(exported as unknown as Blob);
		expect(csv).toContain('"Pedidos em análise","1"');
		expect(csv).toContain('"Pedidos confirmados","5"');
		expect(csv).toContain('"Pedidos recusados","4"');
		expect(csv).not.toMatch(/pendente|aprovad|rejeitad/i);
	});
});
