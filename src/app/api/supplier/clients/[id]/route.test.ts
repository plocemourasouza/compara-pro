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
const { DELETE, GET, PUT } = await import("./route");

const row = {
	id: "row-x",
	supplierCompanyId: "sup-1",
	clientCompanyId: "client-1",
	representativeCompanyId: "agency-x",
	supplier: { id: "sup-1", name: "Fornecedor" },
};

type RowWhere = {
	supplierCompanyId?: string | { in: string[] };
	clientCompanyId?: string;
	representativeCompanyId?: string;
};

/** Aplica o `where` à única linha de carteira, como o banco faria. */
function matching(where: RowWhere) {
	const supplier = where.supplierCompanyId;
	const ok =
		(supplier === undefined ||
			(typeof supplier === "string"
				? supplier === row.supplierCompanyId
				: supplier.in.includes(row.supplierCompanyId))) &&
		(where.clientCompanyId ?? row.clientCompanyId) === row.clientCompanyId &&
		(where.representativeCompanyId ?? row.representativeCompanyId) ===
			row.representativeCompanyId;
	return ok ? [row] : [];
}

const owner = fakeUser("REPRESENTATIVE", "agency-x");
const otherAgency = fakeUser("REPRESENTATIVE", "agency-y");
const admin = fakeUser("ADMIN");

/** Fornecedores que a agência do usuário representa hoje. */
function represents(...supplierIds: string[]) {
	prismaMock.representativeSupplier.findMany.mockResolvedValue(
		supplierIds.map((supplierCompanyId) => ({ supplierCompanyId })) as never,
	);
}

const params = { params: Promise.resolve({ id: "client-1" }) };
const url = "http://localhost/api/supplier/clients/client-1";

const calls = {
	GET: () => GET(new Request(url), params),
	DELETE: () => DELETE(new Request(url, { method: "DELETE" }), params),
	"PUT (troca de e-mail)": () =>
		PUT(
			new Request(url, {
				method: "PUT",
				body: JSON.stringify({
					name: "Loja Demo",
					responsibleName: "Ana Lima",
					responsibleEmail: "novo@loja.example",
				}),
			}),
			params,
		),
};
const handlers = Object.entries(calls);

describe("/api/supplier/clients/[id] — a linha é da agência que a possui", () => {
	beforeEach(() => {
		resetPrismaMock();
		represents("sup-1");
		prismaMock.supplierClient.findMany.mockImplementation(((args: {
			where: RowWhere;
		}) => Promise.resolve(matching(args.where))) as never);
		prismaMock.supplierClient.deleteMany.mockResolvedValue({ count: 1 });
		prismaMock.company.findMany.mockResolvedValue([{ id: "sup-1" }] as never);
		prismaMock.company.findUnique.mockResolvedValue({
			id: "client-1",
			type: "CLIENT",
			name: "Loja Demo",
			cnpj: null,
		} as never);
		prismaMock.company.update.mockResolvedValue({
			id: "client-1",
			name: "Loja Demo",
		} as never);
		prismaMock.uploadHistory.findMany.mockResolvedValue([] as never);
		prismaMock.user.findFirst.mockResolvedValue({
			id: "buyer-1",
			email: "ana@loja.example",
		} as never);
		prismaMock.user.findUnique.mockResolvedValue(null);
	});

	function expectUntouched() {
		expect(prismaMock.company.findUnique).not.toHaveBeenCalled();
		expect(prismaMock.uploadHistory.findMany).not.toHaveBeenCalled();
		expect(prismaMock.supplierClient.deleteMany).not.toHaveBeenCalled();
		expect(prismaMock.company.update).not.toHaveBeenCalled();
		expect(prismaMock.user.update).not.toHaveBeenCalled();
	}

	it.each(handlers)(
		"%s: outra agência do mesmo fornecedor recebe 404",
		async (_name, call) => {
			vi.mocked(requireAuth).mockResolvedValue(otherAgency as never);

			expect((await call()).status).toBe(404);
			expectUntouched();
		},
	);

	it.each(handlers)(
		"%s: dona da linha que não representa mais o fornecedor recebe 404",
		async (_name, call) => {
			vi.mocked(requireAuth).mockResolvedValue(owner as never);
			represents();

			expect((await call()).status).toBe(404);
			expectUntouched();
		},
	);

	it.each(handlers)(
		"%s: usuário sem agência recebe 404",
		async (_name, call) => {
			vi.mocked(requireAuth).mockResolvedValue({
				...owner,
				company: null,
			} as never);

			expect((await call()).status).toBe(404);
			expectUntouched();
		},
	);

	it.each(
		handlers.flatMap(([name, call]) => [
			[name, "agência dona", owner, call] as const,
			[name, "admin", admin, call] as const,
		]),
	)("%s: %s segue autorizada", async (_name, _who, user, call) => {
		vi.mocked(requireAuth).mockResolvedValue(user as never);

		expect((await call()).status).toBe(200);
	});

	it("a dona troca o e-mail do contato e remove só a própria linha", async () => {
		vi.mocked(requireAuth).mockResolvedValue(owner as never);

		await calls["PUT (troca de e-mail)"]();
		await calls.DELETE();

		expect(prismaMock.user.update).toHaveBeenCalledWith(
			expect.objectContaining({
				where: { id: "buyer-1" },
				data: expect.objectContaining({ email: "novo@loja.example" }),
			}),
		);
		// O dono também entra no DELETE: a linha pode mudar de agência no meio.
		expect(prismaMock.supplierClient.deleteMany).toHaveBeenCalledWith({
			where: {
				id: { in: ["row-x"] },
				supplierCompanyId: { in: ["sup-1"] },
				representativeCompanyId: "agency-x",
			},
		});
	});
});
