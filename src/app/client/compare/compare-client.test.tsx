/** @vitest-environment jsdom */

import { waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@/test/react";

vi.mock("@/components/compare/parecer-panel", () => ({ default: () => null }));
vi.mock("@/components/shared/manual-match-dialog", () => ({
	default: () => null,
}));
vi.mock("./import-errors-banner", () => ({
	ImportErrorsBanner: ({ uploadId }: { uploadId: string }) => (
		<div data-testid="banner">{uploadId}</div>
	),
}));

import CompareClient from "./compare-client";

const user = {
	id: "u1",
	name: "Teste",
	email: "t@t.com",
	area: "CLIENT",
	company: { id: "c1", name: "Loja", type: "CLIENT" },
};

const alfa = { id: "s1", name: "Alfa" };
const beta = { id: "s2", name: "Beta" };
const gama = { id: "s3", name: "Gama" };
const delta = { id: "s4", name: "Delta" };

function offer(id: string, supplier: typeof alfa, price: number) {
	return {
		id,
		price,
		product: { id: `p-${id}`, name: "x" },
		supplier,
	};
}

function match(
	id: string,
	name: string,
	offers: ReturnType<typeof offer>[],
	quantity = 3,
) {
	return {
		id,
		clientProduct: { id: `cp-${id}`, name, quantity },
		matchType: offers.length ? "SKU" : "NONE",
		confidence: 1,
		bestPrice: offers.length
			? Math.min(...offers.map((o) => o.price))
			: undefined,
		supplierMatches: offers,
	};
}

// Order in the payload: the no-offer row comes FIRST on purpose.
const comparison = {
	id: "cmp1",
	totalProducts: 3,
	matchedProducts: 2,
	unmatchedProducts: 1,
	createdAt: "2026-12-14T00:00:00Z",
	matches: [
		match("m0", "Produto Sem Oferta", []),
		// Arroz has four offers: Delta (13) falls outside the top 3.
		match("m1", "Arroz", [
			offer("o1", alfa, 10),
			offer("o2", beta, 12),
			offer("o5", gama, 11),
			offer("o6", delta, 13),
		]),
		match("m2", "Feijão", [offer("o3", alfa, 9), offer("o4", beta, 7)]),
	],
};

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
	Element.prototype.scrollIntoView = vi.fn();
	fetchMock = vi.fn(async (url: string) => {
		if (url.startsWith("/api/upload/history"))
			return Response.json({ uploads: [], pagination: { total: 0 } });
		if (url === "/api/comparison/create")
			return Response.json({ comparisonId: "cmp1" });
		if (url === "/api/comparison/cmp1") return Response.json(comparison);
		if (url === "/api/pre-order/create-batch")
			return Response.json({
				success: true,
				preOrderIds: ["po1", "po2"],
				preOrders: [
					{
						id: "po1",
						supplierId: "s1",
						supplierName: "Alfa",
						itemCount: 1,
						totalAmount: 30,
					},
					{
						id: "po2",
						supplierId: "s2",
						supplierName: "Beta",
						itemCount: 1,
						totalAmount: 21,
					},
				],
			});
		return new Response("{}", { status: 404 });
	});
	vi.stubGlobal("fetch", fetchMock);
});

async function openDesk() {
	render(<CompareClient user={user} initialUploadId="up1" />);
	await screen.findByRole("table");
}

function rowOf(name: string) {
	const row = screen.getByText(name).closest("tr");
	if (!row) throw new Error(`linha ${name} ausente`);
	return row;
}

/** Rank cells: td 0 checkbox, 1 item, 2 quantity, 3..5 = 1º..3º. */
function rankCell(name: string, rank: 1 | 2 | 3) {
	const cell = rowOf(name).querySelectorAll("td")[rank + 2];
	if (!cell) throw new Error(`célula ${rank}º ausente em ${name}`);
	return cell as HTMLElement;
}

function chip(name: string) {
	return screen.getByRole("button", { name, pressed: true });
}

function checkbox(name: string) {
	return screen.getByRole("checkbox", { name: `Incluir ${name}` });
}

