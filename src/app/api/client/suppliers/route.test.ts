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
const { GET } = await import("./route");
const { GET: getAvailable } = await import("./available/route");
const { POST } = await import("./requests/route");

const company = (id: string) => ({
	id,
	name: id,
	cnpj: null,
	city: null,
	state: null,
	_count: { products: 1 },
});

// "ativo" tem agência; "orfao" ficou com linha de uma agência que saiu.
const rows = ["ativo", "orfao"].map((id) => ({
	supplierCompanyId: id,
	representativeCompanyId: "agency-1",
	createdAt: new Date("2026-01-01"),
	supplier: {
		...company(id),
		representedByAgencies:
			id === "ativo"
				? [{ representativeCompanyId: "agency-1", supplierCompanyId: id }]
				: [],
	},
}));

function request(supplierCompanyId: string) {
	return POST(
		new Request("http://localhost", {
			method: "POST",
			body: JSON.stringify({ supplierCompanyId }),
		}),
	);
}

describe("fornecedores do comprador sem representante ativo", () => {
	beforeEach(() => {
		resetPrismaMock();
		vi.mocked(requireAuth).mockResolvedValue(
			fakeUser("CLIENT", "loja") as never,
		);
		prismaMock.supplierClient.findMany.mockResolvedValue(rows as never);
		prismaMock.supplierLinkRequest.findMany.mockResolvedValue([] as never);
		prismaMock.supplierLinkRequest.findFirst.mockResolvedValue(null);
		prismaMock.supplierLinkRequest.create.mockResolvedValue({
			id: "req-1",
		} as never);
		prismaMock.company.findMany.mockResolvedValue([] as never);
		prismaMock.company.findUnique.mockResolvedValue({
			id: "s",
			type: "SUPPLIER",
		} as never);
		prismaMock.user.findMany.mockResolvedValue([] as never);
	});

	it("a lista marca quem está sem representante e só consulta a própria empresa", async () => {
		const body = await (await GET()).json();

		expect(
			(body.linked as { id: string; withoutRepresentative: boolean }[]).map(
				(s) => [s.id, s.withoutRepresentative],
			),
		).toEqual([
			["ativo", false],
			["orfao", true],
		]);
		for (const [args] of prismaMock.supplierClient.findMany.mock.calls) {
			expect(args?.where).toEqual({ clientCompanyId: "loja" });
		}
	});

	it("o fornecedor sem representante volta a ser solicitável", async () => {
		await getAvailable();

		expect(prismaMock.company.findMany).toHaveBeenCalledWith(
			expect.objectContaining({
				where: expect.objectContaining({ id: { notIn: ["ativo"] } }),
			}),
		);
		prismaMock.supplierClient.findUnique.mockResolvedValue({
			id: "row",
		} as never);
		expect((await request("orfao")).status).toBe(201);
		expect(prismaMock.supplierLinkRequest.create).toHaveBeenCalledWith({
			data: { supplierCompanyId: "orfao", clientCompanyId: "loja" },
		});
	});

	it("fornecedor com representante ativo continua recusando nova solicitação", async () => {
		prismaMock.supplierClient.findUnique.mockResolvedValue({
			id: "row",
		} as never);

		expect((await request("ativo")).status).toBe(409);
		expect(prismaMock.supplierLinkRequest.create).not.toHaveBeenCalled();
	});

	it("representante não usa a lista do comprador", async () => {
		const { AuthError } = await import("@/lib/auth-server");
		vi.mocked(requireAuth).mockRejectedValue(
			new AuthError("Acesso negado", 403),
		);

		expect((await GET()).status).toBe(403);
		expect((await request("orfao")).status).toBe(403);
		expect(prismaMock.supplierClient.findMany).not.toHaveBeenCalled();
	});
});
