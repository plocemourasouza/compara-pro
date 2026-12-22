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
vi.mock("@/lib/services/pre-order-lifecycle", () => ({
	ForbiddenError: class ForbiddenError extends Error {},
	InvalidResponseError: class InvalidResponseError extends Error {},
}));

const createPreOrder = vi.hoisted(() => vi.fn());
vi.mock("@/lib/services/pre-order-service", () => ({
	PreOrderService: { createPreOrder },
}));

const { requireAuth, AuthError } = await import("@/lib/auth-server");
const { POST } = await import("./route");

function post() {
	return POST();
}

// Rota legada (substituída por /api/pre-order/create-batch): o serviço antigo
// gravava itens com productId "" e devolvia o erro cru do banco.
describe("POST /api/pre-order/create (legada)", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(requireAuth).mockResolvedValue(
			fakeUser("CLIENT", "client-1") as never,
		);
		createPreOrder.mockRejectedValue(
			new Error(
				"Foreign key constraint violated: pre_order_items_productId_fkey",
			),
		);
	});

	it("410 com mensagem genérica, sem gravar nada nem vazar erro interno", async () => {
		const res = await post();

		expect(res.status).toBe(410);
		const json = await res.json();
		expect(json).toEqual({
			error: "Recurso indisponível. Crie o pedido pela tela de comparação.",
		});
		expect(JSON.stringify(json)).not.toContain("constraint");
		expect(createPreOrder).not.toHaveBeenCalled();
	});

	it("continua exigindo autenticação de comprador", async () => {
		vi.mocked(requireAuth).mockRejectedValue(
			new AuthError("Não autenticado", 401),
		);
		const res = await post();
		expect(res.status).toBe(401);
		expect(requireAuth).toHaveBeenCalledWith(["CLIENT"]);
	});
});
