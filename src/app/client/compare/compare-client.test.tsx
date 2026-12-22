/** @vitest-environment jsdom */

import { waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_NOTES } from "@/lib/validations/pre-order";
import { fireEvent, render, screen } from "@/test/react";

vi.mock("@/components/compare/parecer-panel", () => ({ default: () => null }));
vi.mock("@/components/shared/manual-match-dialog", () => ({
	default: ({
		open,
		onMatch,
	}: {
		open: boolean;
		onMatch: (supplierProductId: string) => void;
	}) =>
		open ? (
			<button type="button" onClick={() => onMatch("sp-novo")}>
				associar no diálogo
			</button>
		) : null,
}));
vi.mock("@/lib/actions/matching", () => ({
	createManualMatchAction: vi.fn(async () => ({ success: true })),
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
		// Four suppliers; Alfa and Beta win one row each, Gama and Delta none:
		// Gama is capped out (ties alphabetical).
		match("m1", "Arroz", [
			offer("o1", alfa, 10),
			offer("o2", beta, 12),
			offer("o5", gama, 11),
			offer("o6", delta, 13),
		]),
		match("m2", "Feijão", [offer("o3", alfa, 9), offer("o4", beta, 7)]),
	],
};

const zeta = { id: "s5", name: "Zeta" };

// Alfa, Beta, Gama e Zeta vencem 2 linhas cada: Zeta fica fora das 3 colunas
// (empate em ordem alfabética), mas continua ligado nos filtros.
const cappedComparison = {
	...comparison,
	totalProducts: 8,
	matchedProducts: 8,
	unmatchedProducts: 0,
	matches: [
		match("a1", "Arroz", [offer("a1a", alfa, 1), offer("a1b", beta, 2)]),
		match("a2", "Açúcar", [offer("a2a", alfa, 1), offer("a2g", gama, 2)]),
		match("b1", "Feijão", [offer("b1b", beta, 1), offer("b1a", alfa, 2)]),
		match("b2", "Farinha", [offer("b2b", beta, 1), offer("b2g", gama, 2)]),
		match("g1", "Sal", [offer("g1g", gama, 1), offer("g1a", alfa, 2)]),
		match("g2", "Café", [offer("g2g", gama, 1), offer("g2b", beta, 2)]),
		match("z1", "Óleo", [offer("z1z", zeta, 5), offer("z1a", alfa, 9)]),
		match("z2", "Vinagre Exclusivo", [offer("z2z", zeta, 2)]),
	],
};

let fetchMock: ReturnType<typeof vi.fn>;
let uploads: Array<Record<string, unknown>>;
let comparisonData: typeof comparison;

function upload(id: string, fileName: string) {
	return {
		id,
		fileName,
		uploadedAt: "2026-12-14T00:00:00Z",
		totalRows: 3,
		status: "COMPLETED",
	};
}

beforeEach(() => {
	Element.prototype.scrollIntoView = vi.fn();
	uploads = [];
	comparisonData = comparison;
	fetchMock = vi.fn(async (url: string) => {
		if (url.startsWith("/api/upload/history"))
			return Response.json({ uploads, pagination: { total: uploads.length } });
		if (url === "/api/comparison/create")
			return Response.json({ comparisonId: "cmp1" });
		if (url === "/api/comparison/cmp1") return Response.json(comparisonData);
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

/** Price cell of a supplier column: td 0 checkbox, 1 item, 2 quantity, 3.. suppliers. */
function cellOf(name: string, supplier: string) {
	const headers = screen.getAllByRole("columnheader");
	const index = headers.findIndex((h) => h.textContent?.startsWith(supplier));
	if (index < 0) throw new Error(`coluna ${supplier} ausente`);
	const cell = rowOf(name).querySelectorAll("td")[index];
	if (!cell) throw new Error(`célula ${supplier} ausente em ${name}`);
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
		expect(
			within(cellOf("Feijão", "Beta")).getByRole("button"),
		).toHaveAttribute("aria-pressed", "true");
		fireEvent.click(screen.getByRole("button", { name: "Desmarcar todos" }));
		expect(checkbox("Arroz")).not.toBeChecked();
	});

	it("uma coluna por fornecedor; com mais de 3, mostra os 3 que mais vencem", async () => {
		await openDesk();
		const headers = screen
			.getAllByRole("columnheader")
			.map((h) => h.textContent ?? "");
		expect(headers.some((h) => h.startsWith("Alfa"))).toBe(true);
		expect(headers.some((h) => h.startsWith("Beta"))).toBe(true);
		// Gama e Delta vencem 0 linhas: empate resolvido em ordem alfabética.
		expect(headers.some((h) => h.startsWith("Delta"))).toBe(true);
		expect(headers.some((h) => h.startsWith("Gama"))).toBe(false);
		expect(headers.some((h) => /^[123]º/.test(h))).toBe(false);
		expect(
			screen.getByText(/Mostrando 3 de 4 fornecedores/),
		).toBeInTheDocument();
		expect(cellOf("Arroz", "Alfa")).toHaveTextContent("R$ 10,00");
		expect(cellOf("Arroz", "Delta")).toHaveTextContent("R$ 13,00");
		// Feijão não tem preço de Delta
		expect(cellOf("Feijão", "Delta")).toHaveTextContent("—");
	});

	it("destaca o vencedor da linha com selo Melhor; demais ficam neutros", async () => {
		await openDesk();
		const win = within(cellOf("Arroz", "Alfa")).getByRole("button");
		expect(win).toHaveClass(
			"bg-success/10",
			"text-success-strong",
			"font-bold",
		);
		expect(win).toHaveTextContent("Melhor");
		const other = within(cellOf("Arroz", "Beta")).getByRole("button");
		expect(other).not.toHaveClass("text-success-strong");
		expect(other).not.toHaveTextContent("Melhor");
		expect(
			within(cellOf("Feijão", "Beta")).getByRole("button"),
		).toHaveTextContent("Melhor");
	});

	it("ocultar um fornecedor recalcula colunas e vencedores", async () => {
		await openDesk();
		fireEvent.click(chip("Alfa"));
		// Sem Alfa: Beta vence Feijão; Gama (11) vence Arroz e entra nas colunas.
		await waitFor(() =>
			expect(
				within(cellOf("Arroz", "Gama")).getByRole("button"),
			).toHaveTextContent("Melhor"),
		);
		expect(
			screen
				.getAllByRole("columnheader")
				.some((h) => h.textContent?.startsWith("Alfa")),
		).toBe(false);
		expect(screen.queryByText(/Mostrando/)).not.toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "Todos" }));
		await waitFor(() =>
			expect(
				within(cellOf("Arroz", "Alfa")).getByRole("button"),
			).toHaveTextContent("Melhor"),
		);
	});

	it("clicar em um preço que não é o melhor escolhe aquele fornecedor e marca a linha", async () => {
		await openDesk();
		fireEvent.click(within(cellOf("Arroz", "Delta")).getByRole("button"));
		expect(checkbox("Arroz")).toBeChecked();
		expect(
			within(cellOf("Arroz", "Delta")).getByRole("button"),
		).toHaveAttribute("aria-pressed", "true");
		fireEvent.click(screen.getByRole("button", { name: /^Solicitar pedido/ }));
		await screen.findByRole("status");
		const call = fetchMock.mock.calls.find(
			(c) => c[0] === "/api/pre-order/create-batch",
		);
		const body = JSON.parse(
			String(((call ?? [])[1] as RequestInit | undefined)?.body),
		);
		expect(body.groups).toEqual([
			{ supplierId: "s4", selectedMatches: ["m1"], quantities: { m1: 3 } },
		]);
	});

	it("ocultar o fornecedor escolhido volta para o vencedor da linha", async () => {
		await openDesk();
		fireEvent.click(checkbox("Feijão")); // Beta vence
		fireEvent.click(chip("Beta"));
		await waitFor(() =>
			expect(
				within(cellOf("Feijão", "Alfa")).getByRole("button"),
			).toHaveTextContent("Melhor"),
		);
		expect(checkbox("Feijão")).toBeChecked();
		expect(
			within(cellOf("Feijão", "Alfa")).getByRole("button"),
		).toHaveAttribute("aria-pressed", "true");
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

	it("a observação não passa do limite que a API aceita", async () => {
		await openDesk();
		expect(
			screen.getByPlaceholderText("Observações (opcional)"),
		).toHaveAttribute("maxlength", String(MAX_NOTES));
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

	describe("mais de 3 fornecedores ligados, vencedor fora das colunas", () => {
		beforeEach(() => {
			comparisonData = cappedComparison;
		});

		function lastCell(name: string) {
			const cells = rowOf(name).querySelectorAll("td");
			return cells[cells.length - 1] as HTMLElement;
		}

		it("mantém 3 colunas e conta a oferta do fornecedor fora delas", async () => {
			await openDesk();
			const headers = screen
				.getAllByRole("columnheader")
				.map((h) => h.textContent ?? "");
			expect(headers.some((h) => h.startsWith("Zeta"))).toBe(false);
			expect(headers[headers.length - 1]).toBe("Melhor oferta");
			expect(
				screen.getByText(/Mostrando 3 de 4 fornecedores/),
			).toBeInTheDocument();
			expect(
				screen.getByText(/8 com oferta · 0 sem oferta/),
			).toBeInTheDocument();
		});

		it("produto só do fornecedor fora das colunas não vira Sem oferta", async () => {
			await openDesk();
			expect(checkbox("Vinagre Exclusivo")).toBeEnabled();
			const row = rowOf("Vinagre Exclusivo");
			expect(within(row).queryByText(/Sem oferta/)).not.toBeInTheDocument();
			expect(
				within(row).queryByRole("button", { name: /Buscar manualmente/ }),
			).not.toBeInTheDocument();
			expect(lastCell("Vinagre Exclusivo")).toHaveTextContent("Zeta");
			expect(lastCell("Vinagre Exclusivo")).toHaveTextContent("R$ 2,00");
		});

		it("não dá o selo Melhor a um preço exibido que não é o menor", async () => {
			await openDesk();
			const shown = within(cellOf("Óleo", "Alfa")).getByRole("button");
			expect(shown).toHaveTextContent("R$ 9,00");
			expect(shown).not.toHaveTextContent("Melhor");
			const best = within(lastCell("Óleo")).getByRole("button", {
				name: /menor preço de Zeta/,
			});
			expect(best).toHaveTextContent("R$ 5,00");
			expect(lastCell("Óleo")).toHaveTextContent("Zeta");
			// Vencedor com coluna própria: só o nome na coluna Melhor oferta.
			expect(lastCell("Arroz")).toHaveTextContent("Alfa");
			expect(
				within(lastCell("Arroz")).queryByRole("button"),
			).not.toBeInTheDocument();
		});

		it("Marcar todos escolhe o menor preço e o pedido leva o que está marcado", async () => {
			await openDesk();
			fireEvent.click(screen.getByRole("button", { name: "Marcar todos" }));
			expect(screen.getByText(/8 marcado\(s\)/)).toBeInTheDocument();
			expect(within(lastCell("Óleo")).getByRole("button")).toHaveAttribute(
				"aria-pressed",
				"true",
			);
			expect(
				within(cellOf("Óleo", "Alfa")).getByRole("button"),
			).toHaveAttribute("aria-pressed", "false");
			expect(
				screen.queryByText(/acima do melhor preço/),
			).not.toBeInTheDocument();
			fireEvent.click(
				screen.getByRole("button", { name: "Solicitar pedido (8 itens)" }),
			);
			await screen.findByRole("status");
			const call = fetchMock.mock.calls.find(
				(c) => c[0] === "/api/pre-order/create-batch",
			);
			const body = JSON.parse(
				String(((call ?? [])[1] as RequestInit | undefined)?.body),
			);
			expect(body.groups).toContainEqual({
				supplierId: "s5",
				selectedMatches: ["z1", "z2"],
				quantities: { z1: 3, z2: 3 },
			});
			expect(body.groups).toContainEqual({
				supplierId: "s1",
				selectedMatches: ["a1", "a2"],
				quantities: { a1: 3, a2: 3 },
			});
		});

		it("marcar a linha escolhe o vencedor fora das colunas; ainda dá para trocar", async () => {
			await openDesk();
			fireEvent.click(checkbox("Óleo"));
			expect(within(lastCell("Óleo")).getByRole("button")).toHaveAttribute(
				"aria-pressed",
				"true",
			);
			fireEvent.click(within(cellOf("Óleo", "Alfa")).getByRole("button"));
			expect(within(lastCell("Óleo")).getByRole("button")).toHaveAttribute(
				"aria-pressed",
				"false",
			);
			expect(
				within(rowOf("Óleo")).getByText(/\+R\$\s*4,00 acima do melhor preço/),
			).toBeInTheDocument();
		});

		it("desligar o fornecedor no filtro tira a oferta dele da linha", async () => {
			await openDesk();
			fireEvent.click(chip("Zeta"));
			await waitFor(() =>
				expect(
					screen.getByText(/7 com oferta · 1 sem oferta/),
				).toBeInTheDocument(),
			);
			expect(checkbox("Vinagre Exclusivo")).toBeDisabled();
			const row = rowOf("Vinagre Exclusivo");
			expect(
				within(row).getByText("Sem oferta dos fornecedores selecionados"),
			).toBeInTheDocument();
			expect(
				within(row).queryByRole("button", { name: /Buscar manualmente/ }),
			).not.toBeInTheDocument();
			expect(
				within(cellOf("Óleo", "Alfa")).getByRole("button"),
			).toHaveTextContent("Melhor");
		});
	});

	describe("dois fornecedores: ocultar e voltar o mais barato", () => {
		// Só dois fornecedores, e Alfa vence as duas linhas: sem um terceiro para
		// tomar o lugar, nada devolve a linha a Alfa por acaso.
		beforeEach(() => {
			comparisonData = {
				...comparison,
				totalProducts: 2,
				matchedProducts: 2,
				unmatchedProducts: 0,
				matches: [
					match("m1", "Arroz", [offer("o1", alfa, 10), offer("o2", beta, 15)]),
					match("m2", "Feijão", [offer("o3", alfa, 20), offer("o4", beta, 29)]),
				],
			};
		});

		async function hideAndShowAlfa() {
			fireEvent.click(chip("Alfa"));
			await waitFor(() =>
				expect(
					screen
						.getAllByRole("columnheader")
						.some((h) => h.textContent?.startsWith("Alfa")),
				).toBe(false),
			);
			fireEvent.click(
				screen.getByRole("button", { name: "Alfa", pressed: false }),
			);
			await waitFor(() =>
				expect(
					within(cellOf("Arroz", "Alfa")).getByRole("button"),
				).toHaveTextContent("Melhor"),
			);
		}

		function pressed(product: string, supplier: string) {
			return within(cellOf(product, supplier))
				.getByRole("button")
				.getAttribute("aria-pressed");
		}

		it("ocultar e voltar um fornecedor não prende as linhas no mais caro", async () => {
			await openDesk();
			await hideAndShowAlfa();
			expect(
				screen.queryByText(/acima do melhor preço/),
			).not.toBeInTheDocument();
			fireEvent.click(screen.getByRole("button", { name: "Marcar todos" }));
			expect(
				within(cellOf("Arroz", "Alfa")).getByRole("button"),
			).toHaveAttribute("aria-pressed", "true");
			expect(
				screen.queryByText(/acima do melhor preço/),
			).not.toBeInTheDocument();
		});

		it("linhas já marcadas no vencedor voltam para ele quando reaparece", async () => {
			await openDesk();
			fireEvent.click(screen.getByRole("button", { name: "Marcar todos" }));
			await hideAndShowAlfa();
			expect(checkbox("Arroz")).toBeChecked();
			expect(checkbox("Feijão")).toBeChecked();
			expect(pressed("Arroz", "Alfa")).toBe("true");
			expect(pressed("Feijão", "Alfa")).toBe("true");
			expect(
				screen.queryByText(/acima do melhor preço/),
			).not.toBeInTheDocument();
		});

		it("Desmarcar todos e Marcar todos voltam ao menor preço depois do filtro", async () => {
			await openDesk();
			fireEvent.click(screen.getByRole("button", { name: "Marcar todos" }));
			fireEvent.click(chip("Alfa"));
			await waitFor(() => expect(pressed("Arroz", "Beta")).toBe("true"));
			fireEvent.click(screen.getByRole("button", { name: "Desmarcar todos" }));
			fireEvent.click(
				screen.getByRole("button", { name: "Alfa", pressed: false }),
			);
			await waitFor(() =>
				expect(
					within(cellOf("Arroz", "Alfa")).getByRole("button"),
				).toHaveTextContent("Melhor"),
			);
			fireEvent.click(screen.getByRole("button", { name: "Marcar todos" }));
			expect(pressed("Arroz", "Alfa")).toBe("true");
			expect(pressed("Feijão", "Alfa")).toBe("true");
			expect(
				screen.queryByText(/acima do melhor preço/),
			).not.toBeInTheDocument();
		});

		it("o fornecedor que o comprador clicou continua escolhido ao mexer em outro filtro", async () => {
			await openDesk();
			fireEvent.click(within(cellOf("Arroz", "Beta")).getByRole("button"));
			await hideAndShowAlfa();
			expect(pressed("Arroz", "Beta")).toBe("true");
			expect(
				within(rowOf("Arroz")).getByText(/\+R\$\s*5,00 acima do melhor preço/),
			).toBeInTheDocument();
		});
	});

	it("empate de preço: o verde fica na coluna exibida, não no fornecedor sem coluna", async () => {
		// Alfa, Beta e Gama vencem 2 linhas cada e ficam com as 3 colunas; Delta
		// está ligado, sem coluna, e empata com Gama em "Empate".
		comparisonData = {
			...cappedComparison,
			totalProducts: 7,
			matchedProducts: 7,
			matches: [
				...cappedComparison.matches.filter((m) => !m.id.startsWith("z")),
				match("e1", "Empate", [offer("e1g", gama, 3), offer("e1d", delta, 3)]),
			],
		};
		await openDesk();
		const headers = screen
			.getAllByRole("columnheader")
			.map((h) => h.textContent ?? "");
		expect(headers.some((h) => h.startsWith("Gama"))).toBe(true);
		expect(headers.some((h) => h.startsWith("Delta"))).toBe(false);
		const tied = within(cellOf("Empate", "Gama")).getByRole("button");
		expect(tied).toHaveTextContent("R$ 3,00");
		expect(tied).toHaveTextContent("Melhor");
		expect(tied).toHaveClass("text-success-strong");
		const cells = rowOf("Empate").querySelectorAll("td");
		const last = cells[cells.length - 1] as HTMLElement;
		expect(last).toHaveTextContent("Gama");
		expect(within(last).queryByRole("button")).not.toBeInTheDocument();
		fireEvent.click(checkbox("Empate"));
		expect(tied).toHaveAttribute("aria-pressed", "true");
		fireEvent.click(checkbox("Empate"));
		fireEvent.click(screen.getByRole("button", { name: "Marcar todos" }));
		expect(
			within(cellOf("Empate", "Gama")).getByRole("button"),
		).toHaveAttribute("aria-pressed", "true");
	});

	it("Valor Total soma menor preço × quantidade", async () => {
		await openDesk();
		// Arroz 10 × 3 + Feijão 7 × 3
		const card = screen.getByText("Valor Total").parentElement;
		expect(card).toHaveTextContent("R$ 51,00");
		fireEvent.change(
			screen.getByRole("spinbutton", { name: "Quantidade de Arroz" }),
			{ target: { value: "5" } },
		);
		expect(card).toHaveTextContent("R$ 71,00");
	});

	it("informa quantos pedidos serão criados e quem responde", async () => {
		await openDesk();
		fireEvent.click(screen.getByRole("button", { name: "Marcar todos" }));
		expect(
			screen.getByText(/Serão criados 2 pedido\(s\), um por fornecedor/),
		).toBeInTheDocument();
		expect(screen.getByText(/resposta do representante/)).toBeInTheDocument();
		expect(
			screen.queryByText(/Os fornecedores\s+respondem/),
		).not.toBeInTheDocument();
	});

	it("associação manual mantém marcações, fornecedor escolhido e quantidades", async () => {
		await openDesk();
		fireEvent.click(checkbox("Feijão"));
		fireEvent.click(within(cellOf("Arroz", "Beta")).getByRole("button"));
		fireEvent.change(
			screen.getByRole("spinbutton", { name: "Quantidade de Arroz" }),
			{ target: { value: "7" } },
		);
		comparisonData = {
			...comparison,
			matchedProducts: 3,
			unmatchedProducts: 0,
			matches: comparison.matches.map((m) =>
				m.id === "m0"
					? match("m0", "Produto Sem Oferta", [offer("o9", gama, 4)])
					: m,
			),
		};
		fireEvent.click(
			within(rowOf("Produto Sem Oferta")).getByRole("button", {
				name: /Buscar manualmente/,
			}),
		);
		fireEvent.click(
			await screen.findByRole("button", { name: "associar no diálogo" }),
		);
		await waitFor(() =>
			expect(
				screen.getByText(/3 com oferta · 0 sem oferta/),
			).toBeInTheDocument(),
		);
		expect(checkbox("Arroz")).toBeChecked();
		expect(checkbox("Feijão")).toBeChecked();
		expect(within(cellOf("Arroz", "Beta")).getByRole("button")).toHaveAttribute(
			"aria-pressed",
			"true",
		);
		expect(
			screen.getByRole("spinbutton", { name: "Quantidade de Arroz" }),
		).toHaveValue(7);
		// A linha recém-associada entra desmarcada, pronta para marcar.
		expect(checkbox("Produto Sem Oferta")).toBeEnabled();
		expect(checkbox("Produto Sem Oferta")).not.toBeChecked();
		expect(
			screen.getByRole("button", { name: "Solicitar pedido (2 itens)" }),
		).toBeEnabled();
	});

	it("comparar outra lista limpa o aviso de pedidos enviados e troca o banner", async () => {
		uploads = [upload("up1", "lista-a.csv"), upload("up2", "lista-b.csv")];
		await openDesk();
		fireEvent.click(screen.getByRole("button", { name: "Marcar todos" }));
		fireEvent.click(
			screen.getByRole("button", { name: "Solicitar pedido (2 itens)" }),
		);
		await screen.findByRole("status");
		const [lists] = screen.getAllByRole("combobox");
		if (!lists) throw new Error("seletor de lista ausente");
		fireEvent.keyDown(lists, { key: "Enter" });
		fireEvent.click(
			await screen.findByRole("option", { name: /lista-b\.csv/ }),
		);
		fireEvent.click(screen.getByRole("button", { name: "Comparar Preços" }));
		await waitFor(() =>
			expect(screen.getByTestId("banner")).toHaveTextContent("up2"),
		);
		await screen.findByRole("table");
		expect(screen.queryByRole("status")).not.toBeInTheDocument();
	});
});
