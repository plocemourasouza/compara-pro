import { expect, type Page, test } from "@playwright/test";

/** Filtra a lista por "Em análise" (a primeira página pode só ter Pedidos já respondidos). */
async function filterInReview(page: Page) {
	await page
		.getByRole("combobox")
		.filter({ hasText: "Todos os status" })
		.click();
	await page.getByRole("option", { name: "Em análise", exact: true }).click();
}

// Fase 3 + detalhe com itens: pedidos abrem o detalhe com a tabela
// de itens; o representante vê o painel de resposta (Confirmar / Confirmar
// parcialmente / Recusar) num Pedido "Em análise" (ACTIVE); admin é read-only.
//
// O detalhe deixou de ser uma modal (commit 3bd4d15, "Listas de Preço..."):
// a linha agora navega (router.push) para uma rota dedicada
// `/{area}/pre-orders/{id}` renderizada por PreOrderDetailView — não há mais
// getByRole('dialog'). O arquivo `pre-orders-client.tsx.backup` no repo é o
// vestígio da versão anterior em modal.
//
// Requisito novo (import-to-order): status "Pendente" → "Em análise" e
// "Aprovar/Rejeitar" → painel de resposta com previsão de entrega.
test.describe("pre-orders — lista → detalhe (itens) → ação", () => {
	test("supplier: linha abre detalhe com itens e painel de resposta", async ({
		page,
	}) => {
		await page.goto("/auth/login");
		await page.fill('input[name="email"]', "representante@demo.com");
		await page.fill('input[name="password"]', "demo1234");
		await page.getByRole("button", { name: /entrar/i }).click();
		await page.waitForURL("**/supplier", { timeout: 20_000 });

		await page.goto("/supplier/pre-orders");
		await expect(
			page.getByRole("heading", { level: 1, name: /pedidos/i }),
		).toBeVisible({ timeout: 15_000 });

		await filterInReview(page);
		const row = page
			.locator("tbody tr")
			.filter({ hasText: /Em análise/ })
			.first();
		await expect(row).toBeVisible({ timeout: 15_000 });
		await row.click();

		await page.waitForURL(/\/supplier\/pre-orders\/[^/]+$/, {
			timeout: 15_000,
		});
		await expect(
			page.getByRole("heading", { level: 1, name: /Pedido #/ }),
		).toBeVisible();
		// Tabela de itens carrega via /api/pre-order/[id] (nome do produto).
		await expect(page.getByText("Parafuso M6").first()).toBeVisible({
			timeout: 10_000,
		});
		await expect(
			page.getByRole("radio", { name: "Confirmar", exact: true }),
		).toBeVisible();
		await expect(
			page.getByRole("radio", { name: "Recusar", exact: true }),
		).toBeVisible();
		await expect(
			page.getByRole("button", { name: "Confirmar pedido", exact: true }),
		).toBeDisabled(); // sem previsão de entrega
	});

	test("admin: lista mostra pedidos e detalhe é read-only", async ({
		page,
	}) => {
		await page.goto("/auth/login");
		await page.fill('input[name="email"]', "admin@demo.com");
		await page.fill('input[name="password"]', "demo1234");
		await page.getByRole("button", { name: /entrar/i }).click();
		await page.waitForURL("**/admin", { timeout: 20_000 });

		await page.goto("/admin/pre-orders");
		await filterInReview(page);
		const row = page
			.locator("tbody tr")
			.filter({ hasText: /Em análise/ })
			.first();
		await expect(row).toBeVisible({ timeout: 15_000 });
		await row.click();

		await page.waitForURL(/\/admin\/pre-orders\/[^/]+$/, { timeout: 15_000 });
		await expect(
			page.getByRole("heading", { level: 1, name: /Pedido #/ }),
		).toBeVisible();
		await expect(page.getByRole("radio", { name: "Recusar" })).toHaveCount(0);
		await expect(
			page.getByRole("button", { name: /confirmar pedido/i }),
		).toHaveCount(0);
	});
});
