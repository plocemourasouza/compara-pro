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
const { GET, POST } = await import("./route");

function post(body: unknown) {
	return POST(
		new Request("http://localhost/api/representative/suppliers", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(body),
		}),
	);
}

describe("POST /api/representative/suppliers", () => {
	beforeEach(() => {
		resetPrismaMock();
		vi.mocked(requireAuth).mockResolvedValue(
			fakeUser("REPRESENTATIVE", "agency-1") as never,
		);
	});

	it("não reivindica nem reescreve fornecedor de outra agência", async () => {
		prismaMock.company.findFirst.mockResolvedValue({
			id: "sup-1",
			type: "SUPPLIER",
			name: "Fornecedor Beta",
		} as never);

		const response = await post({
			name: "Fornecedor Beta alterado",
			cnpj: "22.222.222/0001-91",
		});

		expect(response.status).toBe(409);
		expect(prismaMock.company.update).not.toHaveBeenCalled();
		expect(prismaMock.company.create).not.toHaveBeenCalled();
		expect(prismaMock.representativeSupplier.upsert).not.toHaveBeenCalled();
	});

	it("cria fornecedor novo e vincula à agência", async () => {
		prismaMock.company.findFirst.mockResolvedValue(null);
		prismaMock.company.create.mockResolvedValue({
			id: "sup-new",
			name: "Fornecedor Novo",
		} as never);

		const response = await post({ name: "Fornecedor Novo" });

		expect(response.status).toBe(201);
		expect(prismaMock.company.create).toHaveBeenCalled();
		expect(prismaMock.representativeSupplier.upsert).toHaveBeenCalled();
	});

	it("reapresentar o próprio fornecedor não altera o cadastro", async () => {
		prismaMock.company.findFirst.mockResolvedValue({
			id: "sup-1",
			type: "SUPPLIER",
			name: "Fornecedor Alfa",
		} as never);
		prismaMock.representativeSupplier.findUnique.mockResolvedValue({
			id: "link-1",
		} as never);

		const response = await post({
			name: "Nome diferente",
			cnpj: "11.111.111/0001-91",
		});

		expect(response.status).toBe(201);
		expect(await response.json()).toEqual({
			supplier: { id: "sup-1", name: "Fornecedor Alfa" },
		});
		expect(prismaMock.company.update).not.toHaveBeenCalled();
		// Sem escrita: o admin pode ter removido o vínculo depois da leitura.
		expect(prismaMock.representativeSupplier.upsert).not.toHaveBeenCalled();
	});

	it.each([
		["carteira", "supplierClient"],
		["Pedido", "preOrder"],
	] as const)(
		"agência que já representou o fornecedor (%s antigo) não se revincula sozinha",
		async (_label, model) => {
			prismaMock.company.findFirst.mockResolvedValue({
				id: "sup-1",
				type: "SUPPLIER",
				name: "Fornecedor Beta",
			} as never);
			prismaMock[model].findFirst.mockResolvedValue({ id: "x" } as never);

			const response = await post({
				name: "Outro nome",
				cnpj: "22.222.222/0001-91",
			});

			expect(response.status).toBe(409);
			expect(await response.json()).toEqual({
				error: "Fornecedor já cadastrado.",
			});
			expect(prismaMock.company.update).not.toHaveBeenCalled();
			expect(prismaMock.representativeSupplier.upsert).not.toHaveBeenCalled();
		},
	);

	it("admin revincula a agência ao fornecedor existente", async () => {
		vi.mocked(requireAuth).mockResolvedValue(fakeUser("ADMIN") as never);
		const supplier = { id: "sup-1", type: "SUPPLIER", name: "Fornecedor Beta" };
		prismaMock.company.findFirst
			.mockResolvedValueOnce({ id: "agency-1" } as never)
			.mockResolvedValueOnce(supplier as never);
		prismaMock.company.update.mockResolvedValue(supplier as never);

		const response = await post({
			name: "Fornecedor Beta",
			cnpj: "22.222.222/0001-91",
			representativeCompanyId: "agency-1",
		});

		expect(response.status).toBe(201);
		expect(prismaMock.representativeSupplier.upsert).toHaveBeenCalled();
	});
});

describe("GET /api/representative/suppliers", () => {
	/** Fake: a contagem da relação respeita o filtro de dona, se houver. */
	function arrange() {
		const owners = ["agency-1", "agency-2", "agency-2"];
		prismaMock.representativeSupplier.findMany.mockResolvedValue([
			{ supplierCompanyId: "sup-1" },
		] as never);
		prismaMock.uploadHistory.findMany.mockResolvedValue([] as never);
		prismaMock.company.findMany.mockImplementation(((args: {
			select: {
				_count?: {
					select: {
						carteiraClientes:
							| true
							| { where: { representativeCompanyId: string } };
					};
				};
			};
		}) => {
			const count = args.select._count;
			// Consulta de ids do ADMIN (scopedSupplierIds).
			if (!count) return Promise.resolve([{ id: "sup-1" }]);
			const filter = count.select.carteiraClientes;
			const clients =
				filter === true
					? owners.length
					: owners.filter((o) => o === filter.where.representativeCompanyId)
							.length;
			return Promise.resolve([
				{
					id: "sup-1",
					name: "Fornecedor Alfa",
					cnpj: null,
					city: null,
					state: null,
					_count: { products: 0, carteiraClientes: clients },
				},
			]);
		}) as never);
	}

	beforeEach(() => resetPrismaMock());

	it("representante: clientCount conta só as linhas de carteira da própria agência", async () => {
		vi.mocked(requireAuth).mockResolvedValue(
			fakeUser("REPRESENTATIVE", "agency-1") as never,
		);
		arrange();

		const body = await (await GET()).json();

		expect(body.suppliers[0].clientCount).toBe(1);
	});

	it("admin: clientCount conta as linhas de todas as agências", async () => {
		vi.mocked(requireAuth).mockResolvedValue(fakeUser("ADMIN") as never);
		arrange();

		const body = await (await GET()).json();

		expect(body.suppliers[0].clientCount).toBe(3);
	});
});
