import type { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, type Mock, vi } from "vitest";
import { fakeUser } from "@/test/auth-mock";
import { prismaMock, resetPrismaMock } from "@/test/prisma-mock";

vi.mock("@/lib/db", () => ({ prisma: prismaMock }));
vi.mock("@/lib/auth-server", () => ({ getCurrentUser: vi.fn() }));

const { getCurrentUser } = await import("@/lib/auth-server");
const { GET } = await import("./route");

const preOrderGroupBy = prismaMock.preOrder.groupBy as unknown as Mock;
const uploadGroupBy = prismaMock.uploadHistory.groupBy as unknown as Mock;

function get() {
	return GET({
		nextUrl: new URL("http://localhost/api/companies?type=REPRESENTATIVE"),
	} as unknown as NextRequest);
}

describe("GET /api/companies — Pedidos por agência", () => {
	beforeEach(() => {
		resetPrismaMock();
		vi.mocked(getCurrentUser).mockResolvedValue(fakeUser("ADMIN") as never);
		prismaMock.company.findMany.mockResolvedValue([
			{ id: "r1", type: "REPRESENTATIVE", cnpj: null },
			{ id: "r2", type: "REPRESENTATIVE", cnpj: null },
		] as never);
		// s1 é representado pelas duas agências.
		prismaMock.representativeSupplier.findMany.mockResolvedValue([
			{ representativeCompanyId: "r1", supplierCompanyId: "s1" },
			{ representativeCompanyId: "r2", supplierCompanyId: "s1" },
		] as never);
		uploadGroupBy.mockResolvedValue([]);
		// s1 recebeu 3 Pedidos: 2 da agência r1 e 1 da r2. Os 5 de s9 são de um
		// fornecedor que r1 deixou de representar.
		preOrderGroupBy.mockImplementation((args: { by: string[] }) =>
			Promise.resolve(
				args.by.includes("representativeId")
					? [
							{
								representativeId: "r1",
								supplierId: "s1",
								_count: { _all: 2 },
							},
							{
								representativeId: "r2",
								supplierId: "s1",
								_count: { _all: 1 },
							},
							{
								representativeId: "r1",
								supplierId: "s9",
								_count: { _all: 5 },
							},
						]
					: [{ supplierId: "s1", _count: { _all: 3 } }],
			),
		);
	});

	it("fornecedor compartilhado: cada agência conta só os próprios Pedidos", async () => {
		const body = await (await get()).json();

		const counts = Object.fromEntries(
			(body.companies as { id: string; preOrderCount: number }[]).map((c) => [
				c.id,
				c.preOrderCount,
			]),
		);
		expect(counts).toEqual({ r1: 2, r2: 1 });
	});

	it("consulta só os Pedidos das agências listadas, sem os excluídos", async () => {
		await get();

		expect(preOrderGroupBy).toHaveBeenCalledWith(
			expect.objectContaining({
				where: expect.objectContaining({
					representativeId: { in: ["r1", "r2"] },
					deletedAt: null,
				}),
			}),
		);
	});
});
