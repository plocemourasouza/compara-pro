import { beforeEach, describe, expect, it, vi } from "vitest";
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
const { PUT } = await import("./route");

function put(supplierCompanyIds: string[]) {
	return PUT(
		new Request("http://localhost", {
			method: "PUT",
			body: JSON.stringify({ supplierCompanyIds }),
		}),
		{ params: Promise.resolve({ userId: "user-rep" }) },
	);
}

describe("PUT /api/admin/representatives/[userId]/suppliers — Pedidos em análise", () => {
	beforeEach(() => {
		resetPrismaMock();
		vi.mocked(requireAuth).mockResolvedValue(fakeUser("ADMIN") as never);
		prismaMock.user.findUnique.mockResolvedValue({
			companyId: "agency-1",
			company: { type: "REPRESENTATIVE" },
		} as never);
		// O admin mantém só s1; a agência hoje representa s1 e s2.
		prismaMock.company.findMany.mockResolvedValue([{ id: "s1" }] as never);
		prismaMock.representativeSupplier.findMany.mockResolvedValue([
			{ supplierCompanyId: "s2" },
		] as never);
		prismaMock.$transaction.mockImplementation((async (
			cb: (tx: typeof prismaMock) => Promise<unknown>,
		) => cb(prismaMock)) as never);
	});

	it("não tira da agência um fornecedor com Pedido em análise dela", async () => {
		prismaMock.preOrder.count.mockResolvedValue(1);

		const res = await put(["s1"]);

		expect(res.status).toBe(409);
		expect(await res.json()).toEqual({
			error:
				"Há pedidos em análise de fornecedores que seriam desvinculados. Eles precisam ser respondidos antes.",
		});
		expect(prismaMock.representativeSupplier.findMany).toHaveBeenCalledWith({
			where: {
				representativeCompanyId: "agency-1",
				supplierCompanyId: { notIn: ["s1"] },
			},
			select: { supplierCompanyId: true },
		});
		expect(prismaMock.preOrder.count).toHaveBeenCalledWith({
			where: {
				representativeId: "agency-1",
				supplierId: { in: ["s2"] },
				status: "ACTIVE",
				deletedAt: null,
			},
		});
		expect(prismaMock.representativeSupplier.deleteMany).not.toHaveBeenCalled();
		expect(prismaMock.representativeSupplier.createMany).not.toHaveBeenCalled();
	});

	it("sem Pedido em análise nos fornecedores removidos, salva", async () => {
		prismaMock.preOrder.count.mockResolvedValue(0);

		const res = await put(["s1"]);

		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ success: true, linked: ["s1"] });
		expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
	});

	it("trava os vínculos da agência, conta e apaga na mesma transação", async () => {
		const steps: string[] = [];
		prismaMock.$transaction.mockImplementation((async (
			cb: (tx: typeof prismaMock) => Promise<unknown>,
		) => {
			steps.push("begin");
			const result = await cb(prismaMock);
			steps.push("commit");
			return result;
		}) as never);
		prismaMock.$queryRaw.mockImplementation(((
			sql: TemplateStringsArray,
			...values: unknown[]
		) => {
			const text = sql.join("?");
			expect(values).toEqual(["agency-1"]);
			// Mesma ordem em que a criação de Pedido trava os vínculos.
			expect(text).toContain('ORDER BY "supplierCompanyId" COLLATE "C"');
			steps.push(text.includes("FOR UPDATE") ? "lock" : "raw");
			return Promise.resolve([]);
		}) as never);
		prismaMock.preOrder.count.mockImplementation((() => {
			steps.push("count");
			return Promise.resolve(0);
		}) as never);
		prismaMock.representativeSupplier.deleteMany.mockImplementation((() => {
			steps.push("delete");
			return Promise.resolve({ count: 1 });
		}) as never);

		expect((await put(["s1"])).status).toBe(200);
		expect(steps).toEqual(["begin", "lock", "count", "delete", "commit"]);
		// Apaga exatamente o que foi contado.
		expect(prismaMock.representativeSupplier.deleteMany).toHaveBeenCalledWith({
			where: {
				representativeCompanyId: "agency-1",
				supplierCompanyId: { in: ["s2"] },
			},
		});
	});

	it("só acrescentar fornecedores não consulta Pedidos", async () => {
		prismaMock.representativeSupplier.findMany.mockResolvedValue([] as never);

		const res = await put(["s1"]);

		expect(res.status).toBe(200);
		expect(prismaMock.preOrder.count).not.toHaveBeenCalled();
	});
});
