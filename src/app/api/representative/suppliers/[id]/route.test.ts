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
const { DELETE } = await import("./route");

const OPEN_ORDERS =
	"Há pedidos em análise deste fornecedor. Responda-os antes de desvincular.";

function unlink(id = "sup-1") {
	return DELETE(new Request("http://localhost"), {
		params: Promise.resolve({ id }),
	});
}

describe("DELETE /api/representative/suppliers/[id] — Pedidos em análise", () => {
	beforeEach(() => {
		resetPrismaMock();
		vi.mocked(requireAuth).mockResolvedValue(
			fakeUser("REPRESENTATIVE", "agency-1") as never,
		);
		prismaMock.representativeSupplier.findUnique.mockResolvedValue({
			id: "link-1",
		} as never);
	});

	it("representante: não desvincula enquanto a agência tem Pedido em análise do fornecedor", async () => {
		prismaMock.preOrder.count.mockResolvedValue(2);

		const res = await unlink();

		expect(res.status).toBe(409);
		expect(await res.json()).toEqual({ error: OPEN_ORDERS });
		// Só os Pedidos desta agência: os de outra agência do mesmo fornecedor
		// continuam com quem responde.
		expect(prismaMock.preOrder.count).toHaveBeenCalledWith({
			where: {
				representativeId: "agency-1",
				supplierId: "sup-1",
				status: "ACTIVE",
				deletedAt: null,
			},
		});
		expect(prismaMock.representativeSupplier.delete).not.toHaveBeenCalled();
	});

	it("representante: sem Pedido em análise, desvincula", async () => {
		prismaMock.preOrder.count.mockResolvedValue(0);

		const res = await unlink();

		expect(res.status).toBe(200);
		expect(prismaMock.representativeSupplier.delete).toHaveBeenCalledWith({
			where: { id: "link-1" },
		});
	});

	it("representante sem vínculo continua 404, sem consultar Pedidos", async () => {
		prismaMock.representativeSupplier.findUnique.mockResolvedValue(null);

		const res = await unlink();

		expect(res.status).toBe(404);
		expect(prismaMock.preOrder.count).not.toHaveBeenCalled();
	});

	it("admin: remover todos os vínculos é barrado por Pedido em análise de qualquer agência", async () => {
		vi.mocked(requireAuth).mockResolvedValue(fakeUser("ADMIN") as never);
		prismaMock.preOrder.count.mockResolvedValue(1);

		const res = await unlink();

		expect(res.status).toBe(409);
		expect(await res.json()).toEqual({ error: OPEN_ORDERS });
		expect(prismaMock.preOrder.count).toHaveBeenCalledWith({
			where: { supplierId: "sup-1", status: "ACTIVE", deletedAt: null },
		});
		expect(prismaMock.representativeSupplier.deleteMany).not.toHaveBeenCalled();
	});

	it("admin: sem Pedido em análise, remove os vínculos", async () => {
		vi.mocked(requireAuth).mockResolvedValue(fakeUser("ADMIN") as never);
		prismaMock.preOrder.count.mockResolvedValue(0);

		const res = await unlink();

		expect(res.status).toBe(200);
		expect(prismaMock.representativeSupplier.deleteMany).toHaveBeenCalledWith({
			where: { supplierCompanyId: "sup-1" },
		});
	});
});
