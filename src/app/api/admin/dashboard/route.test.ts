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

const preOrderGroupBy = prismaMock.preOrder.groupBy as unknown as Mock;

describe("GET /api/admin/dashboard", () => {
	beforeEach(() => {
		resetPrismaMock();
		vi.mocked(requireAuth).mockResolvedValue(fakeUser("ADMIN") as never);
		prismaMock.user.count.mockResolvedValue(0 as never);
		prismaMock.company.count.mockResolvedValue(0 as never);
		(prismaMock.company.groupBy as unknown as Mock).mockResolvedValue([]);
		prismaMock.uploadHistory.count.mockResolvedValue(0 as never);
		(prismaMock.uploadHistory.groupBy as unknown as Mock).mockResolvedValue([]);
		prismaMock.preOrder.aggregate.mockResolvedValue({
			_count: { id: 11 },
			_sum: { totalAmount: 500 },
		} as never);
		prismaMock.preOrderItem.findMany.mockResolvedValue([] as never);
		preOrderGroupBy.mockResolvedValue([
			{ status: "ACTIVE", _count: { status: 1 } },
			{ status: "FINALIZED", _count: { status: 2 } },
			{ status: "PARTIAL", _count: { status: 3 } },
			{ status: "REJECTED", _count: { status: 4 } },
		] as never);
	});

	it("Parcial conta como confirmado na contagem de aprovados", async () => {
		const body = await (await GET()).json();

		expect(body.metrics.preOrders).toMatchObject({
			total: 11,
			pending: 1,
			approved: 5,
			rejected: 4,
		});
	});
});
