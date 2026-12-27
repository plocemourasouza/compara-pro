import { beforeEach, describe, expect, it, type Mock, vi } from "vitest";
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

// Prisma's overloaded groupBy type hides the mock API.
const groupBy = prismaMock.preOrder.groupBy as unknown as Mock;

describe("GET /api/pre-order/stats", () => {
	beforeEach(() => {
		resetPrismaMock();
		vi.mocked(requireAuth).mockResolvedValue(
			fakeUser("CLIENT", "client-1") as never,
		);
	});

	it("devolve os 5 buckets de status mais o total", async () => {
		prismaMock.preOrderItem.aggregate.mockResolvedValue({
			_sum: { totalPrice: 25 },
		} as never);
		groupBy.mockResolvedValue([
			{ status: "ACTIVE", _count: { _all: 1 }, _sum: { totalAmount: 10 } },
			{ status: "FINALIZED", _count: { _all: 2 }, _sum: { totalAmount: 20 } },
			{ status: "REJECTED", _count: { _all: 3 }, _sum: { totalAmount: 30 } },
			{ status: "PARTIAL", _count: { _all: 4 }, _sum: { totalAmount: 40 } },
			{ status: "CANCELLED", _count: { _all: 5 }, _sum: { totalAmount: 50 } },
		] as never);

		const res = await GET();
		expect(await res.json()).toEqual({
			total: { count: 15, value: 150 },
			pending: { count: 1, value: 10 },
			approved: { count: 2, value: 20 },
			rejected: { count: 3, value: 30 },
			partial: { count: 4, value: 25 },
			cancelled: { count: 5, value: 50 },
		});
	});

	it("Parcial conta pelo total dos itens atendidos, não pelo total solicitado", async () => {
		prismaMock.preOrderItem.aggregate.mockResolvedValue({
			_sum: { totalPrice: 25 },
		} as never);
		groupBy.mockResolvedValue([
			{ status: "PARTIAL", _count: { _all: 1 }, _sum: { totalAmount: 100 } },
		] as never);

		const body = await (await GET()).json();
		expect(body.partial).toEqual({ count: 1, value: 25 });
		expect(body.total).toEqual({ count: 1, value: 100 });
		const call = prismaMock.preOrderItem.aggregate.mock.calls[0]?.[0];
		expect(call?.where).toMatchObject({
			status: "ACCEPTED",
			deletedAt: null,
			preOrder: { status: "PARTIAL" },
		});
	});

	it("REPRESENTATIVE: conta só os Pedidos da própria agência, não os de outra agência do mesmo fornecedor", async () => {
		vi.mocked(requireAuth).mockResolvedValue(
			fakeUser("REPRESENTATIVE", "agency-1") as never,
		);
		prismaMock.preOrderItem.aggregate.mockResolvedValue({
			_sum: { totalPrice: null },
		} as never);
		groupBy.mockResolvedValue([] as never);

		await GET();

		// Histórico: sem filtro por vínculo atual; o filtro de agência isola.
		const scope = { representativeId: "agency-1" };
		expect(groupBy.mock.calls[0]?.[0]?.where).toEqual(scope);
		const itemsCall = prismaMock.preOrderItem.aggregate.mock.calls[0]?.[0];
		expect(itemsCall?.where?.preOrder).toEqual({ ...scope, status: "PARTIAL" });
	});

	it("CLIENT e ADMIN mantêm o escopo anterior", async () => {
		prismaMock.preOrderItem.aggregate.mockResolvedValue({
			_sum: { totalPrice: null },
		} as never);
		groupBy.mockResolvedValue([] as never);

		await GET();
		expect(groupBy.mock.calls[0]?.[0]?.where).toEqual({ clientId: "client-1" });

		vi.mocked(requireAuth).mockResolvedValue(fakeUser("ADMIN") as never);
		await GET();
		expect(groupBy.mock.calls[1]?.[0]?.where).toEqual({});
	});

	it("buckets ausentes vêm zerados", async () => {
		prismaMock.preOrderItem.aggregate.mockResolvedValue({
			_sum: { totalPrice: null },
		} as never);
		groupBy.mockResolvedValue([] as never);
		const body = await (await GET()).json();
		expect(body.partial).toEqual({ count: 0, value: 0 });
		expect(body.cancelled).toEqual({ count: 0, value: 0 });
	});
});
