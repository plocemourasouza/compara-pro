/** @vitest-environment jsdom */

import { waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@/test/react";

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { toast } from "sonner";
import NotificationsClient from "./notifications-client";

const list = () =>
	Response.json({
		unreadCount: 1,
		notifications: [
			{
				id: "n1",
				type: "SYSTEM_UPDATE",
				title: "Aviso",
				message: "msg",
				read: false,
				createdAt: "2026-12-01T10:00:00.000Z",
			},
		],
	});

describe("NotificationsClient", () => {
	beforeEach(() => vi.mocked(toast.error).mockClear());

	it("falha ao marcar como lida: reverte e mostra toast", async () => {
		const fetchMock = vi.fn(async (_url: unknown, init?: RequestInit) => {
			if (init?.method === "PUT") return new Response(null, { status: 500 });
			return list();
		});
		vi.stubGlobal("fetch", fetchMock);
		render(<NotificationsClient />);
		fireEvent.click(await screen.findByText("Aviso"));
		await waitFor(() => expect(toast.error).toHaveBeenCalled());
		await waitFor(() =>
			expect(screen.getByText("1 não lida(s)")).toBeInTheDocument(),
		);
	});

	it("falha ao marcar todas: reverte e mostra toast", async () => {
		const fetchMock = vi.fn(async (_url: unknown, init?: RequestInit) => {
			if (init?.method === "PUT") return new Response(null, { status: 500 });
			return list();
		});
		vi.stubGlobal("fetch", fetchMock);
		render(<NotificationsClient />);
		await screen.findByText("Aviso");
		fireEvent.click(
			screen.getByRole("button", { name: /Marcar todas como lidas/ }),
		);
		await waitFor(() => expect(toast.error).toHaveBeenCalled());
		await waitFor(() =>
			expect(screen.getByText("1 não lida(s)")).toBeInTheDocument(),
		);
	});
});
