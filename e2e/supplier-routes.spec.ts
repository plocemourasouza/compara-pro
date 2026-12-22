import { expect, test } from "@playwright/test";

// Smoke: todas as rotas do fornecedor renderizam (sem 404 / sem erro de runtime).
const ROUTES = [
	"/supplier",
	"/supplier/fornecedores",
	"/supplier/upload",
	"/supplier/products",
	"/supplier/clients",
	"/supplier/pre-orders",
	"/supplier/history",
	"/supplier/notifications",
	"/supplier/settings",
];

test("rotas do fornecedor renderizam sem erro", async ({ page }) => {
	const errors: string[] = [];
	page.on("pageerror", (e) => errors.push(e.message));

	await page.goto("/auth/login");
	await page.fill('input[name="email"]', "representante@demo.com");
	await page.fill('input[name="password"]', "demo1234");
	await page.getByRole("button", { name: /entrar/i }).click();
	await page.waitForURL("**/supplier", { timeout: 20_000 });

	for (const route of ROUTES) {
		await page.goto(route);
		// Layout do fornecedor renderizou (não redirecionou / não 404).
		await expect(page.getByRole("main")).toBeVisible({ timeout: 15_000 });
		// Cabeçalho do layout com a sessão do representante: prova que a rota não
		// redirecionou para o login nem caiu em 404/erro. (/supplier/upload não
		// tem <h1>, por isso o marcador é o menu do usuário, comum a todas.)
		await expect(
			page
				.getByRole("main")
				.getByRole("button", { name: /Representante Demo/ }),
		).toBeVisible({ timeout: 15_000 });
		await expect(page).toHaveURL(new RegExp(`${route.replace(/\//g, "\\/")}$`));
	}

	expect(errors, errors.join("\n")).toEqual([]);
});
