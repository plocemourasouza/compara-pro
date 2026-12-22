import { beforeEach, describe, expect, it, vi } from "vitest";

const { getCurrentUser } = vi.hoisted(() => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth-server", () => ({ getCurrentUser }));
vi.mock("next/navigation", () => ({
	redirect: (to: string) => {
		throw new Error(`redirect:${to}`);
	},
}));

import SupplierPreOrderDetailPage from "./page";

async function render(area: string) {
	getCurrentUser.mockResolvedValue({ area });
	const el = await SupplierPreOrderDetailPage({
		params: Promise.resolve({ id: "po1" }),
	});
	return el.props as { canRespond?: boolean };
}

describe("supplier pre-order detail page", () => {
	beforeEach(() => getCurrentUser.mockReset());

	it("representante pode responder", async () => {
		expect((await render("REPRESENTATIVE")).canRespond).toBe(true);
	});

	it("admin só visualiza (a API recusa a resposta)", async () => {
		expect((await render("ADMIN")).canRespond).toBe(false);
	});
});
