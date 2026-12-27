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
const { PATCH } = await import("./route");

function approve() {
	return PATCH(
		new Request("http://localhost", {
			method: "PATCH",
			body: JSON.stringify({ action: "APPROVE" }),
		}),
		{ params: Promise.resolve({ id: "req-1" }) },
	);
}

describe("PATCH /api/supplier/clients/requests/[id] — linha de carteira existente", () => {
	beforeEach(() => {
		resetPrismaMock();
		vi.mocked(requireAuth).mockResolvedValue(
			fakeUser("REPRESENTATIVE", "agency-1") as never,
		);
		prismaMock.$transaction.mockImplementation((async (
			cb: (tx: typeof prismaMock) => Promise<unknown>,
		) => cb(prismaMock)) as never);
		prismaMock.supplierLinkRequest.findUnique.mockResolvedValue({
			id: "req-1",
			supplierCompanyId: "sup-1",
			clientCompanyId: "client-1",
			status: "PENDING",
			supplier: { name: "Fornecedor" },
		} as never);
		prismaMock.supplierClient.findUnique.mockResolvedValue({
			id: "row-1",
			representativeCompanyId: "agency-old",
		} as never);
		prismaMock.supplierClient.updateMany.mockResolvedValue({ count: 1 });
		prismaMock.user.findMany.mockResolvedValue([] as never);
	});

	it("agência da linha sem vínculo: a linha passa para quem aprovou", async () => {
		prismaMock.representativeSupplier.findUnique.mockResolvedValue(null);

		expect((await approve()).status).toBe(200);
		expect(prismaMock.supplierClient.updateMany).toHaveBeenCalledWith({
			where: {
				id: "row-1",
				representativeCompanyId: "agency-old",
				// A condição vai no próprio UPDATE: revínculo concorrente a invalida.
				representativeCompany: {
					representedSuppliers: { none: { supplierCompanyId: "sup-1" } },
				},
			},
			data: {
				representativeCompanyId: "agency-1",
				createdAt: expect.any(Date),
			},
		});
		expect(prismaMock.supplierClient.create).not.toHaveBeenCalled();
	});

	it("agência da linha revinculada entre a leitura e o UPDATE: nada muda na linha", async () => {
		prismaMock.representativeSupplier.findUnique.mockResolvedValue(null);
		// O banco reavalia a condição e não encontra linha parada.
		prismaMock.supplierClient.updateMany.mockImplementation(((args: {
			where: { representativeCompany?: unknown };
		}) =>
			Promise.resolve({
				count: args.where.representativeCompany ? 0 : 1,
			})) as never);

		expect((await approve()).status).toBe(200);
		const outcome =
			await prismaMock.supplierClient.updateMany.mock.results[0]?.value;
		expect(outcome).toEqual({ count: 0 });
		expect(prismaMock.supplierClient.updateMany).toHaveBeenCalledTimes(1);
		expect(prismaMock.supplierClient.create).not.toHaveBeenCalled();
	});

	it("agência da linha ainda representa o fornecedor: a linha fica como está", async () => {
		prismaMock.representativeSupplier.findUnique.mockResolvedValue({
			id: "link-old",
		} as never);

		expect((await approve()).status).toBe(200);
		expect(prismaMock.supplierClient.updateMany).not.toHaveBeenCalled();
		expect(prismaMock.supplierClient.create).not.toHaveBeenCalled();
	});

	it("agência que não representa o fornecedor não aprova nem reatribui", async () => {
		const { getRepresentedSupplierIds } = await import("@/lib/auth-scope");
		vi.mocked(getRepresentedSupplierIds).mockResolvedValueOnce(["sup-other"]);

		expect((await approve()).status).toBe(404);
		expect(prismaMock.supplierClient.updateMany).not.toHaveBeenCalled();
		expect(prismaMock.supplierLinkRequest.update).not.toHaveBeenCalled();
	});
});
