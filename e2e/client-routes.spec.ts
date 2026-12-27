import { expect, type Page, type Request, test } from "@playwright/test";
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

// Espera a rede ficar ociosa (nada pendente por 500 ms) antes de sair da página.
// `waitForLoadState("networkidle")` não serve aqui: o login navega sem carregar
// um documento novo e o estado já consta como atingido. Sair com fetch em voo faz
// o WebKit abortar a requisição e emitir `pageerror` ("access control checks"),
// inclusive o do overlay de dev ao simbolizar o `console.error` desse abort.
function trackNetwork(page: Page): () => Promise<void> {
	const pending = new Set<Request>();
	let lastActivity = Date.now();
	page.on("request", (request) => {
		pending.add(request);
		lastActivity = Date.now();
	});
	const settle = (request: Request) => {
		pending.delete(request);
		lastActivity = Date.now();
	};
	page.on("requestfinished", settle);
	page.on("requestfailed", settle);

	return async () => {
		await expect
			.poll(() => pending.size === 0 && Date.now() - lastActivity >= 500, {
				message: "rede não ficou ociosa",
				timeout: 20_000,
			})
			.toBe(true);
	};
}

test("rotas do cliente renderizam sem erro", { tag: "@cross-browser" }, async ({
	page,
}) => {
	const errors: string[] = [];
	page.on("pageerror", (e) => errors.push(e.message));
	const waitForNetworkQuiet = trackNetwork(page);

	await loginAs(page, "comprador@demo.com");
	await waitForNetworkQuiet();

	for (const route of ROUTES) {
		await page.goto(route);
		// Layout do cliente renderizou (sem redirect/404) e a página montou o <h1>
		// da área — num crash de render o Next troca o conteúdo pelo overlay de erro.
		await expect(page.getByRole("main")).toBeVisible({ timeout: 15_000 });
		await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible({
			timeout: 15_000,
		});
		await expect(page).toHaveURL(new RegExp(`${route.replace(/\//g, "\\/")}$`));
		await waitForNetworkQuiet();
	}

	expect(errors, errors.join("\n")).toEqual([]);
});
