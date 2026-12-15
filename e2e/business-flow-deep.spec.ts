import { expect, test } from "@playwright/test";
import { loginAs } from "./helpers/auth";
import {
	CompareScreen,
	ITEM_CABLE,
	ITEM_LANTERN,
	ITEM_PUMP,
	importFixtureList,
	ResponsePanel,
	runFixture,
	SUPPLIER_ONE,
	SUPPLIER_TWO,
} from "./helpers/import-to-order";

/**
 * Fluxo profundo comprador→representante pela UI — o "E2E profundo" do
 * backlog. `business-flow.spec.ts` cobre o caminho superficialmente e
 * `compare-manual-parecer.spec.ts` cobre o parecer na tela e o override; este
 * teste NÃO repete essas asserções.
 *
 * O que soma:
 *  - o parecer é conferido contra os FATOS da comparação via API (não só "o
 *    texto aparece"), provando que o motor determinístico (parecer-facts.ts)
 *    rodou sobre os dados certos;
 *  - o override manual é exercitado de forma REVERSÍVEL (1 Pedido → 2 → 1),
 *    provando que o agrupamento por fornecedor recalcula de verdade;
 *  - o Pedido é identificado pelo ID devolvido pela criação (não "a primeira
 *    linha"), localizado na lista do representante pela busca (ref = últimos 8
 *    chars do id) e o status final (Confirmado + previsão) é lido por API.
 *
 * Requisito novo (import-to-order): a comparação nasce da importação da lista
 * isolada (fornecedores "Fornecedor E2E *", ver helpers/import-to-order.ts),
 * abre sem nada marcado, o Pedido é solicitado ("Em análise") e o
 * representante confirma com previsão de entrega. Antes: select da "primeira
 * lista" (hoje a importação real do comprador, 500 itens), tudo pré-marcado,
 * combobox de fornecedor e "Aprovar" sem data.
 *
 * Limpeza: a fixture inteira (fornecedores, upload, comparação, Pedidos,
 * notificações) sai no afterAll por `runFixture("teardown")`, e por
 * scripts/cleanup-e2e.cjs como rede de segurança.
 */

/** Lê quantos Pedidos o resumo "Solicitar pedido" vai gerar (1 linha por fornecedor). */
function groupRows(page: import("@playwright/test").Page) {
	return page.getByText(/\d+ item\(ns\) · R\$/);
}

