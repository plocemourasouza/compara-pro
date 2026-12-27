/** @vitest-environment jsdom */

import { waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@/test/react";

const push = vi.fn();
const toastError = vi.fn();
const toastSuccess = vi.fn();

vi.mock("next/navigation", () => ({
	useRouter: () => ({ push, refresh: vi.fn() }),
}));
vi.mock("sonner", () => ({
	toast: {
		error: (message: string) => toastError(message),
		success: (message: string) => toastSuccess(message),
	},
}));

import FornecedorDetailClient from "./fornecedor-detail-client";

const supplier = {
	id: "sup-1",
	name: "Fornecedor Um",
	legalName: null,
	cnpj: null,
	email: null,
	phone: null,
	zipCode: null,
	addressType: null,
	street: null,
	number: null,
	neighborhood: null,
	city: null,
	state: null,
	responsibleName: null,
	responsibleEmail: null,
	responsiblePhone: null,
	productCount: 0,
	activeCatalog: null,
	clients: [],
};

function stubFetch(unlink: Response) {
	vi.stubGlobal(
		"fetch",
		vi.fn(async (_url: string, init?: RequestInit) =>
			init?.method === "DELETE" ? unlink : Response.json({ supplier }),
		),
	);
}

async function clickUnlink() {
	render(<FornecedorDetailClient supplierId="sup-1" />);
	fireEvent.click(
		await screen.findByRole("button", { name: "Deixar de representar" }),
	);
}

describe("fornecedor representado: deixar de representar", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.stubGlobal(
			"confirm",
			vi.fn(() => true),
		);
	});
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("mostra o motivo que o servidor informa e fica na página", async () => {
		const reason =
			"Há pedidos em análise deste fornecedor. Responda-os antes de desvincular.";
		stubFetch(Response.json({ error: reason }, { status: 409 }));

		await clickUnlink();

		await waitFor(() => expect(toastError).toHaveBeenCalledWith(reason));
		expect(push).not.toHaveBeenCalled();
		expect(
			screen.getByRole("button", { name: "Deixar de representar" }),
		).toBeEnabled();
	});

	it("resposta sem mensagem (gateway) cai no texto genérico", async () => {
		stubFetch(new Response("<html>502</html>", { status: 502 }));

		await clickUnlink();

		await waitFor(() =>
			expect(toastError).toHaveBeenCalledWith("Não foi possível desvincular."),
		);
	});

	it("a confirmação explica o que acontece com Pedidos e ofertas", async () => {
		vi.stubGlobal(
			"confirm",
			vi.fn(() => false),
		);
		stubFetch(Response.json({ success: true }));

		await clickUnlink();

		const message = vi.mocked(window.confirm).mock.calls[0]?.[0];
		expect(message).toContain(
			"Os Pedidos já recebidos continuam visíveis para a agência",
		);
		expect(message).toContain(
			"os compradores deixam de receber as ofertas deste fornecedor",
		);
		expect(message).toContain("Pedidos em análise impedem esta ação");
		expect(message).toContain(
			"Para voltar a representar este fornecedor, será preciso pedir ao administrador",
		);
	});

	it("desvinculado: volta para a lista", async () => {
		stubFetch(Response.json({ success: true }));

		await clickUnlink();

		await waitFor(() =>
			expect(push).toHaveBeenCalledWith("/supplier/fornecedores"),
		);
		expect(toastSuccess).toHaveBeenCalledWith("Fornecedor desvinculado.");
	});
});
