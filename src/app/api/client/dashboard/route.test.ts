import { beforeEach, describe, expect, it, type Mock, vi } from "vitest";
import { fakeUser } from "@/test/auth-mock";
import { prismaMock, resetPrismaMock } from "@/test/prisma-mock";

vi.mock("@/lib/db", () => ({ prisma: prismaMock }));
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

function arrange(opts: { finalized: number; partialAccepted: number | null }) {
	prismaMock.uploadHistory.count.mockResolvedValue(0 as never);
	prismaMock.comparison.count.mockResolvedValue(0 as never);
	prismaMock.comparison.findMany.mockResolvedValue([] as never);
	prismaMock.comparison.findFirst.mockResolvedValue(null as never);
	prismaMock.supplierClient.count.mockResolvedValue(0 as never);
	prismaMock.preOrder.findMany.mockResolvedValue([] as never);
	groupBy.mockResolvedValue([
		{ status: "ACTIVE", _count: { status: 1 } },
		{ status: "FINALIZED", _count: { status: 2 } },
		{ status: "PARTIAL", _count: { status: 3 } },
		{ status: "REJECTED", _count: { status: 4 } },
	] as never);
	prismaMock.preOrder.aggregate.mockResolvedValue({
		_sum: { totalAmount: opts.finalized },
	} as never);
	prismaMock.preOrderItem.aggregate.mockResolvedValue({
		_sum: { totalPrice: opts.partialAccepted },
	} as never);
}

describe("GET /api/client/dashboard", () => {
	beforeEach(() => {
		resetPrismaMock();
		vi.mocked(requireAuth).mockResolvedValue(
			fakeUser("CLIENT", "client-1") as never,
		);
	});

	it("Parcial conta como confirmado: valor = Confirmados + itens atendidos do Parcial", async () => {
		arrange({ finalized: 100, partialAccepted: 25.5 });

		const body = await (await GET()).json();

		expect(body.metrics.preOrders).toEqual({
			pending: 1,
			approved: 5,
			rejected: 4,
			totalValue: 125.5,
		});
		expect(prismaMock.preOrderItem.aggregate).toHaveBeenCalledWith(
			expect.objectContaining({
				where: expect.objectContaining({
					status: "ACCEPTED",
					deletedAt: null,
					preOrder: { clientId: "client-1", status: "PARTIAL" },
				}),
			}),
		);
	});

	it("sem itens atendidos de Parcial o valor é só o dos Confirmados", async () => {
		arrange({ finalized: 100, partialAccepted: null });

		const body = await (await GET()).json();

		expect(body.metrics.preOrders.totalValue).toBe(100);
	});
});
