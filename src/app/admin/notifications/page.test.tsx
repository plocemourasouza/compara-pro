import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireAuth } = vi.hoisted(() => ({ requireAuth: vi.fn() }));
vi.mock("@/lib/auth-server", () => ({ requireAuth }));
vi.mock("next/navigation", () => ({
	redirect: (to: string) => {
		throw new Error(`redirect:${to}`);
	},
}));
vi.mock("@/app/client/notifications/notifications-client", () => ({
	default: () => null,
}));

import AdminNotificationsPage from "./page";

describe("admin notifications page", () => {
	beforeEach(() => requireAuth.mockReset());

	it("admin vê as notificações", async () => {
		requireAuth.mockResolvedValue({ area: "ADMIN" });
		expect(await AdminNotificationsPage()).toBeTruthy();
	});

	it("outras áreas são redirecionadas", async () => {
		requireAuth.mockResolvedValue({ area: "CLIENT" });
		await expect(AdminNotificationsPage()).rejects.toThrow("redirect:");
	});
});
