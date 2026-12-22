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
	prismaMock.$queryRaw.mockResolvedValue([] as never);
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

	it("Economia estimada sai dos itens (preço-alvo − melhor preço) × quantidade, não de previousTotal", async () => {
		arrange({ finalized: 0, partialAccepted: null });
		// previousTotal só é gravado pelo seed: comparação criada pelo app não tem.
		prismaMock.comparison.findMany.mockResolvedValue([
			{
				id: "cmp-1",
				totalProducts: 2,
				previousTotal: 1000,
				bestPriceTotal: 100,
			},
		] as never);
		// Soma feita no banco: (10 − 8) × 5 + max(0, 10 − 12) × 3.
		prismaMock.$queryRaw.mockResolvedValue([{ total: 10 }] as never);

		const body = await (await GET()).json();

		expect(body.metrics.estimatedSavings).toBe(10);
	});

	it("comparação criada pelo app (sem previousTotal) já entra na economia estimada", async () => {
		arrange({ finalized: 0, partialAccepted: null });
		prismaMock.comparison.findMany.mockResolvedValue([
			{ id: "cmp-app", totalProducts: 1 },
		] as never);
		// (4,90 − 4,15) × 100, somado no banco.
		prismaMock.$queryRaw.mockResolvedValue([{ total: 75 }] as never);

		const body = await (await GET()).json();

		expect(body.metrics.estimatedSavings).toBeCloseTo(75, 5);
		expect(prismaMock.comparison.findMany).not.toHaveBeenCalledWith(
			expect.objectContaining({
				where: expect.objectContaining({ previousTotal: expect.anything() }),
			}),
		);
	});

	it("'comparações' conta listas comparadas, não rodadas da mesma lista", async () => {
		arrange({ finalized: 0, partialAccepted: null });
		// 3 rodadas no banco sobre 2 listas: a mais recente de cada uma.
		prismaMock.comparison.count.mockResolvedValue(3 as never);
		prismaMock.comparison.findMany.mockResolvedValue([
			{ id: "cmp-a2", totalProducts: 1 },
			{ id: "cmp-b1", totalProducts: 1 },
		] as never);

		const body = await (await GET()).json();

		expect(body.metrics.comparisons).toBe(2);
		expect(prismaMock.comparison.findMany).toHaveBeenCalledWith(
			expect.objectContaining({
				where: { clientId: "client-1" },
				distinct: ["clientUploadId"],
			}),
		);
		// Uma só leitura serve à contagem e à economia estimada.
		expect(prismaMock.comparison.findMany).toHaveBeenCalledTimes(1);
	});

	it("a economia estimada é agregada no banco: o polling não carrega os itens", async () => {
		arrange({ finalized: 0, partialAccepted: null });
		prismaMock.comparison.findMany.mockResolvedValue([
			{ id: "cmp-a2", totalProducts: 500 },
		] as never);
		prismaMock.$queryRaw.mockResolvedValue([{ total: 42.5 }] as never);

		const body = await (await GET()).json();

		expect(body.metrics.estimatedSavings).toBe(42.5);
		expect(prismaMock.comparisonMatch.findMany).not.toHaveBeenCalled();
		expect(prismaMock.$queryRaw).toHaveBeenCalledTimes(1);
	});
});
