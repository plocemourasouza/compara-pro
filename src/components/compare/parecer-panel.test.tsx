/** @vitest-environment jsdom */

import { waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@/test/react";
import ParecerPanel from "./parecer-panel";

function mockParecer(economiaEstimada: number) {
	vi.stubGlobal(
		"fetch",
		vi.fn(async () =>
			Response.json({
				parecer: {
					resumo: "Resumo",
					oportunidades: [],
					totais: {
						totalProdutos: 1,
						produtosComMatch: 1,
						produtosSemMatch: 0,
						totalMelhorPreco: 100,
						economiaEstimada,
						economiaPercentual: 5,
						fornecedoresEnvolvidos: 1,
						fornecedorMaisVantajoso: null,
					},
					vantagens: [],
					geradoPorIA: false,
					geradoEm: "2026-01-01T00:00:00Z",
				},
			}),
		),
	);
}

async function renderSettled() {
	const { container } = render(<ParecerPanel comparisonId="c1" />);
	await waitFor(() =>
		expect(screen.queryByText(/Gerando parecer/)).not.toBeInTheDocument(),
	);
	return container;
}

describe("ParecerPanel", () => {
	afterEach(() => vi.unstubAllGlobals());

	it("não renderiza nada quando a economia é zero", async () => {
		mockParecer(0);
		expect((await renderSettled()).firstChild).toBeNull();
	});

	it("não renderiza nada quando a economia arredonda para R$ 0,00", async () => {
		mockParecer(0.001);
		expect((await renderSettled()).firstChild).toBeNull();
	});

	it("exibe o parecer quando há economia positiva", async () => {
		mockParecer(12.5);
		await renderSettled();
		expect(screen.getByText("Parecer da operação")).toBeInTheDocument();
	});
});
