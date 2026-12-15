/** @vitest-environment jsdom */

import { within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@/test/react";
import { ComparisonTable, type ComparisonTableRow } from "./comparison-table";

const rows: ComparisonTableRow[] = [
	{
		id: "parafuso",
		name: "Parafuso M6",
		meta: "SKU PAR-M6",
		quantity: 4,
		included: true,
		top: [
			{ supplierId: "beta", supplierName: "Fornecedor Beta", price: 0.45 },
			{ supplierId: "alfa", supplierName: "Fornecedor Alfa", price: 0.6 },
		],
		selectedSupplierId: "alfa",
		unmatched: false,
	},
	{
		id: "caneta",
		name: "Caneta Azul",
		quantity: 1,
		included: true,
		top: [{ supplierId: "alfa", supplierName: "Fornecedor Alfa", price: 1.2 }],
		selectedSupplierId: "alfa",
		unmatched: false,
	},
];

describe("mesa de comparação", () => {
	it("marca só o menor preço, nomeia o vencedor e mostra travessão sem oferta", () => {
		render(
			<ComparisonTable
				rows={rows}
				onToggleIncluded={vi.fn()}
				onQuantityChange={vi.fn()}
				onSelectSupplier={vi.fn()}
			/>,
		);

		const beta = screen.getByRole("button", {
			name: /menor preço de Fornecedor Beta/,
		});
		expect(beta).toHaveClass("bg-[#edf6ef]", "text-[#1f6041]");
		expect(beta).toHaveTextContent("Menor preço");

		const alfa = screen.getByRole("button", {
			name: /R\$\s*0,60 de Fornecedor Alfa, oferta escolhida/,
		});
		expect(alfa).not.toHaveTextContent("Menor preço");
		expect(alfa).toHaveClass("ring-primary");
		expect(alfa).not.toHaveClass("bg-[#edf6ef]");

		const parafuso = screen.getByRole("row", { name: /Parafuso M6/ });
		expect(within(parafuso).getByText("Fornecedor Beta")).toBeInTheDocument();
		expect(
			screen
				.getAllByRole("columnheader")
				.map((h) => h.textContent?.slice(0, 2)),
		).toEqual(expect.arrayContaining(["1º", "2º", "3º"]));
		expect(screen.getAllByText("Sem oferta no 2º").length).toBe(1);
		expect(screen.getAllByText("Sem oferta no 3º").length).toBe(2);
		expect(
			screen.getByText(/Verde = menor preço da linha/),
		).toBeInTheDocument();
	});

	it("escolhe outra oferta ao clicar na célula", () => {
		const onSelectSupplier = vi.fn();
		render(
			<ComparisonTable
				rows={rows}
				onToggleIncluded={vi.fn()}
				onQuantityChange={vi.fn()}
				onSelectSupplier={onSelectSupplier}
			/>,
		);

		fireEvent.click(
			screen.getByRole("button", {
				name: /menor preço de Fornecedor Beta/,
			}),
		);
		expect(onSelectSupplier).toHaveBeenCalledWith("parafuso", "beta");
	});

	it("mostra Sem oferta e desabilita o checkbox quando não há oferta", () => {
		render(
			<ComparisonTable
				rows={[
					{
						id: "x",
						name: "Item raro",
						quantity: 1,
						included: false,
						top: [],
						unmatched: true,
					},
				]}
				onToggleIncluded={vi.fn()}
				onQuantityChange={vi.fn()}
				onSelectSupplier={vi.fn()}
			/>,
		);
		expect(screen.getByText("Sem oferta")).toBeInTheDocument();
		expect(screen.queryByText(/não encontrado/)).not.toBeInTheDocument();
		expect(
			screen.getByRole("checkbox", { name: "Incluir Item raro" }),
		).toBeDisabled();
	});
});
