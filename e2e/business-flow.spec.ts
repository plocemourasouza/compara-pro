import { expect, test } from "@playwright/test";
import { loginAs } from "./helpers/auth";
import {
	CompareScreen,
	ITEM_LANTERN,
	importFixtureList,
	ResponsePanel,
	runFixture,
} from "./helpers/import-to-order";

// Fluxo de negócio ponta-a-ponta pela UI (gap antes coberto só por scripts/verify-cycle.cjs
// no nível de API). Cruza comprador → representante em sessões isoladas.
// Requisito novo (import-to-order): a comparação abre sem nada marcado, o
// comprador "Solicita pedido" (fica "Em análise") e o representante confirma
// com previsão de entrega. Usa a lista isolada (ver helpers/import-to-order.ts).
test.describe
	.serial("fluxo de negócio comprador→fornecedor (UI)", () => {
		test.beforeAll(() => runFixture("setup"));
		test.afterAll(() => runFixture("teardown"));

		test("comprador compara e solicita pedido; representante confirma com previsão", async ({
			browser,
		}) => {
			const buyerCtx = await browser.newContext();
			const supplierCtx = await browser.newContext();
			const buyerErrors: string[] = [];

			try {
				// ───────── comprador ─────────
				const buyer = await buyerCtx.newPage();
				buyer.on("pageerror", (e) => buyerErrors.push(e.message));

				await loginAs(buyer, "comprador@demo.com");
				await importFixtureList(buyer);
				await expect(
					buyer.getByText(/resultados da comparação/i),
				).toBeVisible();

				// Nada marcado até o comprador escolher.
				const compare = new CompareScreen(buyer);
				await expect(compare.requestButton).toBeDisabled();
				await compare.checkbox(ITEM_LANTERN).check();
				const [order] = await compare.submit();
				if (!order) throw new Error("um Pedido era esperado");

				await expect(buyer.getByRole("status")).toContainText(
					"pedido(s) enviado(s) — em análise",
				);
				expect(buyerErrors, buyerErrors.join("\n")).toEqual([]);

				// ───────── representante ─────────
				const sup = await supplierCtx.newPage();
				await loginAs(sup, "representante@demo.com");
				await sup.goto("/supplier/pre-orders");
				await expect(
					sup.getByRole("heading", { level: 1, name: /pedidos/i }),
				).toBeVisible({ timeout: 15_000 });

				await sup
					.getByPlaceholder("Buscar por cliente ou nº...")
					.fill(order.id.slice(-8));
				const row = sup.locator("tbody tr");
				await expect(row).toHaveCount(1, { timeout: 15_000 });
				await expect(row.first()).toContainText("Em análise");
				await row.first().click();

				await sup.waitForURL(/\/supplier\/pre-orders\/[^/]+$/, {
					timeout: 15_000,
				});
				// Confirmar exige a previsão de entrega.
				const panel = new ResponsePanel(sup);
				await expect(panel.submit("Confirmar pedido")).toBeDisabled();
				await panel.pickForecast();
				await panel.submit("Confirmar pedido").click();

				await expect(sup.getByText("Confirmado").first()).toBeVisible({
					timeout: 15_000,
				});
			} finally {
				await buyerCtx.close();
				await supplierCtx.close();
			}
		});
	});
