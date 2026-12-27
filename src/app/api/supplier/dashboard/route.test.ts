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
					preOrder: {
						representativeId: "rep-1",
						status: "PARTIAL",
					},
				}),
			}),
		);
	});

	/** Filtro de Pedido de cada consulta do painel (direto ou via item). */
	function preOrderWheres(): Array<Record<string, unknown>> {
		const direct = [
			...groupBy.mock.calls,
			...prismaMock.preOrder.aggregate.mock.calls,
			...prismaMock.preOrder.findMany.mock.calls,
		].map((call) => call[0]?.where as Record<string, unknown>);
		const itemWheres = [
			...prismaMock.preOrderItem.aggregate.mock.calls,
			...prismaMock.preOrderItem.findMany.mock.calls,
		].map((call) => call[0]?.where as Record<string, unknown>);
		const viaItem = itemWheres.flatMap((where) => {
			const branches = (where.OR as Array<Record<string, unknown>>) ?? [where];
			return branches.map(
				(branch) => branch.preOrder as Record<string, unknown>,
			);
		});
		return [...direct, ...viaItem];
	}

	it("representante: todo Pedido do painel é da própria agência, como na lista de Pedidos", async () => {
		arrange();

		await GET();

		const wheres = preOrderWheres();
		// status, valor confirmado, recentes, aguardando + parcial e economia (2).
		expect(wheres).toHaveLength(7);
		for (const where of wheres) {
			expect(where).toMatchObject({ representativeId: "rep-1" });
			expect(where).not.toHaveProperty("supplierId");
		}
	});

	it("admin (suporte): vê os Pedidos de todas as agências", async () => {
		vi.mocked(requireAuth).mockResolvedValue(fakeUser("ADMIN") as never);
		arrange();

		await GET();

		const wheres = preOrderWheres();
		expect(wheres).toHaveLength(7);
		for (const where of wheres) {
			expect(where).toMatchObject({ supplierId: { in: ["sup-1"] } });
			expect(where).not.toHaveProperty("representativeId");
		}
	});

	it("agência que não representa mais ninguém ainda vê os próprios Pedidos, e só eles", async () => {
		const { scopedSupplierIds } = await import("@/lib/auth-scope");
		vi.mocked(scopedSupplierIds).mockResolvedValueOnce([]);
		arrange();

		const body = await (await GET()).json();

		expect(body.metrics.preOrders.pending).toBe(1);
		const wheres = preOrderWheres();
		expect(wheres).toHaveLength(7);
		for (const where of wheres) {
			expect(where).toMatchObject({ representativeId: "rep-1" });
		}
	});

	it("economia considera só itens atendidos de Parciais além dos Confirmados", async () => {
		arrange([{ baselinePrice: 10, price: 8, quantity: 5 }]);

		await GET();

		const where = prismaMock.preOrderItem.findMany.mock.calls[0]?.[0]?.where;
		expect(where).toMatchObject({
			baselinePrice: { not: null },
			deletedAt: null,
			OR: [
				{ preOrder: { representativeId: "rep-1", status: "FINALIZED" } },
				{
					status: "ACCEPTED",
					preOrder: { representativeId: "rep-1", status: "PARTIAL" },
				},
			],
		});
	});

	/** Fake da carteira: aplica o filtro de dona recebido pela consulta. */
	function arrangeCarteira() {
		const rows = [
			{ clientCompanyId: "c-1", representativeCompanyId: "rep-1" },
			{ clientCompanyId: "c-2", representativeCompanyId: "rep-2" },
			{ clientCompanyId: "c-3", representativeCompanyId: "rep-2" },
		];
		prismaMock.supplierClient.findMany.mockImplementation(((args: {
			where: { representativeCompanyId?: string };
		}) => {
			const owner = args.where.representativeCompanyId;
			return Promise.resolve(
				rows.filter(
					(row) => owner === undefined || row.representativeCompanyId === owner,
				),
			);
		}) as never);
	}

	it("representante: conta só os clientes das linhas de carteira da própria agência", async () => {
		arrange();
		arrangeCarteira();

		const body = await (await GET()).json();

		expect(body.metrics.clients).toBe(1);
	});

	it("admin (suporte): conta os clientes de todas as agências", async () => {
		vi.mocked(requireAuth).mockResolvedValue(fakeUser("ADMIN") as never);
		arrange();
		arrangeCarteira();

		const body = await (await GET()).json();

		expect(body.metrics.clients).toBe(3);
	});
});
