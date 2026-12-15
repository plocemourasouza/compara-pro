/** @vitest-environment jsdom */

import { within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@/test/react";
import { ComparisonTable, type ComparisonTableRow } from "./comparison-table";

const columns = [
	{ id: "alfa", name: "Fornecedor Alfa" },
	{ id: "beta", name: "Fornecedor Beta" },
];

const rows: ComparisonTableRow[] = [
	{
		id: "parafuso",
		name: "Parafuso M6",
		meta: "SKU PAR-M6",
		quantity: 4,
		included: true,
		offers: [
			{ supplierId: "alfa", supplierName: "Fornecedor Alfa", price: 0.6 },
			{ supplierId: "beta", supplierName: "Fornecedor Beta", price: 0.45 },
		],
		winnerSupplierId: "beta",
		selectedSupplierId: "alfa",
		unmatched: false,
	},
	{
		id: "caneta",
		name: "Caneta Azul",
		quantity: 1,
		included: true,
		offers: [
			{ supplierId: "alfa", supplierName: "Fornecedor Alfa", price: 1.2 },
		],
		winnerSupplierId: "alfa",
		selectedSupplierId: "alfa",
		unmatched: false,
	},
];

function renderTable(
	extra: Partial<Parameters<typeof ComparisonTable>[0]> = {},
) {
	return render(
		<ComparisonTable
			rows={rows}
			columns={columns}
			onToggleIncluded={vi.fn()}
			onQuantityChange={vi.fn()}
			onSelectSupplier={vi.fn()}
			{...extra}
		/>,
	);
}

describe("mesa de comparação", () => {
	it("só marca a oferta escolhida quando a linha está marcada", () => {
		const unticked = rows.map((row) => ({ ...row, included: false }));
		const { unmount } = renderTable({ rows: unticked });
		for (const button of screen.getAllByRole("button", { name: /R\$/ })) {
			expect(button).toHaveAttribute("aria-pressed", "false");
			expect(button).not.toHaveClass("ring-primary");
			expect(button.getAttribute("aria-label")).not.toMatch(/escolhida/);
		}
		unmount();
		renderTable();
		expect(
			screen.getAllByRole("button", { pressed: true }).length,
		).toBeGreaterThan(0);
	});

	it("mostra o fornecedor no cabeçalho de cada coluna", () => {
		renderTable();
		const headers = screen
			.getAllByRole("columnheader")
			.map((h) => h.textContent);
		expect(headers.join("|")).toContain("Fornecedor Alfa");
		expect(headers.join("|")).toContain("Fornecedor Beta");
		expect(headers.join("|")).not.toMatch(/[123]º/);
	});

	it("destaca só o menor preço (selo Melhor) e usa travessão sem preço", () => {
		renderTable();
		const beta = screen.getByRole("button", {
			name: /menor preço de Fornecedor Beta/,
		});
		expect(beta).toHaveClass("bg-success/10", "text-success", "font-bold");
		expect(beta).toHaveTextContent("Melhor");

		const alfa = screen.getByRole("button", {
			name: /R\$\s*0,60 de Fornecedor Alfa, oferta escolhida/,
		});
		expect(alfa).not.toHaveTextContent("Melhor");
		expect(alfa).toHaveClass("ring-primary");
		expect(alfa).not.toHaveClass("bg-success/10");

		const caneta = screen.getByRole("row", { name: /Caneta Azul/ });
		expect(within(caneta).getByText("—")).toBeInTheDocument();
	});

	it("escolhe outra oferta ao clicar na célula", () => {
		const onSelectSupplier = vi.fn();
		renderTable({ onSelectSupplier });
		fireEvent.click(
			screen.getByRole("button", { name: /menor preço de Fornecedor Beta/ }),
		);
		expect(onSelectSupplier).toHaveBeenCalledWith("parafuso", "beta");
		fireEvent.click(
			screen.getByRole("button", { name: /R\$\s*0,60 de Fornecedor Alfa/ }),
		);
		expect(onSelectSupplier).toHaveBeenCalledWith("parafuso", "alfa");
	});

	it("mostra a dica quando as colunas estão limitadas", () => {
		renderTable({ totalVisibleSuppliers: 5 });
		expect(
			screen.getByText(/Mostrando 2 de 5 fornecedores/),
		).toBeInTheDocument();
	});

	it("mostra Sem oferta e desabilita o checkbox quando não há oferta", () => {
		render(
			<ComparisonTable
				columns={columns}
				rows={[
					{
						id: "x",
						name: "Item raro",
						quantity: 1,
						included: false,
						offers: [],
						unmatched: true,
					},
				]}
				onToggleIncluded={vi.fn()}
				onQuantityChange={vi.fn()}
				onSelectSupplier={vi.fn()}
			/>,
		);
		expect(screen.getByText("Sem oferta")).toBeInTheDocument();
		expect(
			screen.getByRole("button", { name: /Buscar manualmente/ }),
		).toBeInTheDocument();
		expect(screen.queryByText(/não encontrado/)).not.toBeInTheDocument();
		expect(
			screen.getByRole("checkbox", { name: "Incluir Item raro" }),
		).toBeDisabled();
	});
});
