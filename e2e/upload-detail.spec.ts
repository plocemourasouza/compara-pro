import { expect, test } from "@playwright/test";
import {
	ITEM_CABLE,
	ITEM_LANTERN,
	ITEM_PUMP,
	runFixture,
	SUPPLIER_ONE,
} from "./helpers/import-to-order";

// Regressão: a modal de detalhe do histórico carrega para o admin (admin sem
// empresa deve ver o detalhe de qualquer upload).
//
// admin/history foi redesenhado (commit 3bd4d15, "Listas de Preço"): a linha
// da tabela agora mostra Status como Ativo/Inativo (isActive), não mais o
// status bruto de processamento — que continua visível dentro da modal.
test("admin carrega detalhe do upload sem erro", async ({ page }) => {
	await page.goto("/auth/login");
	await page.fill('input[name="email"]', "admin@demo.com");
	await page.fill('input[name="password"]', "demo1234");
	await page.getByRole("button", { name: /entrar/i }).click();
	await page.waitForURL("**/admin", { timeout: 20_000 });

	await page.goto("/admin/history");
	const row = page
		.locator("tbody tr")
		.filter({ hasText: /Ativo|Inativo/ })
		.first();
	await expect(row).toBeVisible({ timeout: 15_000 });
	await row.click();

	const dialog = page.getByRole("dialog");
	await expect(dialog).toBeVisible();
	// Detalhe carregou: mostra "Estatísticas" e NÃO a mensagem de erro.
	await expect(
		dialog.getByRole("heading", { name: "Estatísticas" }),
	).toBeVisible({
		timeout: 10_000,
	});
	await expect(
		dialog.getByText(/Não foi possível carregar os detalhes/),
	).toHaveCount(0);
});

// F6: o detalhe de um upload de FORNECEDOR (catálogo) lê os produtos do
// catálogo `products` (por lastUploadId), não mais do staging UploadedProduct.
//
// Auto-suficiente: não depende de upload pré-existente (a lista traz só os mais
// recentes e importações reais empurram os do seed para fora). O spec envia a
// SUA lista de preços para o "Fornecedor E2E Um" da fixture isolada — nunca para
// um fornecedor real, pois um upload de fornecedor desativa o catálogo anterior.
// A fixture remove o fornecedor, o upload e os produtos no afterAll.
test.describe("upload de fornecedor (catálogo)", () => {
	test.beforeAll(() => {
		runFixture("setup");
	});
	test.afterAll(() => {
		runFixture("teardown");
	});

	test("admin vê produtos no detalhe de um upload de fornecedor (catálogo)", async ({
		page,
	}) => {
		await page.goto("/auth/login");
		await page.fill('input[name="email"]', "admin@demo.com");
		await page.fill('input[name="password"]', "demo1234");
		await page.getByRole("button", { name: /entrar/i }).click();
		await page.waitForURL("**/admin", { timeout: 20_000 });

		// Resolve o fornecedor isolado pela API de admin.
		const companiesRes = await page.request.get("/api/companies?type=SUPPLIER");
		expect(companiesRes.status()).toBe(200);
		const body = (await companiesRes.json()) as
			| { id: string; name: string }[]
			| { companies: { id: string; name: string }[] };
		const list = Array.isArray(body) ? body : body.companies;
		const supplier = list.find((c) => c.name === SUPPLIER_ONE);
		expect(supplier, `fornecedor "${SUPPLIER_ONE}" da fixture`).toBeTruthy();

		// Envia a lista de preços (mesmos SKUs/nomes semeados pela fixture).
		const fileName = `e2e-catalogo-${Date.now()}.csv`;
		const csv = `SKU,Produto,Preço\nE2E-LAN,${ITEM_LANTERN},10\nE2E-BOM,${ITEM_PUMP},20\nE2E-CAB,${ITEM_CABLE},30\n`;
		const uploadRes = await page.request.post("/api/upload", {
			multipart: {
				uploadType: "SUPPLIER_PRODUCTS",
				// Mapeamento explícito: o mesmo que a UI envia no "Confirmar".
				columnMapping: JSON.stringify({
					sku: "SKU",
					name: "Produto",
					price: "Preço",
				}),
				supplierCompanyId: supplier?.id ?? "",
				file: {
					name: fileName,
					mimeType: "text/csv",
					buffer: Buffer.from(csv),
				},
			},
		});
		expect(uploadRes.status(), await uploadRes.text()).toBe(200);

		await page.goto("/admin/history");
		await page.getByPlaceholder("Nome do arquivo...").fill(fileName);
		// A linha própria deste teste: arquivo único, do fornecedor da fixture,
		// e como é o upload mais recente dele, aparece como Ativo.
		const row = page
			.locator("tbody tr")
			.filter({ hasText: fileName })
			.filter({ hasText: SUPPLIER_ONE })
			.filter({ hasText: /Ativo/ });
		await expect(row).toHaveCount(1, { timeout: 15_000 });
		await row.click();

		const dialog = page.getByRole("dialog");
		await expect(dialog).toBeVisible();
		await expect(
			dialog.getByRole("heading", { name: "Estatísticas" }),
		).toBeVisible({ timeout: 10_000 });
		// Produtos do catálogo aparecem (nome vindo de products via lastUploadId).
		await expect(dialog.getByText(ITEM_LANTERN)).toBeVisible({
			timeout: 10_000,
		});
		await expect(
			dialog.getByText(/Não foi possível carregar os detalhes/),
		).toHaveCount(0);
	});
});
