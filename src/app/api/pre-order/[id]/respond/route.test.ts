import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeUser } from "@/test/auth-mock";

vi.mock("@/lib/auth-scope", () => ({
	getRepresentedSupplierIds: vi.fn(async () => ["sup-1"]),
}));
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
	return { respond: vi.fn(), ForbiddenError, InvalidResponseError };
});
vi.mock("@/lib/services/pre-order-lifecycle", () => lifecycle);

const { requireAuth, AuthError } = await import("@/lib/auth-server");
const { TransitionError } = await import("@/lib/services/pre-order-rules");
const { POST } = await import("./route");

function post(body: unknown) {
	return POST(
		new NextRequest("http://localhost/api/pre-order/po-1/respond", {
			method: "POST",
			body: JSON.stringify(body),
		}),
		{ params: Promise.resolve({ id: "po-1" }) },
	);
}

const future = "2999-01-01";

describe("POST /api/pre-order/[id]/respond", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(requireAuth).mockResolvedValue(
			fakeUser("REPRESENTATIVE", "rep-1") as never,
		);
		lifecycle.respond.mockResolvedValue({ status: "FINALIZED" });
	});

	it("200: CONFIRM com previsão delega ao lifecycle com os fornecedores representados", async () => {
		const res = await post({ action: "CONFIRM", deliveryForecast: future });

		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ success: true, status: "FINALIZED" });
		expect(lifecycle.respond).toHaveBeenCalledWith(
			"po-1",
			{ representativeId: "rep-1", supplierIds: ["sup-1"] },
			{ action: "CONFIRM", deliveryForecast: future },
		);
		expect(requireAuth).toHaveBeenCalledWith(["REPRESENTATIVE"]);
	});

	it("403: outra agência do mesmo fornecedor — o escopo leva a agência do usuário, não só os fornecedores", async () => {
		vi.mocked(requireAuth).mockResolvedValue(
			fakeUser("REPRESENTATIVE", "rep-2") as never,
		);
		// O lifecycle recusa quando a agência do escopo não é a dona do Pedido.
		lifecycle.respond.mockImplementation(
			async (_id: string, scope: { representativeId?: string | null }) => {
				if (scope.representativeId !== "rep-1") {
					throw new lifecycle.ForbiddenError();
				}
				return { status: "FINALIZED" };
			},
		);

		const res = await post({ action: "CONFIRM", deliveryForecast: future });

		expect(res.status).toBe(403);
		expect(await res.json()).toEqual({ error: "Acesso negado" });
		expect(lifecycle.respond).toHaveBeenCalledWith(
			"po-1",
			{ representativeId: "rep-2", supplierIds: ["sup-1"] },
			expect.anything(),
		);
	});

	it("400: CONFIRM sem previsão", async () => {
		const res = await post({ action: "CONFIRM" });
		expect(res.status).toBe(400);
		expect(lifecycle.respond).not.toHaveBeenCalled();
	});

	it("400: REJECT sem motivo", async () => {
		const res = await post({ action: "REJECT", reason: "  " });
		expect(res.status).toBe(400);
		expect(lifecycle.respond).not.toHaveBeenCalled();
	});

	it("400: corpo não é JSON", async () => {
		const res = await POST(
			new NextRequest("http://localhost/api/pre-order/po-1/respond", {
				method: "POST",
				body: "not json",
			}),
			{ params: Promise.resolve({ id: "po-1" }) },
		);
		expect(res.status).toBe(400);
	});

	it("400: lifecycle recusa a escolha parcial", async () => {
		lifecycle.respond.mockRejectedValue(
			new lifecycle.InvalidResponseError("Itens inválidos"),
		);
		const res = await post({
			action: "PARTIAL",
			deliveryForecast: future,
			acceptedItemIds: ["x"],
		});
		expect(res.status).toBe(400);
	});

	it("403: representante que não representa o fornecedor", async () => {
		lifecycle.respond.mockRejectedValue(new lifecycle.ForbiddenError());
		const res = await post({ action: "CONFIRM", deliveryForecast: future });
		expect(res.status).toBe(403);
	});

	it("409: pedido que não está em análise", async () => {
		lifecycle.respond.mockRejectedValue(
			new TransitionError("CANCELLED", "CONFIRM"),
		);
		const res = await post({ action: "CONFIRM", deliveryForecast: future });
		expect(res.status).toBe(409);
	});

	it("403: área errada (comprador)", async () => {
		vi.mocked(requireAuth).mockRejectedValue(
			new AuthError("Acesso negado", 403),
		);
		const res = await post({ action: "CONFIRM", deliveryForecast: future });
		expect(res.status).toBe(403);
		expect(lifecycle.respond).not.toHaveBeenCalled();
	});

	it("500 genérico sem vazar o erro interno", async () => {
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		lifecycle.respond.mockRejectedValue(new Error("connection string secret"));
		const res = await post({ action: "CONFIRM", deliveryForecast: future });
		expect(res.status).toBe(500);
		expect(JSON.stringify(await res.json())).not.toContain("secret");
	});
});
