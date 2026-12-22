import { beforeEach, describe, expect, it, vi } from "vitest";

const { getCurrentUser } = vi.hoisted(() => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth-server", () => ({ getCurrentUser }));
vi.mock("next/navigation", () => ({
	redirect: (to: string) => {
		throw new Error(`redirect:${to}`);
	},
}));

import ClientPreOrderDetailPage from "./page";

async function render(area: string) {
	getCurrentUser.mockResolvedValue({ area });
	const el = await ClientPreOrderDetailPage({
		params: Promise.resolve({ id: "po1" }),
	});
	return el.props as { canCancel?: boolean };
}

describe("client pre-order detail page", () => {
	beforeEach(() => getCurrentUser.mockReset());

	it("cliente pode cancelar", async () => {
		expect((await render("CLIENT")).canCancel).toBe(true);
	});

	it("admin só visualiza (a API recusa o cancelamento)", async () => {
		expect((await render("ADMIN")).canCancel).toBe(false);
	});
});
