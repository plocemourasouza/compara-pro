import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeUser } from "@/test/auth-mock";
import { prismaMock, resetPrismaMock } from "@/test/prisma-mock";

vi.mock("@/lib/db", () => ({ prisma: prismaMock }));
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

const { requireAuth } = await import("@/lib/auth-server");
const { GET } = await import("./route");

function get() {
	return GET(new NextRequest("http://localhost/api/pre-order/po-1"), {
		params: Promise.resolve({ id: "po-1" }),
	});
}

function pedido(overrides: Record<string, unknown> = {}) {
	return {
		id: "po-1",
		status: "PARTIAL",
		totalAmount: 30,
		notes: null,
		createdAt: new Date("2026-12-14T10:00:00Z"),
		respondedAt: new Date("2026-12-14T12:00:00Z"),
		deliveryForecast: new Date("2026-12-20T00:00:00Z"),
		rejectionReason: null,
		responseNote: "Entrega na terça",
		cancelReason: null,
		cancelledAt: null,
		clientId: "client-1",
		supplierId: "sup-1",
		representativeId: "agency-1",
		client: { id: "client-1", name: "Loja" },
		supplier: { id: "sup-1", name: "Fornecedor" },
		representative: { id: "agency-1", name: "Agência" },
		comparison: { clientUploadId: "up-1" },
		items: [
			{
				id: "i1",
				quantity: 2,
				price: 10,
				totalPrice: 20,
				baselinePrice: null,
				status: "ACCEPTED",
				notFulfilledReason: null,
				product: { name: "A", sku: "a", code: null },
			},
			{
				id: "i2",
				quantity: 1,
				price: 10,
				totalPrice: 10,
				baselinePrice: null,
				status: "NOT_FULFILLED",
				notFulfilledReason: "Sem estoque",
				product: { name: "B", sku: "b", code: null },
			},
		],
		...overrides,
	};
}

describe("GET /api/pre-order/[id]", () => {
	beforeEach(() => {
		resetPrismaMock();
		vi.mocked(requireAuth).mockResolvedValue(
			fakeUser("CLIENT", "client-1") as never,
		);
		prismaMock.preOrder.findUnique.mockResolvedValue(pedido() as never);
	});

	it("devolve os campos do ciclo de vida", async () => {
		const res = await get();
		expect(res.status).toBe(200);
		const { preOrder } = await res.json();
		expect(preOrder).toMatchObject({
			deliveryForecast: "2026-12-20",
			rejectionReason: null,
			responseNote: "Entrega na terça",
			cancelReason: null,
			cancelledAt: null,
			representative: { id: "agency-1", name: "Agência" },
			clientUploadId: "up-1",
			acceptedAmount: 20,
		});
		expect(preOrder.items[1]).toMatchObject({
			status: "NOT_FULFILLED",
			notFulfilledReason: "Sem estoque",
		});
	});

	it("deliveryForecast nulo permanece nulo", async () => {
		prismaMock.preOrder.findUnique.mockResolvedValue(
			pedido({ deliveryForecast: null, status: "ACTIVE" }) as never,
		);
		const { preOrder } = await (await get()).json();
		expect(preOrder.deliveryForecast).toBeNull();
	});

	it("403 para outro cliente", async () => {
		vi.mocked(requireAuth).mockResolvedValue(
			fakeUser("CLIENT", "client-2") as never,
		);
		expect((await get()).status).toBe(403);
	});

	it("403 para agência que não representa o fornecedor", async () => {
		vi.mocked(requireAuth).mockResolvedValue(
			fakeUser("REPRESENTATIVE", "agency-9") as never,
		);
		prismaMock.preOrder.findUnique.mockResolvedValue(
			pedido({ supplierId: "sup-other" }) as never,
		);
		expect((await get()).status).toBe(403);
	});

	it("403 para outra agência que representa o mesmo fornecedor (Pedido é de uma só agência)", async () => {
		// getRepresentedSupplierIds devolve ["sup-1"]: a agência representa o
		// fornecedor, mas o Pedido pertence à agency-1.
		vi.mocked(requireAuth).mockResolvedValue(
			fakeUser("REPRESENTATIVE", "agency-2") as never,
		);
		const res = await get();
		expect(res.status).toBe(403);
		expect(await res.json()).toEqual({ error: "Acesso negado" });
	});

	it("ADMIN continua vendo qualquer Pedido", async () => {
		vi.mocked(requireAuth).mockResolvedValue(fakeUser("ADMIN") as never);
		expect((await get()).status).toBe(200);
	});

	it("200 para agência que representa o fornecedor", async () => {
		vi.mocked(requireAuth).mockResolvedValue(
			fakeUser("REPRESENTATIVE", "agency-1") as never,
		);
		expect((await get()).status).toBe(200);
	});

	it("200 (leitura) para a agência dona que deixou de representar o fornecedor", async () => {
		vi.mocked(requireAuth).mockResolvedValue(
			fakeUser("REPRESENTATIVE", "agency-1") as never,
		);
		prismaMock.preOrder.findUnique.mockResolvedValue(
			pedido({ supplierId: "sup-unlinked" }) as never,
		);
		expect((await get()).status).toBe(200);
	});

	it("404 quando o Pedido não existe", async () => {
		prismaMock.preOrder.findUnique.mockResolvedValue(null as never);
		expect((await get()).status).toBe(404);
	});
});
