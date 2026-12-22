/** @vitest-environment jsdom */

import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@/test/react";
import { ImportErrorsBanner } from "./import-errors-banner";

/** Mesmo formato de GET /api/upload/[id]/detail: os erros vêm dentro de `upload`. */
function mockDetail(upload: { errorRows: number }, errors: unknown[]) {
	vi.stubGlobal(
		"fetch",
		vi.fn(async () => Response.json({ upload: { ...upload, errors } })),
	);
}

describe("banner de erros de importação", () => {
	afterEach(() => vi.unstubAllGlobals());

	it("não renderiza nada sem erros", async () => {
		mockDetail({ errorRows: 0 }, []);
		const { container } = render(<ImportErrorsBanner uploadId="u1" />);
		await new Promise((r) => setTimeout(r, 20));
		expect(container).toBeEmptyDOMElement();
	});

	it("lista as linhas com erro", async () => {
		mockDetail({ errorRows: 3 }, [
			{ row: 2, error: "Nome ausente" },
			{ row: 5, error: "Quantidade inválida" },
			{ row: 9, error: "Preço inválido" },
		]);
		render(<ImportErrorsBanner uploadId="u1" />);
		expect(
			await screen.findByText("3 linha(s) não foram importadas"),
		).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: /ver linhas/i }));
		expect(
			await screen.findByText("Linha 2: Nome ausente"),
		).toBeInTheDocument();
		expect(
			screen.getByText("Linha 5: Quantidade inválida"),
		).toBeInTheDocument();
		expect(screen.getByText("Linha 9: Preço inválido")).toBeInTheDocument();
		expect(screen.queryByText(/não listadas/)).not.toBeInTheDocument();
	});

	it("indica as linhas não listadas", async () => {
		mockDetail({ errorRows: 5 }, [{ row: 2, error: "Nome ausente" }]);
		render(<ImportErrorsBanner uploadId="u1" />);
		await screen.findByText("5 linha(s) não foram importadas");
		fireEvent.click(screen.getByRole("button", { name: /ver linhas/i }));
		expect(await screen.findByText("+4 não listadas")).toBeInTheDocument();
	});
});
