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
const { getRepresentedSupplierIds } = await import("@/lib/auth-scope");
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

			expect(response.status).toBe(409);
			// Mesma resposta nos dois casos: não revela conta nem outra agência.
			expect(await response.json()).toEqual({
				error: "Cliente já está na sua carteira.",
			});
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

		expect(response.status).toBe(409);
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

		expect([first.status, second.status]).toEqual([409, 403]);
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
		"e-mail já cadastrado %s: userExisted só fala do próprio cliente",
		async (_label, companyId, userExisted) => {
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

			const response = await post(body);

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

		expect(response.status).toBe(409);
		expect(prismaMock.supplierClient.updateMany).not.toHaveBeenCalled();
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
