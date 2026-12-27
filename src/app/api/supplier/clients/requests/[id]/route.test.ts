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

function respond(action: "APPROVE" | "REJECT") {
	return PATCH(
		new Request("http://localhost", {
			method: "PATCH",
			body: JSON.stringify({ action }),
		}),
		{ params: Promise.resolve({ id: "req-1" }) },
	);
}
const approve = () => respond("APPROVE");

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
		prismaMock.supplierLinkRequest.updateMany.mockResolvedValue({ count: 1 });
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
		expect(prismaMock.supplierLinkRequest.updateMany).not.toHaveBeenCalled();
	});

	it("grava a resposta só se a solicitação ainda estiver pendente", async () => {
		expect((await respond("REJECT")).status).toBe(200);
		expect(prismaMock.supplierLinkRequest.updateMany).toHaveBeenCalledWith({
			where: { id: "req-1", status: "PENDING" },
			data: { status: "REJECTED", respondedAt: expect.any(Date) },
		});
	});

	it.each(["APPROVE", "REJECT"] as const)(
		"%s sobre solicitação respondida nesse meio-tempo: 409 e nada é gravado",
		async (action) => {
			prismaMock.supplierLinkRequest.updateMany.mockResolvedValue({ count: 0 });
			prismaMock.supplierClient.findUnique.mockResolvedValue(null);
			prismaMock.user.findMany.mockResolvedValue([{ id: "u-1" }] as never);

			const response = await respond(action);

			expect(response.status).toBe(409);
			expect(await response.json()).toEqual({
				error: "Solicitação já respondida",
			});
			expect(prismaMock.supplierClient.create).not.toHaveBeenCalled();
			expect(prismaMock.supplierClient.updateMany).not.toHaveBeenCalled();
			expect(prismaMock.notification.createMany).not.toHaveBeenCalled();
		},
	);
});