test.describe
	.serial("fluxo profundo comprador→representante (UI, ponta-a-ponta)", () => {
		test.beforeAll(() => runFixture("setup"));
		test.afterAll(() => runFixture("teardown"));

		test("comprador compara, parecer bate com os fatos, Pedido identificado por ID e status final verificado por API", async ({
			browser,
		}) => {
			let comparisonId = "";
			let preOrderId = "";

			const buyerCtx = await browser.newContext();
			const repCtx = await browser.newContext();
			const buyerErrors: string[] = [];
			const repErrors: string[] = [];

			try {
				// ───────── comprador: importa, confere o parecer, solicita o Pedido ─────────
				const buyer = await buyerCtx.newPage();
				buyer.on("pageerror", (e) => buyerErrors.push(e.message));

				await loginAs(buyer, "comprador@demo.com");
				const comparisonResponse = buyer.waitForResponse(
					(r) =>
						/\/api\/comparison\/[^/]+$/.test(new URL(r.url()).pathname) &&
						r.request().method() === "GET",
				);
				await importFixtureList(buyer);
				const comparisonJson = (await (await comparisonResponse).json()) as {
					comparison?: { id?: string };
					id?: string;
				};
				comparisonId = comparisonJson.comparison?.id ?? comparisonJson.id ?? "";
				expect(comparisonId, "a comparação carregada deve ter um ID").not.toBe(
					"",
				);

				await expect(buyer.getByText(/parecer da operação/i)).toBeVisible({
					timeout: 30_000,
				});

				// O parecer é conferido contra os fatos reais da comparação (lista
				// isolada: Lanterna e Cabo mais baratos no Dois, Bomba no Um; 1 item
				// sem match).
				const parecerRes = await buyer.request.get(
					`/api/comparison/${comparisonId}/parecer`,
				);
				expect(
					parecerRes.ok(),
					"GET do parecer deve responder 200",
				).toBeTruthy();
				const { parecer } = (await parecerRes.json()) as {
					parecer: {
						totais: {
							totalProdutos: number;
							produtosComMatch: number;
							produtosSemMatch: number;
							fornecedorMaisVantajoso: { nome: string; itens: number } | null;
						};
						geradoEm: string;
					};
				};
				expect(parecer.totais.totalProdutos).toBe(4);
				expect(parecer.totais.produtosComMatch).toBe(3);
				expect(parecer.totais.produtosSemMatch).toBe(1);
				expect(parecer.totais.fornecedorMaisVantajoso?.nome).toBe(SUPPLIER_TWO);
				expect(parecer.totais.fornecedorMaisVantajoso?.itens).toBe(2);
				expect(Date.now() - new Date(parecer.geradoEm).getTime()).toBeLessThan(
					5 * 60_000,
				);

				// Override manual (reversível): marca os 3 itens (melhor oferta de cada
				// um → 2 Pedidos: Dois com Lanterna+Cabo, Um com Bomba), troca o Cabo
				// para o Um (Dois: 1 · Um: 2 — ainda 2 Pedidos), troca a Lanterna
				// também (tudo no Um → 1 Pedido) e volta: o agrupamento recalcula de
				// verdade, sem deixar Pedido órfão.
				const compare = new CompareScreen(buyer);
				await expect(compare.requestButton).toBeDisabled(); // nada marcado
				await compare.markAll();
				await expect(groupRows(buyer)).toHaveCount(2);

				await compare.offer(ITEM_LANTERN, SUPPLIER_ONE).click();
				await compare.offer(ITEM_CABLE, SUPPLIER_ONE).click();
				await expect(groupRows(buyer)).toHaveCount(1);

				await compare.offer(ITEM_LANTERN, SUPPLIER_TWO).click();
				await expect(groupRows(buyer)).toHaveCount(2);

				// Estado final a pedir: Lanterna no Dois; Bomba e Cabo no Um.
				const orders = await compare.submit();
				expect(orders, "um Pedido por fornecedor").toHaveLength(2);
				const forOne = orders.find((o) => o.supplierName === SUPPLIER_ONE);
				const forTwo = orders.find((o) => o.supplierName === SUPPLIER_TWO);
				expect(forOne?.itemCount).toBe(2);
				expect(forTwo?.itemCount).toBe(1);
				preOrderId = forOne?.id ?? "";
				expect(preOrderId).not.toBe("");
				await expect(buyer.getByRole("status")).toContainText(
					"2 pedido(s) enviado(s) — em análise",
				);

				// Estado real pós-criação, não assumido pela tela.
				const createdDetail = await buyer.request.get(
					`/api/pre-order/${preOrderId}`,
				);
				expect(createdDetail.ok()).toBeTruthy();
				const { preOrder: createdPreOrder } = (await createdDetail.json()) as {
					preOrder: {
						status: string;
						supplier: { name: string };
						itemCount: number;
					};
				};
				expect(createdPreOrder.status).toBe("ACTIVE");
				expect(createdPreOrder.supplier.name).toBe(SUPPLIER_ONE);
				expect(createdPreOrder.itemCount).toBe(2);

				expect(buyerErrors, buyerErrors.join("\n")).toEqual([]);

				// ───────── representante: localiza ESSE Pedido, confirma com previsão ─────────
				const rep = await repCtx.newPage();
				rep.on("pageerror", (e) => repErrors.push(e.message));

				await loginAs(rep, "representante@demo.com");
				await rep.goto("/supplier/pre-orders");
				await expect(
					rep.getByRole("heading", { level: 1, name: /pedidos/i }),
				).toBeVisible({ timeout: 15_000 });

				const ref = preOrderId.slice(-8);
				await rep.getByPlaceholder("Buscar por cliente ou nº...").fill(ref);

				const rows = rep.locator("tbody tr");
				await expect(rows).toHaveCount(1, { timeout: 15_000 });
				await expect(rows.first()).toContainText("Em análise");
				await expect(rows.first()).toContainText("Comprador Demo");
				await rows.first().click();

				await rep.waitForURL(`**/supplier/pre-orders/${preOrderId}`, {
					timeout: 15_000,
				});
				await expect(
					rep.getByRole("heading", { level: 1, name: `Pedido #${ref}` }),
				).toBeVisible();
				await expect(rep.getByText(ITEM_PUMP)).toBeVisible({
					timeout: 10_000,
				});

				const panel = new ResponsePanel(rep);
				const respondResponse = rep.waitForResponse(
					(r) =>
						r.url().includes(`/api/pre-order/${preOrderId}/respond`) &&
						r.request().method() === "POST",
				);
				const forecast = await panel.pickForecast();
				await panel.submit("Confirmar pedido").click();
				expect((await respondResponse).status()).toBe(200);

				await expect(rep.getByText("Confirmado").first()).toBeVisible({
					timeout: 15_000,
				});

				// Status final verificado por API — não assumido a partir do toast.
				const finalDetail = await rep.request.get(
					`/api/pre-order/${preOrderId}`,
				);
				expect(finalDetail.ok()).toBeTruthy();
				const { preOrder: finalPreOrder } = (await finalDetail.json()) as {
					preOrder: {
						status: string;
						respondedAt: string | null;
						deliveryForecast: string | null;
					};
				};
				expect(finalPreOrder.status).toBe("FINALIZED");
				expect(finalPreOrder.respondedAt).not.toBeNull();
				const [dd, mm, yyyy] = forecast.split("/");
				expect(finalPreOrder.deliveryForecast).toContain(`${yyyy}-${mm}-${dd}`);

				expect(repErrors, repErrors.join("\n")).toEqual([]);
			} finally {
				await buyerCtx.close();
				await repCtx.close();
			}
			expect(comparisonId).not.toBe("");
		});
	});
