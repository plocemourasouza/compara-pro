import { expect, test } from "@playwright/test";
import { loginAs } from "./helpers/auth";

// Smoke: todas as rotas do cliente renderizam (sem 404 / sem erro de runtime).
const ROUTES = [
	"/client",
	"/client/upload",
	"/client/compare",
	"/client/suppliers",
	"/client/pre-orders",
	"/client/history",
	"/client/notifications",
	"/client/settings",
];

test("rotas do cliente renderizam sem erro", async ({ page }) => {
	const errors: string[] = [];
	page.on("pageerror", (e) => errors.push(e.message));

	await loginAs(page, "comprador@demo.com");

	for (const route of ROUTES) {
		await page.goto(route);
		// Layout do cliente renderizou (sem redirect/404) e a página montou o <h1>
		// da área — num crash de render o Next troca o conteúdo pelo overlay de erro.
		await expect(page.getByRole("main")).toBeVisible({ timeout: 15_000 });
		await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible({
			timeout: 15_000,
		});
		await expect(page).toHaveURL(new RegExp(`${route.replace(/\//g, "\\/")}$`));
	}

	expect(errors, errors.join("\n")).toEqual([]);
});
