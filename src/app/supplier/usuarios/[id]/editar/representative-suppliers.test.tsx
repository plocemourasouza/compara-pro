/** @vitest-environment jsdom */

import { waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@/test/react";

const toastError = vi.fn();
const toastSuccess = vi.fn();

vi.mock("sonner", () => ({
	toast: {
		error: (message: string) => toastError(message),
		success: (message: string) => toastSuccess(message),
	},
}));

import RepresentativeSuppliers from "./representative-suppliers";

function stubFetch(save: Response) {
	vi.stubGlobal(
		"fetch",
		vi.fn(async (_url: string, init?: RequestInit) =>
			init?.method === "PUT"
				? save
				: Response.json({
						all: [{ id: "s1", name: "Fornecedor Um" }],
						linked: ["s1"],
					}),
		),
	);
}

async function clickSave() {
	render(<RepresentativeSuppliers userId="user-rep" />);
	await screen.findByText("Fornecedor Um");
	fireEvent.click(screen.getByRole("button", { name: "Salvar fornecedores" }));
}

describe("fornecedores do representante: salvar", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("mostra o motivo que o servidor informa", async () => {
		const reason =
			"Há pedidos em análise de fornecedores que seriam desvinculados. Eles precisam ser respondidos antes.";
		stubFetch(Response.json({ error: reason }, { status: 409 }));

		await clickSave();

		await waitFor(() => expect(toastError).toHaveBeenCalledWith(reason));
		expect(toastSuccess).not.toHaveBeenCalled();
	});

	it("resposta sem mensagem (gateway) cai no texto genérico", async () => {
		stubFetch(new Response("<html>502</html>", { status: 502 }));

		await clickSave();

		await waitFor(() =>
			expect(toastError).toHaveBeenCalledWith("Não foi possível salvar."),
		);
	});

	it("salvo: confirma", async () => {
		stubFetch(Response.json({ success: true, linked: ["s1"] }));

		await clickSave();

		await waitFor(() =>
			expect(toastSuccess).toHaveBeenCalledWith(
				"Fornecedores do representante atualizados.",
			),
		);
	});
});
