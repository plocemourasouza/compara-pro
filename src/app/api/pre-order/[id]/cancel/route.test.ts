import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeUser } from "@/test/auth-mock";

vi.mock("@/lib/auth-server", () => ({
	requireAuth: vi.fn(),
	AuthError: class AuthError extends Error {
		status: number;
		constructor(message: string, status: number) {
			super(message);
			this.status = status;
		}
	},
}));

const lifecycle = vi.hoisted(() => {
	class ForbiddenError extends Error {}
	class InvalidResponseError extends Error {}
	return { cancel: vi.fn(), ForbiddenError, InvalidResponseError };
});
vi.mock("@/lib/services/pre-order-lifecycle", () => lifecycle);

const { requireAuth, AuthError } = await import("@/lib/auth-server");
const { TransitionError } = await import("@/lib/services/pre-order-rules");
const { POST } = await import("./route");

function post(body: unknown, raw?: string) {
	return POST(
		new NextRequest("http://localhost/api/pre-order/po-1/cancel", {
			method: "POST",
			body: raw ?? JSON.stringify(body),
		}),
		{ params: Promise.resolve({ id: "po-1" }) },
	);
}

describe("POST /api/pre-order/[id]/cancel", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(requireAuth).mockResolvedValue(
			fakeUser("CLIENT", "client-1") as never,
		);
		lifecycle.cancel.mockResolvedValue({ status: "CANCELLED" });
	});

	it("200: cancela usando a empresa da sessão, nunca um id do cliente", async () => {
		const res = await post({ reason: "Mudei de ideia", clientId: "evil" });

		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ success: true, status: "CANCELLED" });
		expect(lifecycle.cancel).toHaveBeenCalledWith(
			"po-1",
			"client-1",
			"Mudei de ideia",
		);
		expect(requireAuth).toHaveBeenCalledWith(["CLIENT"]);
	});

	it("200: corpo vazio é aceito (motivo opcional)", async () => {
		const res = await post(undefined, "");
		expect(res.status).toBe(200);
		expect(lifecycle.cancel).toHaveBeenCalledWith(
			"po-1",
			"client-1",
			undefined,
		);
	});

	it("400: motivo longo demais", async () => {
		const res = await post({ reason: "x".repeat(1001) });
		expect(res.status).toBe(400);
		expect(lifecycle.cancel).not.toHaveBeenCalled();
	});

	it("403: pedido de outra empresa", async () => {
		lifecycle.cancel.mockRejectedValue(new lifecycle.ForbiddenError());
		const res = await post({});
		expect(res.status).toBe(403);
	});

	it("409: pedido já respondido", async () => {
		lifecycle.cancel.mockRejectedValue(
			new TransitionError("FINALIZED", "CANCEL"),
		);
		const res = await post({});
		expect(res.status).toBe(409);
	});

	it("403: área errada (representante)", async () => {
		vi.mocked(requireAuth).mockRejectedValue(
			new AuthError("Acesso negado", 403),
		);
		const res = await post({});
		expect(res.status).toBe(403);
		expect(lifecycle.cancel).not.toHaveBeenCalled();
	});

	it("401: sem sessão", async () => {
		vi.mocked(requireAuth).mockRejectedValue(
			new AuthError("Usuário não autenticado", 401),
		);
		const res = await post({});
		expect(res.status).toBe(401);
	});
});
