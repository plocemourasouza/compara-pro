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
		expect(beta).toHaveClass(
			"bg-success/10",
			"text-success-strong",
			"font-bold",
		);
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

	it("nomeia o fornecedor vencedor na coluna Melhor oferta", () => {
		renderTable();
		const headers = screen
			.getAllByRole("columnheader")
			.map((h) => h.textContent);
		expect(headers[headers.length - 1]).toBe("Melhor oferta");
		const cells = screen
			.getByRole("row", { name: /Parafuso M6/ })
			.querySelectorAll("td");
		const last = cells[cells.length - 1] as HTMLElement;
		expect(last).toHaveTextContent("Fornecedor Beta");
		// Vencedor já tem coluna: o preço não é repetido.
		expect(within(last).queryByRole("button")).not.toBeInTheDocument();
	});

	describe("vencedor fora das colunas exibidas", () => {
		const gama = {
			supplierId: "gama",
			supplierName: "Fornecedor Gama",
			price: 0.3,
		};
		const [parafuso] = rows;
		if (!parafuso) throw new Error("fixture ausente");
		const capped: ComparisonTableRow = {
			...parafuso,
			included: false,
			offers: [...parafuso.offers, gama],
			winnerSupplierId: "gama",
			selectedSupplierId: "gama",
		};

		it("não marca como Melhor um preço exibido que não é o menor", () => {
			renderTable({ rows: [capped] });
			for (const id of ["Alfa", "Beta"]) {
				const button = screen.getByRole("button", {
					name: new RegExp(`de Fornecedor ${id}`),
				});
				expect(button).not.toHaveTextContent("Melhor");
				expect(button).not.toHaveClass("bg-success/10");
			}
		});

		it("mostra fornecedor e preço do vencedor na coluna Melhor oferta, selecionável", () => {
			const onSelectSupplier = vi.fn();
			renderTable({ rows: [capped], onSelectSupplier });
			const cells = screen
				.getByRole("row", { name: /Parafuso M6/ })
				.querySelectorAll("td");
			const last = cells[cells.length - 1] as HTMLElement;
			expect(last).toHaveTextContent("Fornecedor Gama");
			const button = within(last).getByRole("button", {
				name: /R\$\s*0,30, menor preço de Fornecedor Gama/,
			});
			expect(button).toHaveClass("bg-success/10", "text-success-strong");
			expect(button).toHaveAttribute("aria-pressed", "false");
			fireEvent.click(button);
			expect(onSelectSupplier).toHaveBeenCalledWith("parafuso", "gama");
		});

		it("mostra a oferta do vencedor como escolhida quando a linha está marcada", () => {
			renderTable({ rows: [{ ...capped, included: true }] });
			expect(
				screen.getByRole("button", {
					name: /menor preço de Fornecedor Gama, oferta escolhida/,
				}),
			).toHaveAttribute("aria-pressed", "true");
		});

		it("linha só com oferta fora das colunas continua selecionável", () => {
			renderTable({
				rows: [
					{
						...capped,
						id: "vinagre",
						name: "Vinagre",
						offers: [gama],
					},
				],
			});
			expect(
				screen.getByRole("checkbox", { name: "Incluir Vinagre" }),
			).toBeEnabled();
			expect(screen.queryByText(/Sem oferta/)).not.toBeInTheDocument();
			expect(
				screen.queryByRole("button", { name: /Buscar manualmente/ }),
			).not.toBeInTheDocument();
			expect(
				screen.getByRole("spinbutton", { name: "Quantidade de Vinagre" }),
			).toBeInTheDocument();
		});
	});

	it("oferta só de fornecedor desligado nos filtros: sem busca manual", () => {
		renderTable({
			rows: [
				{
					id: "y",
					name: "Item filtrado",
					quantity: 1,
					included: false,
					offers: [],
					unmatched: false,
				},
			],
		});
		expect(
			screen.getByText("Sem oferta dos fornecedores selecionados"),
		).toBeInTheDocument();
		expect(
			screen.queryByRole("button", { name: /Buscar manualmente/ }),
		).not.toBeInTheDocument();
		expect(
			screen.getByRole("checkbox", { name: "Incluir Item filtrado" }),
		).toBeDisabled();
	});

	it("só avisa 'acima do melhor preço' em linha marcada", () => {
		const unticked = rows.map((row) => ({ ...row, included: false }));
		const { unmount } = renderTable({ rows: unticked });
		expect(screen.queryByText(/acima do melhor preço/)).not.toBeInTheDocument();
		unmount();
		renderTable();
		expect(
			screen.getByText(/\+R\$\s*0,15 acima do melhor preço/),
		).toBeInTheDocument();
	});

	it("quantidade decimal vira inteiro", () => {
		const onQuantityChange = vi.fn();
		renderTable({ onQuantityChange });
		const input = screen.getByRole("spinbutton", {
			name: "Quantidade de Parafuso M6",
		});
		fireEvent.change(input, { target: { value: "2.5" } });
		expect(onQuantityChange).toHaveBeenLastCalledWith("parafuso", 2);
		fireEvent.change(input, { target: { value: "0.4" } });
		expect(onQuantityChange).toHaveBeenLastCalledWith("parafuso", 1);
		expect(input).toHaveAttribute("step", "1");
	});
});