describe("CompareClient: mesa de comparação", () => {
	it("carrega a comparação da importação com reuse e mostra o banner", async () => {
		await openDesk();
		const call = fetchMock.mock.calls.find(
			(c) => c[0] === "/api/comparison/create",
		);
		const init = call?.[1] as RequestInit;
		const body = JSON.parse(String(init.body));
		expect(body).toEqual({ uploadId: "up1", reuse: true });
		expect(screen.getByTestId("banner")).toHaveTextContent("up1");
	});

	it("abre sem nada marcado", async () => {
		await openDesk();
		expect(checkbox("Arroz")).not.toBeChecked();
		expect(checkbox("Feijão")).not.toBeChecked();
	});

	it("produto sem oferta: desabilitado, por último e resumido", async () => {
		await openDesk();
		expect(checkbox("Produto Sem Oferta")).toBeDisabled();
		const names = screen
			.getAllByRole("row")
			.slice(1)
			.map((r) => r.textContent ?? "");
		expect(names[names.length - 1]).toContain("Produto Sem Oferta");
		expect(screen.getByText(/2 com oferta · 1 sem oferta/)).toBeInTheDocument();
	});

	it("Marcar todos marca só linhas com oferta, cada uma na melhor", async () => {
		await openDesk();
		fireEvent.click(screen.getByRole("button", { name: "Marcar todos" }));
		expect(checkbox("Arroz")).toBeChecked();
		expect(checkbox("Feijão")).toBeChecked();
		expect(checkbox("Produto Sem Oferta")).not.toBeChecked();
		// Feijão: Beta (7) vence
		expect(within(rowOf("Feijão")).getAllByText("Beta").length).toBeGreaterThan(
			0,
		);
		fireEvent.click(screen.getByRole("button", { name: "Desmarcar todos" }));
		expect(checkbox("Arroz")).not.toBeChecked();
	});

	it("mostra 1º, 2º e 3º com os três menores preços do produto", async () => {
		await openDesk();
		expect(
			screen
				.getAllByRole("columnheader")
				.map((h) => h.textContent?.slice(0, 2))
				.filter((t) => t === "1º" || t === "2º" || t === "3º"),
		).toEqual(["1º", "2º", "3º"]);
		expect(rankCell("Arroz", 1)).toHaveTextContent("Alfa");
		expect(rankCell("Arroz", 1)).toHaveTextContent("R$ 10,00");
		expect(rankCell("Arroz", 2)).toHaveTextContent("Gama");
		expect(rankCell("Arroz", 3)).toHaveTextContent("Beta");
		expect(within(rowOf("Arroz")).queryByText("Delta")).not.toBeInTheDocument();
		expect(within(rankCell("Arroz", 1)).getByRole("button")).toHaveClass(
			"text-[#1f6041]",
		);
		expect(within(rankCell("Arroz", 2)).getByRole("button")).not.toHaveClass(
			"text-[#1f6041]",
		);
		// Feijão tem 2 ofertas: 3º vazio
		expect(rankCell("Feijão", 1)).toHaveTextContent("Beta");
		expect(rankCell("Feijão", 3)).toHaveTextContent("—");
	});

	it("ocultar um fornecedor reordena o ranking dos visíveis", async () => {
		await openDesk();
		fireEvent.click(chip("Alfa"));
		await waitFor(() => expect(rankCell("Arroz", 1)).toHaveTextContent("Gama"));
		expect(rankCell("Arroz", 2)).toHaveTextContent("Beta");
		expect(rankCell("Arroz", 3)).toHaveTextContent("Delta");
		expect(rankCell("Feijão", 1)).toHaveTextContent("Beta");
		expect(rankCell("Feijão", 2)).toHaveTextContent("—");
		expect(
			screen.getByRole("button", { name: "Alfa", pressed: false }),
		).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "Todos" }));
		await waitFor(() => expect(rankCell("Arroz", 1)).toHaveTextContent("Alfa"));
	});

	it("clicar no 2º escolhe aquele fornecedor e marca a linha", async () => {
		await openDesk();
		fireEvent.click(within(rankCell("Arroz", 2)).getByRole("button"));
		expect(checkbox("Arroz")).toBeChecked();
		expect(within(rankCell("Arroz", 2)).getByRole("button")).toHaveAttribute(
			"aria-pressed",
			"true",
		);
		fireEvent.click(screen.getByRole("button", { name: /^Solicitar pedido/ }));
		await screen.findByRole("status");
		const call = fetchMock.mock.calls.find(
			(c) => c[0] === "/api/pre-order/create-batch",
		);
		const body = JSON.parse(
			String(((call ?? [])[1] as RequestInit | undefined)?.body),
		);
		expect(body.groups).toEqual([
			{ supplierId: "s3", selectedMatches: ["m1"], quantities: { m1: 3 } },
		]);
	});

	it("ocultar o fornecedor escolhido volta para o novo 1º", async () => {
		await openDesk();
		fireEvent.click(checkbox("Feijão")); // Beta (1º)
		fireEvent.click(chip("Beta"));
		await waitFor(() =>
			expect(rankCell("Feijão", 1)).toHaveTextContent("Alfa"),
		);
		expect(checkbox("Feijão")).toBeChecked();
		expect(within(rankCell("Feijão", 1)).getByRole("button")).toHaveAttribute(
			"aria-pressed",
			"true",
		);
	});

	it("Nenhum esvazia o ranking e desmarca tudo", async () => {
		await openDesk();
		fireEvent.click(screen.getByRole("button", { name: "Marcar todos" }));
		fireEvent.click(screen.getByRole("button", { name: "Nenhum" }));
		await waitFor(() =>
			expect(
				screen.getByText(/0 com oferta · 3 sem oferta/),
			).toBeInTheDocument(),
		);
		expect(checkbox("Arroz")).toBeDisabled();
		expect(checkbox("Arroz")).not.toBeChecked();
		expect(checkbox("Feijão")).not.toBeChecked();
		expect(
			within(rowOf("Arroz")).queryByRole("button", { name: /R\$/ }),
		).not.toBeInTheDocument();
		expect(
			screen.getByRole("button", { name: "Solicitar pedido (0 itens)" }),
		).toBeDisabled();
	});

	it("filtro Sem oferta mostra só os produtos sem oferta", async () => {
		await openDesk();
		const [, filter] = screen.getAllByRole("combobox");
		if (!filter) throw new Error("filtro ausente");
		fireEvent.keyDown(filter, { key: "Enter" });
		fireEvent.click(await screen.findByRole("option", { name: "Sem oferta" }));
		expect(screen.getByText("Produto Sem Oferta")).toBeInTheDocument();
		expect(screen.queryByText("Arroz")).not.toBeInTheDocument();
	});

	it("Solicitar pedido fica desabilitado com 0 itens", async () => {
		await openDesk();
		expect(
			screen.getByRole("button", { name: "Solicitar pedido (0 itens)" }),
		).toBeDisabled();
	});

	it("envia a seleção toda numa ação e mostra 'em análise' por fornecedor", async () => {
		await openDesk();
		fireEvent.click(screen.getByRole("button", { name: "Marcar todos" }));
		fireEvent.click(checkbox("Arroz")); // desmarca Arroz -> sobra Feijão (Beta)
		const btn = screen.getByRole("button", {
			name: "Solicitar pedido (1 item)",
		});
		fireEvent.click(btn);
		const status = await screen.findByRole("status");
		expect(status).toHaveTextContent("2 pedido(s) enviado(s) — em análise");
		expect(status).toHaveTextContent("Alfa");
		expect(status).toHaveTextContent("Beta");
		const call = fetchMock.mock.calls.filter(
			(c) => c[0] === "/api/pre-order/create-batch",
		);
		expect(call).toHaveLength(1);
		const body = JSON.parse(
			String(((call[0] ?? [])[1] as RequestInit | undefined)?.body),
		);
		expect(body.comparisonId).toBe("cmp1");
		expect(body.groups).toEqual([
			{ supplierId: "s2", selectedMatches: ["m2"], quantities: { m2: 3 } },
		]);
		expect(checkbox("Feijão")).not.toBeChecked();
		expect(
			screen.getByRole("link", { name: /Ver meus pedidos/ }),
		).toHaveAttribute("href", "/client/pre-orders");
	});

	it("erro mantém a seleção", async () => {
		fetchMock.mockImplementation(async (url: string) => {
			if (url.startsWith("/api/upload/history"))
				return Response.json({ uploads: [], pagination: { total: 0 } });
			if (url === "/api/comparison/create")
				return Response.json({ comparisonId: "cmp1" });
			if (url === "/api/comparison/cmp1") return Response.json(comparison);
			return Response.json({ error: "falhou" }, { status: 400 });
		});
		await openDesk();
		fireEvent.click(screen.getByRole("button", { name: "Marcar todos" }));
		fireEvent.click(
			screen.getByRole("button", { name: "Solicitar pedido (2 itens)" }),
		);
		await waitFor(() =>
			expect(
				screen.getByRole("button", { name: "Solicitar pedido (2 itens)" }),
			).toBeEnabled(),
		);
		expect(checkbox("Arroz")).toBeChecked();
		expect(screen.queryByRole("status")).not.toBeInTheDocument();
	});
});
