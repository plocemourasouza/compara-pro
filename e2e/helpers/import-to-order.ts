import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";

const FIXTURE_CSV = join(__dirname, "..", "fixtures", "compra-pedido.csv");

export const SUPPLIER_ONE = "Fornecedor E2E Um";
export const SUPPLIER_TWO = "Fornecedor E2E Dois";
export const ITEM_LANTERN = "Lanterna Zorbalex E2E";
export const ITEM_PUMP = "Bomba Quixotron E2E";
export const ITEM_CABLE = "Cabo Wumblefit E2E";

/** Cria/remove os fornecedores isolados do spec (ver scripts/e2e-import-fixture.cjs). */
export function runFixture(action: "setup" | "teardown"): void {
	execSync(`node scripts/e2e-import-fixture.cjs ${action}`, {
		cwd: process.cwd(),
		stdio: "pipe",
	});
}

/**
 * Importa a lista de compra isolada (fornecedores "Fornecedor E2E *") pela UI
 * e espera a comparação carregar. Os specs de comparação usam isto em vez de
 * "a primeira lista do select", que passou a ser a última importação real do
 * comprador (e não depende mais do catálogo semeado, que importações reais do
 * Alfa desativam). Requer runFixture("setup") antes e runFixture("teardown")
 * depois.
 */
export async function importFixtureList(page: Page): Promise<void> {
	await page.goto("/client/upload");
	await page.locator('input[type="file"]').setInputFiles({
		name: "compra-pedido.csv",
		mimeType: "text/csv",
		buffer: readFileSync(FIXTURE_CSV),
	});
	await page.waitForURL(/\/client\/compare\?uploadId=[^&]+/, {
		timeout: 60_000,
	});
	await expect(page.getByText(/3 com oferta · 1 sem oferta/)).toBeVisible({
		timeout: 30_000,
	});
}

export type SubmittedOrder = {
	id: string;
	supplierName: string;
	itemCount: number;
};

/** Tela de comparação do comprador (/client/compare). */
export class CompareScreen {
	constructor(private readonly page: Page) {}

	row(item: string) {
		return this.page.locator("tbody tr").filter({ hasText: item });
	}

	checkbox(item: string) {
		return this.page.getByRole("checkbox", { name: `Incluir ${item}` });
	}

	/** Botão de preço de um fornecedor na linha do item. */
	offer(item: string, supplier: string) {
		return this.row(item).getByRole("button", {
			name: new RegExp(`de ${supplier}|menor preço de ${supplier}`),
		});
	}

	/** Célula "Melhor oferta" (última coluna) da linha. */
	bestOffer(item: string) {
		return this.row(item).locator("td").last();
	}

	get requestButton() {
		return this.page.getByRole("button", { name: /^Solicitar pedido \(/ });
	}

	async toggleSupplier(supplier: string) {
		await this.page.getByRole("button", { name: /^Fornecedores \(/ }).click();
		// Teclado em vez de clique: com muitos fornecedores o menu rola e o item
		// pode ficar fora da viewport para o click do Playwright.
		const item = this.page.getByRole("menuitemcheckbox", { name: supplier });
		await item.focus();
		await this.page.keyboard.press("Space");
		await this.page.keyboard.press("Escape");
	}

	async markAll() {
		await this.page
			.getByRole("button", { name: "Marcar todos", exact: true })
			.click();
	}

	/** Solicita e devolve os Pedidos criados, lidos da resposta da própria API. */
	async submit(): Promise<SubmittedOrder[]> {
		const response = this.page.waitForResponse(
			(r) =>
				r.url().includes("/api/pre-order/create-batch") &&
				r.request().method() === "POST",
		);
		await this.requestButton.click();
		const res = await response;
		expect(res.status(), "create-batch deve responder 200").toBe(200);
		const body = (await res.json()) as { preOrders: SubmittedOrder[] };
		return body.preOrders;
	}
}

/** Painel de resposta do representante (detalhe do Pedido). */
export class ResponsePanel {
	constructor(private readonly page: Page) {}

	mode(label: "Confirmar" | "Confirmar parcialmente" | "Recusar") {
		return this.page.getByRole("radio", { name: label, exact: true });
	}

	/** Escolhe o último dia habilitado do calendário e devolve dd/MM/yyyy. */
	async pickForecast(): Promise<string> {
		await this.page
			.getByRole("button", { name: "Selecionar previsão de entrega" })
			.click();
		const days = this.page
			.getByRole("gridcell")
			.locator("button:not([disabled])");
		await expect(days.first()).toBeVisible();
		await days.last().click();
		const text = await this.page
			.getByRole("button", { name: "Selecionar previsão de entrega" })
			.innerText();
		const match = text.match(/\d{2}\/\d{2}\/\d{4}/);
		if (!match) throw new Error(`data de previsão ilegível: "${text}"`);
		return match[0];
	}

	submit(
		label: "Confirmar pedido" | "Confirmar parcialmente" | "Recusar pedido",
	) {
		return this.page.getByRole("button", { name: label, exact: true });
	}
}
