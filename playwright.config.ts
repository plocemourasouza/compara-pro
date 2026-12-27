import { defineConfig, devices } from "@playwright/test";

/**
 * `chromium` roda a suíte inteira. `firefox` e `webkit` rodam só os testes
 * `@cross-browser` (subconjunto pequeno e somente leitura dos controles Radix).
 * `playwright test` roda os três projetos.
 *
 *   playwright test --project=chromium                   só a suíte principal
 *   playwright test --project=firefox --project=webkit   só o cross-browser
 *
 * Primeira vez: `playwright install firefox webkit`.
 */
const CROSS_BROWSER = /@cross-browser/;

export default defineConfig({
	testDir: "./e2e",
	fullyParallel: true,
	forbidOnly: !!process.env.CI,
	retries: process.env.CI ? 1 : 0,
	reporter: "list",
	globalSetup: "./e2e/global-setup.ts",
	globalTeardown: "./e2e/global-teardown.ts",
	use: {
		baseURL: process.env.BASE_URL || "http://localhost:3150",
		trace: "on-first-retry",
	},
	projects: [
		{ name: "chromium", use: { ...devices["Desktop Chrome"] } },
		{
			name: "firefox",
			use: { ...devices["Desktop Firefox"] },
			grep: CROSS_BROWSER,
		},
		{
			name: "webkit",
			use: { ...devices["Desktop Safari"] },
			grep: CROSS_BROWSER,
		},
	],
	webServer: {
		command: "npm run dev",
		url: process.env.BASE_URL || "http://localhost:3150",
		reuseExistingServer: !process.env.CI,
		timeout: 120_000,
	},
});
