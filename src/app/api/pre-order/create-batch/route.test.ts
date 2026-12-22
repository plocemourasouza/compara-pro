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
vi.mock("@/lib/services/pre-order-lifecycle", () => ({
	ForbiddenError: class ForbiddenError extends Error {},
	InvalidResponseError: class InvalidResponseError extends Error {},
}));

const createPreOrdersBatch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/services/pre-order-service", () => ({
	PreOrderService: { createPreOrdersBatch },
}));

const { requireAuth, AuthError } = await import("@/lib/auth-server");
const { PreOrderCreateError } = await import("@/lib/services/pre-order-rules");
const { MAX_NOTES } = await import("@/lib/validations/pre-order");
const { POST } = await import("./route");

const body = {
	comparisonId: "cmp-1",
	groups: [{ supplierId: "sup-1", selectedMatches: ["m1"] }],
};

function post(payload: unknown = body) {
	return POST(
		new NextRequest("http://localhost/api/pre-order/create-batch", {
			method: "POST",
			body: JSON.stringify(payload),
		}),
	);
}

describe("POST /api/pre-order/create-batch", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(requireAuth).mockResolvedValue(
			fakeUser("CLIENT", "client-1") as never,
		);
	});

	it("200: devolve os Pedidos criados", async () => {
		createPreOrdersBatch.mockResolvedValue([
			{
				id: "po-1",
				supplierId: "sup-1",
				supplierName: "Fornecedor",
				itemCount: 1,
				totalAmount: 10,
			},
		]);

		const res = await post();

		expect(res.status).toBe(200);
		expect((await res.json()).preOrderIds).toEqual(["po-1"]);
		expect(createPreOrdersBatch).toHaveBeenCalledWith(body, "client-1");
	});

	it("400: erro de negócio mantém a mensagem para o comprador", async () => {
		createPreOrdersBatch.mockRejectedValue(
			new PreOrderCreateError("Comparação não encontrada ou não autorizada"),
		);

		const res = await post();

		expect(res.status).toBe(400);
		expect(await res.json()).toEqual({
			error: "Comparação não encontrada ou não autorizada",
		});
	});

	it("500 genérico: erro inesperado não vaza a mensagem interna e vai para o log do servidor", async () => {
		const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
		const internal = new Error(
			'Invalid `prisma.preOrder.create()` invocation: column "quantity" out of range for type integer',
		);
		createPreOrdersBatch.mockRejectedValue(internal);

		const res = await post();

		expect(res.status).toBe(500);
		const json = await res.json();
		expect(json).toEqual({ error: "Erro interno do servidor" });
		expect(JSON.stringify(json)).not.toContain("prisma");
		expect(log).toHaveBeenCalledWith(
			"Create pre-orders batch error:",
			internal,
		);
		log.mockRestore();
	});

	it("400: quantidade acima do inteiro do banco é barrada na validação", async () => {
		const res = await post({
			comparisonId: "cmp-1",
			groups: [
				{
					supplierId: "sup-1",
					selectedMatches: ["m1"],
					quantities: { m1: 3_000_000_000 },
				},
			],
		});

		expect(res.status).toBe(400);
		expect((await res.json()).error).toBe("Dados inválidos");
		expect(createPreOrdersBatch).not.toHaveBeenCalled();
	});

	it("400: observação longa demais diz ao comprador qual é o limite", async () => {
		const res = await post({ ...body, notes: "x".repeat(MAX_NOTES + 1) });

		expect(res.status).toBe(400);
		expect((await res.json()).error).toBe(
			"As observações podem ter no máximo 2000 caracteres",
		);
		expect(createPreOrdersBatch).not.toHaveBeenCalled();
	});

	it("200: observação no limite é aceita", async () => {
		createPreOrdersBatch.mockResolvedValue([]);
		const res = await post({ ...body, notes: "x".repeat(MAX_NOTES) });
		expect(res.status).toBe(200);
	});

	it("400: corpo que não é JSON continua sendo erro do cliente, não 500", async () => {
		const res = await POST(
			new NextRequest("http://localhost/api/pre-order/create-batch", {
				method: "POST",
				body: "not json",
			}),
		);
		expect(res.status).toBe(400);
		expect((await res.json()).error).toBe("Dados inválidos");
		expect(createPreOrdersBatch).not.toHaveBeenCalled();
	});

	it("repassa o status de autenticação", async () => {
		vi.mocked(requireAuth).mockRejectedValue(
			new AuthError("Acesso negado", 403),
		);
		const res = await post();
		expect(res.status).toBe(403);
		expect(createPreOrdersBatch).not.toHaveBeenCalled();
	});
});
