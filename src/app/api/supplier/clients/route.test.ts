import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeUser } from "@/test/auth-mock";
import { prismaMock, resetPrismaMock } from "@/test/prisma-mock";

vi.mock("@/lib/db", () => ({ prisma: prismaMock }));
vi.mock("@/lib/auth-scope", () => ({
	getRepresentedSupplierIds: vi.fn(async () => ["sup-1"]),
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
const { getRepresentedSupplierIds, scopedSupplierIds } = await import(
	"@/lib/auth-scope"
);
const { GET, POST } = await import("./route");

function post(body: unknown) {
	return POST(
		new Request("http://localhost/api/supplier/clients", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(body),
		}),
	);
}

const body = {
	supplierCompanyId: "sup-1",
	companyName: "Loja alterada",
	cnpj: "44.444.444/0001-91",
	userName: "Ana Lima",
	userEmail: "ana@loja.example",
};

/** Recusa única da agência: não diz se outra agência atende o cliente. */
const NEUTRAL_REFUSAL = {
	error:
		"Não foi possível adicionar este cliente. O cliente pode solicitar o vínculo pela plataforma.",
};

describe("POST /api/supplier/clients", () => {
	beforeEach(() => {
		resetPrismaMock();
		vi.mocked(requireAuth).mockResolvedValue(
			fakeUser("REPRESENTATIVE", "agency-1") as never,
		);
	});

	it("não reescreve nem vincula cliente que a agência não atende", async () => {
		prismaMock.company.findFirst.mockResolvedValue({
			id: "client-1",
			type: "CLIENT",
			name: "Loja Demo",
		} as never);
		prismaMock.supplierClient.findUnique.mockResolvedValue(null);
		prismaMock.supplierClient.findFirst.mockResolvedValue(null);
		prismaMock.supplierLinkRequest.findFirst.mockResolvedValue(null);

		const response = await post(body);

		expect(response.status).toBe(403);
		expect(prismaMock.company.update).not.toHaveBeenCalled();
		expect(prismaMock.supplierClient.create).not.toHaveBeenCalled();
		expect(prismaMock.user.create).not.toHaveBeenCalled();
	});

	it("vincula cliente já atendido pela agência sem alterar o cadastro", async () => {
		prismaMock.company.findFirst.mockResolvedValue({
			id: "client-1",
			type: "CLIENT",
			name: "Loja Demo",
		} as never);
		prismaMock.supplierClient.findUnique.mockResolvedValue(null);
		prismaMock.supplierClient.findFirst.mockResolvedValue({
			id: "link-existente",
		} as never);
		prismaMock.user.findUnique.mockResolvedValue({
			id: "u-existente",
		} as never);

		const response = await post(body);

		expect(response.status).toBe(201);
		expect(prismaMock.company.update).not.toHaveBeenCalled();
		expect(prismaMock.supplierClient.create).toHaveBeenCalledWith({
			data: {
				supplierCompanyId: "sup-1",
				clientCompanyId: "client-1",
				representativeCompanyId: "agency-1",
			},
		});
	});

	function expectNothingWritten() {
		expect(prismaMock.supplierClient.updateMany).not.toHaveBeenCalled();
		expect(prismaMock.supplierClient.create).not.toHaveBeenCalled();
		expect(prismaMock.company.update).not.toHaveBeenCalled();
		expect(prismaMock.user.create).not.toHaveBeenCalled();
	}

	function staleRow(oldAgencyStillLinked: boolean) {
		prismaMock.company.findFirst.mockResolvedValue({
			id: "client-1",
			type: "CLIENT",
			name: "Loja Demo",
		} as never);
		prismaMock.supplierClient.findUnique.mockResolvedValue({
			id: "row-1",
			representativeCompanyId: "agency-old",
		} as never);
		prismaMock.representativeSupplier.findUnique.mockResolvedValue(
			(oldAgencyStillLinked ? { id: "link-old" } : null) as never,
		);
		prismaMock.supplierClient.updateMany.mockResolvedValue({ count: 1 });
	}

	it.each([
		["sem usuário com o e-mail", null],
		["com o e-mail já cadastrado", { id: "u-alheio", companyId: "other" }],
	])(
		"não reatribui linha parada nem cria login (%s)",
		async (_label, existingUser) => {
			staleRow(false);
			prismaMock.supplierClient.findFirst.mockResolvedValue(null);
			prismaMock.supplierLinkRequest.findFirst.mockResolvedValue(null);
			prismaMock.user.findUnique.mockResolvedValue(existingUser as never);

			const response = await post(body);

			expect(response.status).toBe(403);
			// Mesma resposta nos dois casos: não revela conta nem outra agência.
			expect(await response.json()).toEqual(NEUTRAL_REFUSAL);
			expectNothingWritten();
		},
	);

	it("solicitação aprovada pela agência anterior não autoriza convite sobre linha parada", async () => {
		staleRow(false);
		prismaMock.supplierClient.findFirst.mockResolvedValue(null);
		prismaMock.supplierLinkRequest.findFirst.mockResolvedValue({
			id: "req-antiga",
		} as never);
		prismaMock.user.findUnique.mockResolvedValue(null);

		const response = await post(body);

		expect(response.status).toBe(403);
		expect(await response.json()).not.toHaveProperty("activation");
		expectNothingWritten();
	});

	it("solicitação aprovada sem linha na carteira não autoriza: não registra qual agência aprovou", async () => {
		prismaMock.company.findFirst.mockResolvedValue({
			id: "client-1",
			type: "CLIENT",
			name: "Loja Demo",
		} as never);
		prismaMock.supplierClient.findUnique.mockResolvedValue(null);
		prismaMock.supplierClient.findFirst.mockResolvedValue(null);
		prismaMock.supplierLinkRequest.findFirst.mockResolvedValue({
			id: "req-antiga",
		} as never);
		prismaMock.user.findUnique.mockResolvedValue(null);

		expect((await post(body)).status).toBe(403);
		expectNothingWritten();
	});

	it("duas chamadas em sequência não dão à agência um login na empresa do comprador", async () => {
		// Linha (sup-1, client-1) parada; sup-2 também é da agência atacante.
		const row = {
			id: "row-1",
			supplierCompanyId: "sup-1",
			representativeCompanyId: "agency-old",
		};
		staleRow(false);
		prismaMock.supplierClient.findUnique.mockImplementation(((args: {
			where: {
				supplierCompanyId_clientCompanyId: { supplierCompanyId: string };
			};
		}) =>
			Promise.resolve(
				args.where.supplierCompanyId_clientCompanyId.supplierCompanyId ===
					row.supplierCompanyId
					? { ...row }
					: null,
			)) as never);
		prismaMock.supplierClient.findFirst.mockImplementation(((args: {
			where: { representativeCompanyId: string };
		}) =>
			Promise.resolve(
				args.where.representativeCompanyId === row.representativeCompanyId
					? { id: row.id }
					: null,
			)) as never);
		prismaMock.supplierClient.updateMany.mockImplementation(((args: {
			data: { representativeCompanyId: string };
		}) => {
			row.representativeCompanyId = args.data.representativeCompanyId;
			return Promise.resolve({ count: 1 });
		}) as never);
		prismaMock.supplierLinkRequest.findFirst.mockResolvedValue(null);
		prismaMock.user.findUnique.mockResolvedValue(null);
		vi.mocked(getRepresentedSupplierIds)
			.mockResolvedValueOnce(["sup-1", "sup-2"])
			.mockResolvedValueOnce(["sup-1", "sup-2"]);

		const first = await post(body);
		const second = await post({
			...body,
			supplierCompanyId: "sup-2",
			userEmail: "atacante@agencia.example",
		});

		expect([first.status, second.status]).toEqual([403, 403]);
		expect(await second.json()).not.toHaveProperty("activation");
		expect(row.representativeCompanyId).toBe("agency-old");
		expectNothingWritten();
	});

	it("admin também não reatribui linha parada por esta rota", async () => {
		vi.mocked(requireAuth).mockResolvedValue(fakeUser("ADMIN") as never);
		staleRow(false);
		prismaMock.representativeSupplier.findUnique
			.mockResolvedValueOnce({ id: "link-1" } as never)
			.mockResolvedValue(null);

		const response = await post({
			...body,
			representativeCompanyId: "agency-1",
		});

		expect(response.status).toBe(409);
		expectNothingWritten();
	});

	it.each([
		["de outra empresa", "other", false],
		["do próprio cliente", "client-1", true],
	])(
		"admin, e-mail já cadastrado %s: userExisted só fala do próprio cliente",
		async (_label, companyId, userExisted) => {
			asAdmin();
			prismaMock.company.findFirst.mockResolvedValue({
				id: "client-1",
				type: "CLIENT",
				name: "Loja Demo",
			} as never);
			prismaMock.supplierClient.findUnique.mockResolvedValue(null);
			prismaMock.supplierClient.findFirst.mockResolvedValue({
				id: "link-existente",
			} as never);
			prismaMock.user.findUnique.mockResolvedValue({
				id: "u-1",
				companyId,
			} as never);

			const response = await post({
				...body,
				representativeCompanyId: "agency-1",
			});

			expect(response.status).toBe(201);
			expect(await response.json()).toMatchObject({
				activation: null,
				userExisted,
			});
		},
	);

	it("linha de agência que ainda representa o fornecedor continua bloqueada", async () => {
		staleRow(true);

		const response = await post(body);

		expect(response.status).toBe(403);
		expect(prismaMock.supplierClient.updateMany).not.toHaveBeenCalled();
	});

	function asAdmin() {
		vi.mocked(requireAuth).mockResolvedValue(fakeUser("ADMIN") as never);
		prismaMock.representativeSupplier.findUnique.mockResolvedValue({
			id: "link-1",
		} as never);
	}

	/** Cliente existente com estas linhas de carteira; o `where` é aplicado. */
	function existingClient(
		...rows: { supplierCompanyId: string; representativeCompanyId: string }[]
	) {
		prismaMock.company.findFirst.mockResolvedValue({
			id: "client-1",
			type: "CLIENT",
			name: "Loja Demo",
		} as never);
		prismaMock.supplierClient.findUnique.mockImplementation(((args: {
			where: {
				supplierCompanyId_clientCompanyId: { supplierCompanyId: string };
			};
		}) =>
			Promise.resolve(
				rows.find(
					(r) =>
						r.supplierCompanyId ===
						args.where.supplierCompanyId_clientCompanyId.supplierCompanyId,
				) ?? null,
			)) as never);
		prismaMock.supplierClient.findFirst.mockImplementation(((args: {
			where: {
				representativeCompanyId?: string;
				supplierCompanyId?: { in: string[] };
			};
		}) =>
			Promise.resolve(
				rows.find(
					(r) =>
						(args.where.representativeCompanyId === undefined ||
							args.where.representativeCompanyId ===
								r.representativeCompanyId) &&
						(args.where.supplierCompanyId?.in.includes(r.supplierCompanyId) ??
							true),
				) ?? null,
			)) as never);
	}

	it.each([
		["desconhecido", null],
		["de usuário do próprio cliente", { id: "u-1", companyId: "client-1" }],
		["de outra empresa", { id: "u-2", companyId: "other" }],
	])(
		"cliente existente da agência, fornecedor recém-criado por ela, e-mail %s: só o vínculo, sem usuário nem código",
		async (_label, existingUser) => {
			existingClient({
				supplierCompanyId: "sup-1",
				representativeCompanyId: "agency-1",
			});
			vi.mocked(getRepresentedSupplierIds).mockResolvedValueOnce([
				"sup-1",
				"sup-fantasma",
			]);
			prismaMock.user.findUnique.mockResolvedValue(existingUser as never);

			const response = await post({
				...body,
				supplierCompanyId: "sup-fantasma",
				userEmail: "atacante@agencia.example",
			});

			expect(response.status).toBe(201);
			// Resposta idêntica nos três casos: não revela se o e-mail tem conta.
			expect(await response.json()).toEqual({
				client: { id: "client-1", name: "Loja Demo" },
				activation: null,
				userExisted: false,
			});
			expect(prismaMock.user.create).not.toHaveBeenCalled();
			expect(prismaMock.supplierClient.create).toHaveBeenCalledWith({
				data: {
					supplierCompanyId: "sup-fantasma",
					clientCompanyId: "client-1",
					representativeCompanyId: "agency-1",
				},
			});
		},
	);

	it("linha própria de fornecedor que a agência não representa mais não autoriza", async () => {
		existingClient({
			supplierCompanyId: "sup-antigo",
			representativeCompanyId: "agency-1",
		});
		vi.mocked(scopedSupplierIds).mockResolvedValue(["sup-1"]);
		prismaMock.user.findUnique.mockResolvedValue(null);

		const response = await post(body);

		expect(response.status).toBe(403);
		expect(await response.json()).toEqual(NEUTRAL_REFUSAL);
		expectNothingWritten();
	});

	it("só a dona da linha lê 'já está na sua carteira'", async () => {
		existingClient({
			supplierCompanyId: "sup-1",
			representativeCompanyId: "agency-1",
		});

		const response = await post(body);

		expect(response.status).toBe(409);
		expect(await response.json()).toEqual({
			error: "Cliente já está na sua carteira.",
		});
		expectNothingWritten();
	});

	it("cliente de outra agência e cliente sem vínculo recebem a mesma recusa", async () => {
		existingClient({
			supplierCompanyId: "sup-1",
			representativeCompanyId: "agency-2",
		});
		const held = await post(body);
		existingClient();
		const unlinked = await post(body);

		expect(held.status).toBe(unlinked.status);
		expect(await held.json()).toEqual(NEUTRAL_REFUSAL);
		expect(await unlinked.json()).toEqual(NEUTRAL_REFUSAL);
		expectNothingWritten();
	});

	it("cliente novo: a agência cria o primeiro usuário e recebe o código", async () => {
		prismaMock.company.findFirst.mockResolvedValue(null);
		prismaMock.company.create.mockResolvedValue({
			id: "client-new",
			name: "Loja Nova",
		} as never);
		prismaMock.user.findUnique.mockResolvedValue(null);

		const response = await post(body);

		expect(response.status).toBe(201);
		expect(await response.json()).toMatchObject({
			client: { id: "client-new" },
			activation: { code: expect.stringMatching(/^\d{6}$/) },
			userExisted: false,
		});
		expect(prismaMock.user.create).toHaveBeenCalledWith({
			data: expect.objectContaining({
				email: "ana@loja.example",
				companyId: "client-new",
				password: null,
			}),
		});
	});

	it("admin: cliente existente ainda recebe usuário e código", async () => {
		asAdmin();
		existingClient();
		prismaMock.user.findUnique.mockResolvedValue(null);

		const response = await post({
			...body,
			representativeCompanyId: "agency-1",
		});

		expect(response.status).toBe(201);
		expect(await response.json()).toMatchObject({
			activation: { code: expect.any(String) },
		});
		expect(prismaMock.user.create).toHaveBeenCalledTimes(1);
	});

	it("agência que não representa o fornecedor não reatribui nada", async () => {
		staleRow(false);

		const response = await post({ ...body, supplierCompanyId: "sup-other" });

		expect(response.status).toBe(403);
		expect(prismaMock.supplierClient.updateMany).not.toHaveBeenCalled();
	});
});

describe("GET /api/supplier/clients — cada agência vê só as próprias linhas", () => {
	const rows = [
		{
			id: "row-x",
			supplierCompanyId: "sup-1",
			clientCompanyId: "client-x",
			representativeCompanyId: "agency-x",
			createdAt: new Date("2026-01-01"),
			client: {
				id: "client-x",
				name: "Cliente X",
				cnpj: null,
				city: null,
				state: null,
			},
			supplier: { id: "sup-1", name: "Fornecedor" },
		},
	];

	beforeEach(() => {
		resetPrismaMock();
		prismaMock.supplierClient.findMany.mockImplementation(((args: {
			where: {
				supplierCompanyId: { in: string[] };
				representativeCompanyId?: string;
			};
		}) =>
			Promise.resolve(
				rows.filter(
					(r) =>
						args.where.supplierCompanyId.in.includes(r.supplierCompanyId) &&
						(args.where.representativeCompanyId === undefined ||
							args.where.representativeCompanyId === r.representativeCompanyId),
				),
			)) as never);
		(
			prismaMock.uploadHistory.groupBy as unknown as {
				mockResolvedValue: (v: unknown) => void;
			}
		).mockResolvedValue([]);
	});

	it.each([
		["agência dona", fakeUser("REPRESENTATIVE", "agency-x"), ["client-x"]],
		["outra agência do fornecedor", fakeUser("REPRESENTATIVE", "agency-y"), []],
		["admin", fakeUser("ADMIN"), ["client-x"]],
	])("%s", async (_label, user, expected) => {
		vi.mocked(requireAuth).mockResolvedValue(user as never);

		const response = await GET();
		const json = (await response.json()) as { clients: { id: string }[] };

		expect(response.status).toBe(200);
		expect(json.clients.map((c) => c.id)).toEqual(expected);
	});
});
