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

vi.mock("@/lib/services/pre-order-lifecycle", () => ({
	ForbiddenError: class ForbiddenError extends Error {},
	InvalidResponseError: class InvalidResponseError extends Error {},
}));

const listPreOrders = vi.hoisted(() => vi.fn());
vi.mock("@/lib/services/pre-order-service", () => ({
	PreOrderService: { listPreOrders },
}));

const { requireAuth, AuthError } = await import("@/lib/auth-server");
const { GET } = await import("./route");

function get() {
	return GET(new NextRequest("http://localhost/api/pre-order/list?limit=20"));
}

describe("GET /api/pre-order/list", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		listPreOrders.mockResolvedValue({ preOrders: [], pagination: {} });
	});

	it("REPRESENTATIVE: lista só os Pedidos da própria agência (outra agência do mesmo fornecedor não os vê)", async () => {
		vi.mocked(requireAuth).mockResolvedValue(
			fakeUser("REPRESENTATIVE", "agency-2") as never,
		);

		expect((await get()).status).toBe(200);

		expect(listPreOrders).toHaveBeenCalledWith(
			{
				clientId: "agency-2",
				supplierIds: ["sup-1"],
				representativeId: "agency-2",
			},
			"REPRESENTATIVE",
			1,
			20,
		);
	});

	it("CLIENT: escopo pela própria empresa, sem agência", async () => {
		vi.mocked(requireAuth).mockResolvedValue(
			fakeUser("CLIENT", "client-1") as never,
		);

		await get();

		expect(listPreOrders).toHaveBeenCalledWith(
			{ clientId: "client-1", supplierIds: [], representativeId: null },
			"CLIENT",
			1,
			20,
		);
	});

	it("500 genérico: erro inesperado não vaza a mensagem interna", async () => {
		const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
		vi.mocked(requireAuth).mockResolvedValue(
			fakeUser("REPRESENTATIVE", "agency-1") as never,
		);
		const { getRepresentedSupplierIds } = await import("@/lib/auth-scope");
		vi.mocked(getRepresentedSupplierIds).mockRejectedValueOnce(
			new Error(
				"Invalid `prisma.representativeSupplier.findMany()` invocation",
			),
		);

		const res = await get();

		expect(res.status).toBe(500);
		const json = await res.json();
		expect(json).toEqual({ error: "Erro interno do servidor" });
		expect(JSON.stringify(json)).not.toContain("prisma");
		expect(listPreOrders).not.toHaveBeenCalled();
		log.mockRestore();
	});

	it("repassa o status de autenticação", async () => {
		vi.mocked(requireAuth).mockRejectedValue(
			new AuthError("Não autenticado", 401),
		);
		const res = await get();
		expect(res.status).toBe(401);
		expect(await res.json()).toEqual({ error: "Não autenticado" });
	});

	it("ADMIN: sem empresa, vê todos", async () => {
		vi.mocked(requireAuth).mockResolvedValue(fakeUser("ADMIN") as never);

		await get();

		expect(listPreOrders).toHaveBeenCalledWith(
			{ clientId: null, supplierIds: [], representativeId: null },
			"ADMIN",
			1,
			20,
		);
	});
});
