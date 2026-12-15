import { beforeEach, describe, expect, it, type Mock, vi } from "vitest";
import { fakeUser } from "@/test/auth-mock";
import { prismaMock, resetPrismaMock } from "@/test/prisma-mock";

vi.mock("@/lib/db", () => ({ prisma: prismaMock }));
vi.mock("@/lib/auth-scope", () => ({
	scopedSupplierIds: vi.fn(async () => ["sup-1"]),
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

const groupBy = prismaMock.preOrder.groupBy as unknown as Mock;

function arrange(savingsItems: unknown[] = []) {
	prismaMock.product.count.mockResolvedValue(0 as never);
	prismaMock.uploadHistory.findFirst.mockResolvedValue(null as never);
	prismaMock.uploadHistory.findMany.mockResolvedValue([] as never);
	prismaMock.uploadHistory.count.mockResolvedValue(0 as never);
	prismaMock.supplierClient.findMany.mockResolvedValue([] as never);
	prismaMock.supplierLinkRequest.count.mockResolvedValue(0 as never);
	prismaMock.preOrder.findMany.mockResolvedValue([] as never);
	prismaMock.preOrderItem.findMany.mockResolvedValue(savingsItems as never);
	groupBy.mockResolvedValue([
		{ status: "ACTIVE", _count: { status: 1 } },
		{ status: "FINALIZED", _count: { status: 2 } },
		{ status: "PARTIAL", _count: { status: 3 } },
		{ status: "REJECTED", _count: { status: 4 } },
	] as never);
	prismaMock.preOrder.aggregate.mockResolvedValue({
		_sum: { totalAmount: 100 },
	} as never);
	prismaMock.preOrderItem.aggregate.mockResolvedValue({
		_sum: { totalPrice: 40 },
	} as never);
}

describe("GET /api/supplier/dashboard", () => {
	beforeEach(() => {
		resetPrismaMock();
		vi.mocked(requireAuth).mockResolvedValue(
			fakeUser("REPRESENTATIVE", "rep-1") as never,
		);
	});

	it("Parcial conta como confirmado: contagem e valor (só itens atendidos)", async () => {
		arrange();

		const body = await (await GET()).json();

		expect(body.metrics.preOrders).toEqual({
			pending: 1,
			approved: 5,
			rejected: 4,
			totalValue: 140,
		});
		expect(prismaMock.preOrderItem.aggregate).toHaveBeenCalledWith(
			expect.objectContaining({
				where: expect.objectContaining({
					status: "ACCEPTED",
					deletedAt: null,
					preOrder: { supplierId: { in: ["sup-1"] }, status: "PARTIAL" },
				}),
			}),
		);
	});

	it("economia considera só itens atendidos de Parciais além dos Confirmados", async () => {
		arrange([{ baselinePrice: 10, price: 8, quantity: 5 }]);

		await GET();

		const where = prismaMock.preOrderItem.findMany.mock.calls[0]?.[0]?.where;
		expect(where).toMatchObject({
			baselinePrice: { not: null },
			deletedAt: null,
			OR: [
				{ preOrder: { supplierId: { in: ["sup-1"] }, status: "FINALIZED" } },
				{
					status: "ACCEPTED",
					preOrder: { supplierId: { in: ["sup-1"] }, status: "PARTIAL" },
				},
			],
		});
	});
});
