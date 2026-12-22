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
	return {
		respond: vi.fn(),
		assertRespondable: vi.fn(),
		ForbiddenError,
		InvalidResponseError,
	};
});
vi.mock("@/lib/services/pre-order-lifecycle", () => lifecycle);

const { requireAuth, AuthError } = await import("@/lib/auth-server");
const { TransitionError } = await import("@/lib/services/pre-order-rules");
const { POST } = await import("./route");

function post(body: unknown) {
	return POST(
		new NextRequest("http://localhost/api/pre-order/bulk-action", {
			method: "POST",
			body: JSON.stringify(body),
		}),
	);
}

// Escopo do representante: a agência do usuário e os fornecedores dela.
const OWNER = { representativeId: "rep-1", supplierIds: ["sup-1"] };

describe("POST /api/pre-order/bulk-action", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(requireAuth).mockResolvedValue(
			fakeUser("REPRESENTATIVE", "rep-1") as never,
		);
		lifecycle.respond.mockResolvedValue({ status: "FINALIZED" });
		lifecycle.assertRespondable.mockResolvedValue(undefined);
	});

	it("400: APPROVE sem previsão de entrega", async () => {
		const res = await post({ preOrderIds: ["a"], action: "APPROVE" });
		expect(res.status).toBe(400);
		expect(lifecycle.respond).not.toHaveBeenCalled();
	});

	it("200: APPROVE com previsão vira CONFIRM por pedido e devolve updatedCount", async () => {
		const res = await post({
			preOrderIds: ["a", "b"],
			action: "APPROVE",
			deliveryForecast: "2999-01-01",
			notes: "observação do comprador não deve ser usada",
		});

		expect(res.status).toBe(200);
		const json = await res.json();
		expect(json.updatedCount).toBe(2);
		expect(typeof json.message).toBe("string");
		expect(lifecycle.respond).toHaveBeenCalledTimes(2);
		expect(lifecycle.respond).toHaveBeenCalledWith("a", OWNER, {
			action: "CONFIRM",
			deliveryForecast: "2999-01-01",
		});
	});

	it("REJECT delega com o texto como motivo (rejectionReason), sem tocar em notes", async () => {
		lifecycle.respond.mockResolvedValue({ status: "REJECTED" });
		const res = await post({
			preOrderIds: ["a"],
			action: "REJECT",
			notes: "Sem estoque",
		});

		expect(res.status).toBe(200);
		expect(lifecycle.respond).toHaveBeenCalledWith("a", OWNER, {
			action: "REJECT",
			reason: "Sem estoque",
		});
	});

	it("400: REJECT sem motivo", async () => {
		const res = await post({ preOrderIds: ["a"], action: "REJECT" });
		expect(res.status).toBe(400);
		expect(lifecycle.respond).not.toHaveBeenCalled();
	});

	it("403: pedido fora do escopo do representante", async () => {
		lifecycle.respond.mockRejectedValue(new lifecycle.ForbiddenError());
		const res = await post({
			preOrderIds: ["a"],
			action: "APPROVE",
			deliveryForecast: "2999-01-01",
		});
		expect(res.status).toBe(403);
	});

	it("409: pedido que não está mais em análise", async () => {
		lifecycle.respond.mockRejectedValue(
			new TransitionError("CANCELLED", "CONFIRM"),
		);
		const res = await post({
			preOrderIds: ["a"],
			action: "APPROVE",
			deliveryForecast: "2999-01-01",
		});
		expect(res.status).toBe(409);
	});

	it("403: área errada", async () => {
		vi.mocked(requireAuth).mockRejectedValue(
			new AuthError("Acesso negado", 403),
		);
		const res = await post({
			preOrderIds: ["a"],
			action: "APPROVE",
			deliveryForecast: "2999-01-01",
		});
		expect(res.status).toBe(403);
	});

	it("validates every id before applying any: a failure applies nothing", async () => {
		lifecycle.assertRespondable.mockRejectedValue(
			new TransitionError("CANCELLED", "CONFIRM"),
		);
		const res = await post({
			preOrderIds: ["a", "b", "c"],
			action: "APPROVE",
			deliveryForecast: "2999-01-01",
		});
		expect(res.status).toBe(409);
		expect(lifecycle.assertRespondable).toHaveBeenCalledWith(
			["a", "b", "c"],
			OWNER,
		);
		expect(lifecycle.respond).not.toHaveBeenCalled();
	});

	it("403 from validation applies nothing", async () => {
		lifecycle.assertRespondable.mockRejectedValue(
			new lifecycle.ForbiddenError(),
		);
		const res = await post({
			preOrderIds: ["a", "b"],
			action: "REJECT",
			notes: "x",
		});
		expect(res.status).toBe(403);
		expect(lifecycle.respond).not.toHaveBeenCalled();
	});

	it("403: outra agência do mesmo fornecedor não responde em lote (nada é aplicado)", async () => {
		vi.mocked(requireAuth).mockResolvedValue(
			fakeUser("REPRESENTATIVE", "rep-2") as never,
		);
		// O pré-voo recusa quando a agência do escopo não é a dona dos Pedidos.
		lifecycle.assertRespondable.mockImplementation(
			async (_ids: string[], scope: { representativeId?: string | null }) => {
				if (scope.representativeId !== "rep-1") {
					throw new lifecycle.ForbiddenError();
				}
			},
		);

		const res = await post({
			preOrderIds: ["a", "b"],
			action: "APPROVE",
			deliveryForecast: "2999-01-01",
		});

		expect(res.status).toBe(403);
		expect(lifecycle.assertRespondable).toHaveBeenCalledWith(["a", "b"], {
			representativeId: "rep-2",
			supplierIds: ["sup-1"],
		});
		expect(lifecycle.respond).not.toHaveBeenCalled();
	});

	it("400: mais de 100 pedidos em uma única chamada", async () => {
		const res = await post({
			preOrderIds: Array.from({ length: 101 }, (_, i) => `po-${i}`),
			action: "REJECT",
			notes: "x",
		});
		expect(res.status).toBe(400);
		expect(lifecycle.assertRespondable).not.toHaveBeenCalled();
		expect(lifecycle.respond).not.toHaveBeenCalled();
	});

	it("400: REJECT notes above 1000 chars", async () => {
		const res = await post({
			preOrderIds: ["a"],
			action: "REJECT",
			notes: "x".repeat(1001),
		});
		expect(res.status).toBe(400);
		expect(lifecycle.respond).not.toHaveBeenCalled();
	});
});
