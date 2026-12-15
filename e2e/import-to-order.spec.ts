import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { loginAs } from "./helpers/auth";
import {
	CompareScreen,
	ITEM_CABLE,
	ITEM_LANTERN,
	ITEM_PUMP,
	ResponsePanel,
	runFixture,
	SUPPLIER_ONE,
	SUPPLIER_TWO,
	type SubmittedOrder,
} from "./helpers/import-to-order";

/**
 * Importação → comparação → Pedidos → respostas (feature import-to-order).
 *
 * Dados isolados: fornecedores "Fornecedor E2E Um/Dois" (SKUs próprios) criados
 * por scripts/e2e-import-fixture.cjs e removidos no afterAll — e, como rede de
 * segurança, por scripts/cleanup-e2e.cjs (e2e:cleanup). O upload
 * `compra-pedido.csv`, a comparação e os Pedidos entram na mesma limpeza.
 *
 * Preços (unitário): Lanterna  Um 10 · Dois 9   | Bomba  Um 20 · Dois 22
 *                    Cabo      Um 30 · Dois 28
 */
const FIXTURE = join(__dirname, "fixtures", "compra-pedido.csv");

test.describe
	.serial("importação → comparação → Pedidos → respostas", () => {
		test.beforeAll(() => {
			runFixture("setup");
		});
		test.afterAll(() => {
			runFixture("teardown");
		});

		let buyerPage: Page;
		let uploadUrl = "";
		// Pedidos: A confirmado · B parcial · C recusado · D cancelado pelo comprador.
		let orderA: SubmittedOrder;
		let orderB: SubmittedOrder;
		let orderC: SubmittedOrder;
		let orderD: SubmittedOrder;
		let forecastA = "";
		let forecastB = "";
		const errors: string[] = [];

		test.beforeAll(async ({ browser }) => {
			const ctx = await browser.newContext();
			buyerPage = await ctx.newPage();
			buyerPage.on("pageerror", (e) => errors.push(e.message));
			await loginAs(buyerPage, "comprador@demo.com");
		});
		test.afterAll(async () => {
			await buyerPage.context().close();
		});

		test("importa a lista e cai na comparação com 1 erro, 1 sem oferta e nada marcado", async () => {
			const page = buyerPage;
			await page.goto("/client/upload");
			await page.locator('input[type="file"]').setInputFiles({
				name: "compra-pedido.csv",
				mimeType: "text/csv",
				buffer: readFileSync(FIXTURE),
			});

			await page.waitForURL(/\/client\/compare\?uploadId=[^&]+/, {
				timeout: 60_000,
			});
			uploadUrl = page.url();

			const compare = new CompareScreen(page);
			await expect(
				page.getByText(/1 linha\(s\) não foram importadas/),
			).toBeVisible({ timeout: 30_000 });
			await expect(page.getByText(/3 com oferta · 1 sem oferta/)).toBeVisible({
				timeout: 30_000,
			});

			// D-4: a comparação abre com NADA marcado.
			for (const item of [ITEM_LANTERN, ITEM_PUMP, ITEM_CABLE]) {
				await expect(compare.checkbox(item)).not.toBeChecked();
			}
			await expect(compare.requestButton).toBeDisabled();
			await expect(compare.requestButton).toHaveText(
				/Solicitar pedido \(0 itens\)/,
			);

			// Item sem oferta: marcação desabilitada.
			await expect(
				page.getByRole("checkbox", { name: /Incluir Item Fantasma/ }),
			).toBeDisabled();
		});

		test("ocultar fornecedor recalcula o vencedor da linha (e reaparece ao reexibir)", async () => {
			const page = buyerPage;
			const compare = new CompareScreen(page);

			await expect(compare.bestOffer(ITEM_LANTERN)).toHaveAccessibleName(
				new RegExp(SUPPLIER_TWO),
			);
			await expect(compare.bestOffer(ITEM_PUMP)).toHaveAccessibleName(
				new RegExp(SUPPLIER_ONE),
			);

			await compare.toggleSupplier(SUPPLIER_TWO);
			await expect(compare.bestOffer(ITEM_LANTERN)).toHaveAccessibleName(
				new RegExp(SUPPLIER_ONE),
			);
			await expect(compare.bestOffer(ITEM_CABLE)).toHaveAccessibleName(
				new RegExp(SUPPLIER_ONE),
			);
			await expect(compare.supplierChip(SUPPLIER_TWO)).toHaveAttribute(
				"aria-pressed",
				"false",
			);

			// AC4: a visibilidade é estado da tela — recarregar restaura tudo.
			await page.reload();
			await expect(compare.bestOffer(ITEM_LANTERN)).toHaveAccessibleName(
				new RegExp(SUPPLIER_TWO),
				{ timeout: 30_000 },
			);
		});

		test("marca itens, troca um para outro fornecedor e solicita 2 Pedidos (1 por fornecedor)", async () => {
			const page = buyerPage;
			const compare = new CompareScreen(page);

			await compare.markAll();
			for (const item of [ITEM_LANTERN, ITEM_PUMP, ITEM_CABLE]) {
				await expect(compare.checkbox(item)).toBeChecked();
			}
			await expect(compare.requestButton).toHaveText(
				/Solicitar pedido \(3 itens\)/,
			);

			// Lanterna e Cabo estariam no Dois; troca o Cabo para o Um.
			await compare.offer(ITEM_CABLE, SUPPLIER_ONE).click();
			await expect(compare.requestButton).toHaveText(
				/Solicitar pedido \(3 itens\)/,
			);

			const orders = await compare.submit();
			expect(orders).toHaveLength(2);
			const one = orders.find((o) => o.supplierName === SUPPLIER_ONE);
			const two = orders.find((o) => o.supplierName === SUPPLIER_TWO);
			if (!one || !two) throw new Error("um Pedido por fornecedor esperado");
			expect(one.itemCount).toBe(2); // Bomba + Cabo
			expect(two.itemCount).toBe(1); // Lanterna
			orderB = one;
			orderA = two;

			const banner = page.getByRole("status");
			await expect(banner).toContainText("2 pedido(s) enviado(s) — em análise");
			await expect(banner.getByRole("listitem")).toHaveCount(2);
			await expect(banner).toContainText(SUPPLIER_ONE);
			await expect(banner).toContainText(SUPPLIER_TWO);

			// Após enviar, a seleção é limpa (sem reenvio acidental).
			await expect(compare.checkbox(ITEM_LANTERN)).not.toBeChecked();
			await expect(compare.requestButton).toBeDisabled();
		});

		test("novo pedido do mesmo item cria Pedidos independentes (C recusa, D cancelamento)", async () => {
			const page = buyerPage;
			const compare = new CompareScreen(page);

			await compare.checkbox(ITEM_LANTERN).check();
			const [c] = await compare.submit();
			if (!c) throw new Error("Pedido C esperado");
			orderC = c;
			expect(orderC.supplierName).toBe(SUPPLIER_TWO);

			await compare.checkbox(ITEM_LANTERN).check();
			await compare.offer(ITEM_LANTERN, SUPPLIER_ONE).click();
			const [d] = await compare.submit();
			if (!d) throw new Error("Pedido D esperado");
			orderD = d;
			expect(orderD.supplierName).toBe(SUPPLIER_ONE);

			const ids = new Set([orderA.id, orderB.id, orderC.id, orderD.id]);
			expect(ids.size, "4 Pedidos distintos").toBe(4);
		});

		test("representante: confirma A com previsão, confirma B parcialmente, recusa C com motivo", async ({
			browser,
		}) => {
			const ctx = await browser.newContext();
			const rep = await ctx.newPage();
			const repErrors: string[] = [];
			rep.on("pageerror", (e) => repErrors.push(e.message));
			try {
				await loginAs(rep, "representante@demo.com");
				const panel = new ResponsePanel(rep);

				// A — confirmar exige data; localizado pela busca da lista.
				await rep.goto("/supplier/pre-orders");
				await rep
					.getByPlaceholder("Buscar por cliente ou nº...")
					.fill(orderA.id.slice(-8));
				const row = rep.locator("tbody tr");
				await expect(row).toHaveCount(1, { timeout: 15_000 });
				await expect(row.first()).toContainText("Em análise");
				await row.first().click();
				await rep.waitForURL(`**/supplier/pre-orders/${orderA.id}`);
				await expect(panel.submit("Confirmar pedido")).toBeDisabled();
				forecastA = await panel.pickForecast();
				await expect(panel.submit("Confirmar pedido")).toBeEnabled();
				await panel.submit("Confirmar pedido").click();
				await expect(rep.getByText("Confirmado").first()).toBeVisible({
					timeout: 15_000,
				});
				await expect(rep.getByText(forecastA).first()).toBeVisible();

				// B — parcial: Cabo fica "Não atendido" com motivo.
				await rep.goto(`/supplier/pre-orders/${orderB.id}`);
				await panel.mode("Confirmar parcialmente").click();
				forecastB = await panel.pickForecast();
				await rep.getByRole("checkbox", { name: ITEM_CABLE }).uncheck();
				await rep.getByLabel("Motivo").fill("Sem estoque do cabo");
				await panel.submit("Confirmar parcialmente").click();
				await expect(rep.getByText("Parcial").first()).toBeVisible({
					timeout: 15_000,
				});
				await expect(
					rep.getByText("Não atendido", { exact: true }),
				).toBeVisible();
				await expect(rep.getByText("Sem estoque do cabo")).toBeVisible();

				// C — recusar exige motivo.
				await rep.goto(`/supplier/pre-orders/${orderC.id}`);
				await panel.mode("Recusar").click();
				await expect(panel.submit("Recusar pedido")).toBeDisabled();
				await rep.getByLabel("Motivo da recusa").fill("Fora da linha");
				await expect(panel.submit("Recusar pedido")).toBeEnabled();
				await panel.submit("Recusar pedido").click();
				await expect(rep.getByText("Recusado").first()).toBeVisible({
					timeout: 15_000,
				});
				expect(repErrors, repErrors.join("\n")).toEqual([]);
			} finally {
				await ctx.close();
			}
		});

		test("comprador vê status, previsão, Não atendido e motivo da recusa", async () => {
			const page = buyerPage;

			await page.goto(`/client/pre-orders/${orderA.id}`);
			await expect(page.getByText("Confirmado").first()).toBeVisible({
				timeout: 15_000,
			});
			await expect(page.getByText("Previsão de entrega")).toBeVisible();
			await expect(page.getByText(forecastA).first()).toBeVisible();

			await page.goto(`/client/pre-orders/${orderB.id}`);
			await expect(page.getByText("Parcial").first()).toBeVisible({
				timeout: 15_000,
			});
			await expect(page.getByText(forecastB).first()).toBeVisible();
			await expect(
				page.getByText("Não atendido", { exact: true }),
			).toBeVisible();
			await expect(page.getByText("Sem estoque do cabo")).toBeVisible();
			await expect(page.getByText("Atendido", { exact: true })).toBeVisible();

			await page.goto(`/client/pre-orders/${orderC.id}`);
			await expect(page.getByText("Recusado").first()).toBeVisible({
				timeout: 15_000,
			});
			await expect(page.getByText("Fora da linha")).toBeVisible();
		});

		test("comprador cancela Pedido em análise; Pedido confirmado não pode ser cancelado", async () => {
			const page = buyerPage;

			// D ainda em análise: cancela.
			await page.goto(`/client/pre-orders/${orderD.id}`);
			await page.getByRole("button", { name: "Cancelar pedido" }).click();
			await page
				.getByRole("button", { name: "Confirmar cancelamento" })
				.click();
			await expect(page.getByText("Cancelado").first()).toBeVisible({
				timeout: 15_000,
			});
			await expect(
				page.getByRole("button", { name: "Cancelar pedido" }),
			).toHaveCount(0);

			// A confirmado: sem botão e a API recusa (409).
			await page.goto(`/client/pre-orders/${orderA.id}`);
			await expect(page.getByText("Confirmado").first()).toBeVisible({
				timeout: 15_000,
			});
			await expect(
				page.getByRole("button", { name: "Cancelar pedido" }),
			).toHaveCount(0);
			const res = await page.request.post(
				`/api/pre-order/${orderA.id}/cancel`,
				{ data: {} },
			);
			expect(res.status()).toBe(409);
			const after = await page.request.get(`/api/pre-order/${orderA.id}`);
			const { preOrder } = (await after.json()) as {
				preOrder: { status: string };
			};
			expect(preOrder.status).toBe("FINALIZED");

			// D na lista do comprador aparece como Cancelado.
			await page.goto("/client/pre-orders");
			await page
				.getByPlaceholder("Buscar por fornecedor ou nº...")
				.fill(orderD.id.slice(-8));
			await expect(page.locator("tbody tr")).toHaveCount(1);
			await expect(page.locator("tbody tr").first()).toContainText("Cancelado");

			expect(errors, errors.join("\n")).toEqual([]);
			expect(uploadUrl).toContain("uploadId=");
		});
	});
