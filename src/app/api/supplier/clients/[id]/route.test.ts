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

function put(responsibleEmail: string, extra: Record<string, string> = {}) {
	return PUT(
		new Request(url, {
			method: "PUT",
			body: JSON.stringify({
				name: "Loja Demo",
				responsibleName: "Ana Lima",
				responsibleEmail,
				...extra,
			}),
		}),
		params,
	);
}
/** PUT que troca o e-mail de acesso do cliente. */
const putNewEmail = () => put("novo@loja.example");

const calls = {
	GET: () => GET(new Request(url), params),
	DELETE: () => DELETE(new Request(url, { method: "DELETE" }), params),
	// Mesmo e-mail já gravado: só os demais dados mudam.
	PUT: () => put("ana@loja.example"),
	"PUT (troca de e-mail)": putNewEmail,
};
const handlers = Object.entries(calls);
/** O que a agência dona da linha pode fazer; trocar o e-mail não é com ela. */
const ownerHandlers = handlers.filter(
	([name]) => name !== "PUT (troca de e-mail)",
);

describe("/api/supplier/clients/[id] — a linha é da agência que a possui", () => {
	let activatedUser: { id: string } | null = null;
	let contactEmail = "";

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
		activatedUser = null;
		contactEmail = "ana@loja.example";
		// Conta ativada = usuário com senha; as demais buscas são do contato.
		prismaMock.user.findFirst.mockImplementation(((args: {
			where: { password?: { not: null } };
		}) =>
			Promise.resolve(
				args.where.password
					? activatedUser
					: { id: "buyer-1", email: contactEmail },
			)) as never);
		prismaMock.$transaction.mockImplementation((async (
			cb: (tx: typeof prismaMock) => Promise<unknown>,
		) => cb(prismaMock)) as never);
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

	it.each([
		...ownerHandlers.map(
			([name, call]) => [name, "agência dona", owner, call] as const,
		),
		...handlers.map(([name, call]) => [name, "admin", admin, call] as const),
	])("%s: %s segue autorizada", async (_name, _who, user, call) => {
		vi.mocked(requireAuth).mockResolvedValue(user as never);

		expect((await call()).status).toBe(200);
	});

	it("a dona remove só a própria linha", async () => {
		vi.mocked(requireAuth).mockResolvedValue(owner as never);

		await calls.DELETE();

		// O dono também entra no DELETE: a linha pode mudar de agência no meio.
		expect(prismaMock.supplierClient.deleteMany).toHaveBeenCalledWith({
			where: {
				id: { in: ["row-x"] },
				supplierCompanyId: { in: ["sup-1"] },
				representativeCompanyId: "agency-x",
			},
		});
	});

	function expectNothingSaved() {
		expect(prismaMock.company.update).not.toHaveBeenCalled();
		expect(prismaMock.user.update).not.toHaveBeenCalled();
	}

	// Quem controla o e-mail de acesso recebe o código de ativação e entra como
	// o comprador; a agência não o redireciona, com a conta ativada ou não.
	it.each([
		["conta ainda não ativada", null],
		["conta ativada pelo próprio contato", { id: "buyer-1" }],
		["conta ativada por outro usuário da empresa", { id: "buyer-2" }],
	])(
		"%s: a dona não troca o e-mail de acesso e nada é salvo",
		async (_label, user) => {
			vi.mocked(requireAuth).mockResolvedValue(owner as never);
			activatedUser = user;

			const response = await putNewEmail();

			expect(response.status).toBe(403);
			expect(await response.json()).toEqual({
				error:
					"Para trocar o e-mail de acesso do cliente, fale com o administrador.",
			});
			expectNothingSaved();
		},
	);

	it("a dona não descobre se um e-mail já tem conta", async () => {
		vi.mocked(requireAuth).mockResolvedValue(owner as never);
		prismaMock.user.findUnique.mockResolvedValue({ id: "alheio" } as never);

		const response = await putNewEmail();

		// Mesma resposta de qualquer troca: nada de "e-mail já usado".
		expect(response.status).toBe(403);
		expect(prismaMock.user.findUnique).not.toHaveBeenCalled();
		expectNothingSaved();
	});

	it("cliente com conta ativada: o admin troca o e-mail", async () => {
		vi.mocked(requireAuth).mockResolvedValue(admin as never);
		activatedUser = { id: "buyer-1" };

		expect((await putNewEmail()).status).toBe(200);
		expect(prismaMock.user.update).toHaveBeenCalledWith(
			expect.objectContaining({
				where: { id: "buyer-1" },
				data: expect.objectContaining({ email: "novo@loja.example" }),
			}),
		);
	});

	it.each(["ana@loja.example", "Ana@Loja.example"])(
		"cliente com conta ativada e e-mail mantido (gravado como %s): a dona salva os demais dados",
		async (stored) => {
			vi.mocked(requireAuth).mockResolvedValue(owner as never);
			activatedUser = { id: "buyer-1" };
			contactEmail = stored;

			const response = await PUT(
				new Request(url, {
					method: "PUT",
					body: JSON.stringify({
						name: "Loja Renomeada",
						responsibleName: "Ana Lima",
						responsibleEmail: stored,
					}),
				}),
				params,
			);

			expect(response.status).toBe(200);
			expect(prismaMock.company.update).toHaveBeenCalledTimes(1);
			// O usuário é do comprador: a agência não regrava nome, telefone nem
			// e-mail dele.
			expect(prismaMock.user.update).not.toHaveBeenCalled();
		},
	);

	it("admin: e-mail de outro usuário dá 409 e nada é salvo", async () => {
		vi.mocked(requireAuth).mockResolvedValue(admin as never);
		prismaMock.user.findUnique.mockResolvedValue({ id: "alheio" } as never);

		expect((await putNewEmail()).status).toBe(409);
		expectNothingSaved();
	});

	it("admin corrige só a caixa do e-mail de login, como antes", async () => {
		vi.mocked(requireAuth).mockResolvedValue(admin as never);
		contactEmail = "Novo@Loja.example";

		expect((await putNewEmail()).status).toBe(200);
		expect(prismaMock.user.update).toHaveBeenCalledWith(
			expect.objectContaining({
				data: expect.objectContaining({ email: "novo@loja.example" }),
			}),
		);
	});

	const CNPJ = "11222333000181";
	const OTHER_CNPJ = "45723174000110";

	function clientHasCnpj(cnpj: string | null) {
		prismaMock.company.findUnique.mockResolvedValue({
			id: "client-1",
			type: "CLIENT",
			name: "Loja Demo",
			cnpj,
		} as never);
		prismaMock.company.findFirst.mockResolvedValue(null);
	}

	// Com o CNPJ livre, a agência recriaria o comprador como "cliente novo" e
	// receberia o código de ativação de uma empresa com a identidade dele.
	it.each([
		["trocar", OTHER_CNPJ],
		["apagar", ""],
	])(
		"a dona não pode %s o CNPJ já gravado e nada é salvo",
		async (_l, cnpj) => {
			vi.mocked(requireAuth).mockResolvedValue(owner as never);
			clientHasCnpj(CNPJ);

			const response = await put("ana@loja.example", { cnpj });

			expect(response.status).toBe(403);
			expect(await response.json()).toEqual({
				error: "Para alterar o CNPJ do cliente, fale com o administrador.",
			});
			expectNothingSaved();
		},
	);

	it.each([
		["mantém o CNPJ gravado (com máscara)", CNPJ, "11.222.333/0001-81"],
		["preenche o CNPJ que faltava", null, CNPJ],
	])("a dona %s", async (_l, stored, sent) => {
		vi.mocked(requireAuth).mockResolvedValue(owner as never);
		clientHasCnpj(stored);

		expect((await put("ana@loja.example", { cnpj: sent })).status).toBe(200);
		expect(prismaMock.company.update).toHaveBeenCalledWith(
			expect.objectContaining({
				data: expect.objectContaining({ cnpj: CNPJ }),
			}),
		);
	});

	it("o admin troca o CNPJ", async () => {
		vi.mocked(requireAuth).mockResolvedValue(admin as never);
		clientHasCnpj(CNPJ);

		expect((await put("ana@loja.example", { cnpj: OTHER_CNPJ })).status).toBe(
			200,
		);
		expect(prismaMock.company.update).toHaveBeenCalledWith(
			expect.objectContaining({
				data: expect.objectContaining({ cnpj: OTHER_CNPJ }),
			}),
		);
	});

	it("o admin, sem trocar o e-mail, não o regrava", async () => {
		vi.mocked(requireAuth).mockResolvedValue(admin as never);

		await calls.PUT();

		// Uma troca concorrente do e-mail não é desfeita por este PUT.
		const data = prismaMock.user.update.mock.calls[0]?.[0].data;
		expect(data).toMatchObject({ name: "Ana Lima" });
		expect(data).not.toHaveProperty("email");
	});

	it("empresa e contato são gravados na mesma transação", async () => {
		vi.mocked(requireAuth).mockResolvedValue(owner as never);
		prismaMock.$transaction.mockResolvedValue({ id: "client-1" } as never);

		await calls.PUT();

		// A transação simulada não roda o callback: nada pode escapar dela.
		expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
		expectNothingSaved();
	});
});
