import { expect, test } from "@playwright/test";
import { loginAs } from "./helpers/auth";
import {
	CompareScreen,
	ITEM_LANTERN,
	importFixtureList,
	runFixture,
	SUPPLIER_ONE,
} from "./helpers/import-to-order";

// #2 (F6 AC-07) match manual de produto sem correspondência pela UI, e
// #3 (T-08) parecer renderiza no fluxo + override de fornecedor confirma pedido.
// Ambos partem do mesmo setup: comprador importa a lista isolada (fornecedores
// "Fornecedor E2E *") e cai em /client/compare?uploadId=.
//
// Requisito novo (import-to-order): a comparação nasce de uma importação, abre
// sem nada marcado e o pedido é "Solicitar pedido" (antes: select + "Comparar
// preços" + "Confirmar pedido" com tudo pré-marcado).

test.describe
	.serial("comparação — match manual e parecer", () => {
		test.beforeAll(() => runFixture("setup"));
		test.afterAll(() => runFixture("teardown"));

		test("match manual associa produto sem correspondência (F6 AC-07)", async ({
			page,
		}) => {
			await loginAs(page, "comprador@demo.com");
			await importFixtureList(page);

			// O item sem correspondência é exposto p/ match manual.
			await expect(
				page.getByRole("button", { name: /buscar manualmente/i }).first(),
			).toBeVisible({ timeout: 15_000 });
			await page
				.getByRole("button", { name: /buscar manualmente/i })
				.first()
				.click();

			const dialog = page.getByRole("dialog");
			await expect(dialog).toBeVisible();
			await dialog
				.getByPlaceholder(/digite para buscar produtos/i)
				.fill("Lanterna");

			// Resultado vem do catálogo do fornecedor (Product.id — base do AC-07).
			const result = dialog
				.locator("button")
				.filter({ hasText: /lanterna/i })
				.first();
			await expect(result).toBeVisible({ timeout: 15_000 });
			await result.click();
			await dialog.getByRole("button", { name: /associar produto/i }).click();

			// Após associar, a comparação recarrega e o item deixa de estar sem oferta.
			await expect(
				page.getByRole("button", { name: /buscar manualmente/i }),
			).toHaveCount(0, { timeout: 15_000 });
		});

		test("parecer renderiza no fluxo e override confirma pedido (T-08)", async ({
			page,
		}) => {
			await loginAs(page, "comprador@demo.com");
			await importFixtureList(page);

			// Parecer da operação renderiza (fallback determinístico — sem AI key configurada).
			await expect(page.getByText(/parecer da operação/i)).toBeVisible({
				timeout: 30_000,
			});

			// Override: marca a Lanterna e clica no fornecedor que NÃO é o menor preço.
			const compare = new CompareScreen(page);
			await compare.checkbox(ITEM_LANTERN).check();
			const override = compare.offer(ITEM_LANTERN, SUPPLIER_ONE);
			await expect(override).toHaveAttribute(
				"aria-label",
				/^(?!.*menor preço)/i,
			);
			await override.click();
			await expect(override).toHaveAttribute("aria-pressed", "true");

			// Solicita o pedido com o override aplicado: vai para o fornecedor escolhido.
			const [order] = await compare.submit();
			expect(order?.supplierName).toBe(SUPPLIER_ONE);
			await expect(page.getByRole("status")).toContainText(
				"pedido(s) enviado(s) — em análise",
			);
		});
	});
