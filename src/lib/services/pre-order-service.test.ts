import { beforeEach, describe, expect, it, vi } from "vitest";
import { prismaMock, resetPrismaMock } from "@/test/prisma-mock";

vi.mock("@/lib/db", () => ({ prisma: prismaMock }));
vi.mock("@/lib/email/mailer", () => ({
	sendNotificationEmail: vi.fn(async () => undefined),
}));

const { PreOrderService } = await import("./pre-order-service");
const { PreOrderCreateError } = await import("./pre-order-rules");
const { sendNotificationEmail } = await import("@/lib/email/mailer");

const CLIENT = "client-1";

function matchFor(id: string, supplierId: string, price: number) {
	return {
		id,
		clientProduct: { targetPrice: null },
		supplierMatches: [
			{
				supplierCompanyId: supplierId,
				supplierProductId: `prod-${id}`,
				price,
			},
		],
	};
}

function activeCarteira(...pairs: Array<[string, string]>) {
	const rows = pairs.map(([supplierCompanyId, representativeCompanyId]) => ({
		supplierCompanyId,
		representativeCompanyId,
	}));
	prismaMock.supplierClient.findMany.mockResolvedValue(rows as never);
	prismaMock.representativeSupplier.findMany.mockResolvedValue(rows as never);
}

function setupTwoSuppliers() {
	activeCarteira(["sup-A", "agency-1"], ["sup-B", "agency-2"]);
	prismaMock.comparison.findUnique.mockResolvedValue({
		clientId: CLIENT,
	} as never);
	prismaMock.$transaction.mockImplementation((async (
		cb: (tx: typeof prismaMock) => Promise<unknown>,
	) => cb(prismaMock)) as never);
	prismaMock.comparisonMatch.findMany
		.mockResolvedValueOnce([
			matchFor("m1", "sup-A", 10),
			matchFor("m2", "sup-A", 5),
		] as never)
		.mockResolvedValueOnce([matchFor("m3", "sup-B", 7)] as never);
	prismaMock.supplierClient.findUnique
		.mockResolvedValueOnce({ representativeCompanyId: "agency-1" } as never)
		.mockResolvedValueOnce({ representativeCompanyId: "agency-2" } as never);
	// As agências donas das carteiras seguem representando os fornecedores.
	prismaMock.representativeSupplier.findUnique.mockResolvedValue({
		id: "link",
	} as never);
	prismaMock.company.findUnique.mockResolvedValue({
		name: "Loja Demo",
	} as never);
	prismaMock.preOrder.create
		.mockResolvedValueOnce({
			id: "po-A",
			client: { name: "Loja Demo" },
			supplier: { name: "Fornecedor A" },
		} as never)
		.mockResolvedValueOnce({
			id: "po-B",
			client: { name: "Loja Demo" },
			supplier: { name: "Fornecedor B" },
		} as never);
	prismaMock.user.findMany.mockResolvedValue([
		{ id: "u1", email: "rep@agency.test" },
	] as never);
}

const batch = {
	comparisonId: "cmp-1",
	groups: [
		{
			supplierId: "sup-A",
			selectedMatches: ["m1", "m2"],
			quantities: { m1: 2 },
		},
		{ supplierId: "sup-B", selectedMatches: ["m3"] },
	],
};

describe("PreOrderService.createPreOrdersBatch", () => {
	beforeEach(() => {
		resetPrismaMock();
		vi.mocked(sendNotificationEmail).mockClear();
	});

	it("cria um Pedido por fornecedor e devolve o resumo por fornecedor", async () => {
		setupTwoSuppliers();

		const result = await PreOrderService.createPreOrdersBatch(
			batch as never,
			CLIENT,
		);

		expect(prismaMock.preOrder.create).toHaveBeenCalledTimes(2);
		expect(result).toEqual([
			{
				id: "po-A",
				supplierId: "sup-A",
				supplierName: "Fornecedor A",
				itemCount: 2,
				totalAmount: 25,
			},
			{
				id: "po-B",
				supplierId: "sup-B",
				supplierName: "Fornecedor B",
				itemCount: 1,
				totalAmount: 7,
			},
		]);
	});

	it("notifica os usuários da agência representante, não do fornecedor", async () => {
		setupTwoSuppliers();

		await PreOrderService.createPreOrdersBatch(batch as never, CLIENT);

		const companiesNotified = prismaMock.user.findMany.mock.calls.map(
			(c) => c[0]?.where?.companyId,
		);
		expect(companiesNotified).toEqual(["agency-1", "agency-2"]);
		expect(companiesNotified).not.toContain("sup-A");
		expect(companiesNotified).not.toContain("sup-B");

		const first = prismaMock.notification.createMany.mock.calls[0]?.[0];
		expect(first?.data).toMatchObject([
			{
				type: "PRE_ORDER_CREATED",
				message: "Loja Demo enviou um pedido para Fornecedor A — em análise",
			},
		]);
	});

	it("grupo sem carteira lança erro e não cria nada nem notifica", async () => {
		prismaMock.comparison.findUnique.mockResolvedValue({
			clientId: CLIENT,
		} as never);
		prismaMock.$transaction.mockImplementation((async (
			cb: (tx: typeof prismaMock) => Promise<unknown>,
		) => cb(prismaMock)) as never);
		prismaMock.comparisonMatch.findMany.mockResolvedValue([
			matchFor("m1", "sup-A", 10),
		] as never);
		prismaMock.supplierClient.findUnique.mockResolvedValue(null);
		activeCarteira();
		prismaMock.company.findMany.mockResolvedValue([] as never);

		await expect(
			PreOrderService.createPreOrdersBatch(
				{
					comparisonId: "cmp-1",
					groups: [{ supplierId: "sup-A", selectedMatches: ["m1"] }],
				} as never,
				CLIENT,
			),
		).rejects.toThrow(/carteira/);

		expect(prismaMock.preOrder.create).not.toHaveBeenCalled();
		expect(prismaMock.notification.createMany).not.toHaveBeenCalled();
	});

	it("agência da carteira que deixou de representar o fornecedor: não cria Pedido que ninguém poderia responder", async () => {
		setupTwoSuppliers();
		// sup-A segue representado pela agency-1; a agency-2 (dona da carteira
		// de sup-B) não representa mais o sup-B.
		prismaMock.representativeSupplier.findUnique.mockReset();
		prismaMock.representativeSupplier.findUnique
			.mockResolvedValueOnce({ id: "link-A" } as never)
			.mockResolvedValueOnce(null);

		const failed = PreOrderService.createPreOrdersBatch(batch as never, CLIENT);

		await expect(failed).rejects.toBeInstanceOf(PreOrderCreateError);
		await expect(failed).rejects.toThrow(
			"Fornecedor sem representante ativo para este cliente — o pedido não pode ser enviado",
		);
		// O vínculo conferido é o da agência dona da carteira com o fornecedor.
		expect(
			prismaMock.representativeSupplier.findUnique.mock.calls.map(
				(c) => c[0]?.where,
			),
		).toEqual([
			{
				representativeCompanyId_supplierCompanyId: {
					representativeCompanyId: "agency-1",
					supplierCompanyId: "sup-A",
				},
			},
			{
				representativeCompanyId_supplierCompanyId: {
					representativeCompanyId: "agency-2",
					supplierCompanyId: "sup-B",
				},
			},
		]);
		// O Pedido do sup-B não é criado e, como o lote é uma transação só que
		// falhou, ninguém é notificado.
		expect(prismaMock.preOrder.create).toHaveBeenCalledTimes(1);
		expect(prismaMock.notification.createMany).not.toHaveBeenCalled();
	});

	it("fornecedor sem agência ativa: falha antes da transação e nomeia o fornecedor", async () => {
		setupTwoSuppliers();
		prismaMock.representativeSupplier.findMany.mockResolvedValue([
			{ supplierCompanyId: "sup-A", representativeCompanyId: "agency-1" },
		] as never);
		prismaMock.company.findMany.mockResolvedValue([
			{ name: "Fornecedor B" },
		] as never);

		const failed = PreOrderService.createPreOrdersBatch(batch as never, CLIENT);

		await expect(failed).rejects.toBeInstanceOf(PreOrderCreateError);
		await expect(failed).rejects.toThrow(
			"Sem representante ativo na sua carteira para: Fornecedor B. Remova os itens desse fornecedor e envie o pedido novamente.",
		);
		expect(prismaMock.$transaction).not.toHaveBeenCalled();
		// Só nomeia empresas do tipo fornecedor.
		expect(prismaMock.company.findMany.mock.calls[0]?.[0]?.where).toEqual({
			id: { in: ["sup-B"] },
			type: "SUPPLIER",
		});
	});

	it("trava o vínculo agência-fornecedor antes de criar o Pedido", async () => {
		setupTwoSuppliers();

		await PreOrderService.createPreOrdersBatch(batch as never, CLIENT);

		const sql = prismaMock.$queryRaw.mock.calls.map((c) =>
			(c[0] as unknown as string[]).join("?"),
		);
		expect(sql).toHaveLength(2);
		expect(sql[0]).toContain('"representative_suppliers"');
		expect(sql[0]).toContain("FOR SHARE");
		expect(prismaMock.$queryRaw.mock.calls[0]?.slice(1)).toEqual([
			"agency-1",
			"sup-A",
		]);
		expect(
			prismaMock.$queryRaw.mock.invocationCallOrder[0] ?? Infinity,
		).toBeLessThan(prismaMock.preOrder.create.mock.invocationCallOrder[0] ?? 0);
	});

	it("trava os vínculos em ordem de fornecedor, mantendo a ordem do comprador na resposta", async () => {
		setupTwoSuppliers();
		const rep = { "sup-A": "agency-1", "sup-B": "agency-2" };
		prismaMock.supplierClient.findUnique.mockReset();
		prismaMock.supplierClient.findUnique.mockImplementation(((args: {
			where: {
				supplierCompanyId_clientCompanyId: {
					supplierCompanyId: keyof typeof rep;
				};
			};
		}) =>
			Promise.resolve({
				representativeCompanyId:
					rep[args.where.supplierCompanyId_clientCompanyId.supplierCompanyId],
			})) as never);
		prismaMock.comparisonMatch.findMany.mockReset();
		prismaMock.comparisonMatch.findMany
			.mockResolvedValueOnce([matchFor("m3", "sup-B", 7)] as never)
			.mockResolvedValueOnce([matchFor("m1", "sup-A", 10)] as never);

		const result = await PreOrderService.createPreOrdersBatch(
			{ comparisonId: "cmp-1", groups: [...batch.groups].reverse() } as never,
			CLIENT,
		);

		expect(prismaMock.$queryRaw.mock.calls.map((c) => c.slice(1))).toEqual([
			["agency-1", "sup-A"],
			["agency-2", "sup-B"],
		]);
		expect(result.map((r) => r.supplierId)).toEqual(["sup-B", "sup-A"]);
		expect(
			prismaMock.preOrder.create.mock.calls.map((c) => c[0]?.data.supplierId),
		).toEqual(["sup-B", "sup-A"]);
	});

	it("falhas de negócio são PreOrderCreateError (mensagem própria para o comprador)", async () => {
		// Comparação de outro cliente.
		prismaMock.comparison.findUnique.mockResolvedValue({
			clientId: "other",
		} as never);
		await expect(
			PreOrderService.createPreOrdersBatch(batch as never, CLIENT),
		).rejects.toBeInstanceOf(PreOrderCreateError);

		// Fornecedor sem carteira.
		activeCarteira();
		prismaMock.company.findMany.mockResolvedValue([] as never);
		prismaMock.comparison.findUnique.mockResolvedValue({
			clientId: CLIENT,
		} as never);
		prismaMock.$transaction.mockImplementation((async (
			cb: (tx: typeof prismaMock) => Promise<unknown>,
		) => cb(prismaMock)) as never);
		prismaMock.comparisonMatch.findMany.mockResolvedValue([
			matchFor("m1", "sup-A", 10),
		] as never);
		prismaMock.supplierClient.findUnique.mockResolvedValue(null);
		const oneGroup = {
			comparisonId: "cmp-1",
			groups: [{ supplierId: "sup-A", selectedMatches: ["m1"] }],
		};
		await expect(
			PreOrderService.createPreOrdersBatch(oneGroup as never, CLIENT),
		).rejects.toBeInstanceOf(PreOrderCreateError);

		// Nenhum produto válido.
		activeCarteira(["sup-A", "agency-1"]);
		prismaMock.comparisonMatch.findMany.mockResolvedValue([] as never);
		const noValid = PreOrderService.createPreOrdersBatch(
			oneGroup as never,
			CLIENT,
		);
		await expect(noValid).rejects.toBeInstanceOf(PreOrderCreateError);
		await expect(noValid).rejects.toThrow("Nenhum produto válido");
	});

	it("falha inesperada do banco NÃO vira PreOrderCreateError", async () => {
		activeCarteira(["sup-A", "agency-1"], ["sup-B", "agency-2"]);
		prismaMock.comparison.findUnique.mockResolvedValue({
			clientId: CLIENT,
		} as never);
		prismaMock.comparisonMatch.findMany.mockResolvedValue([] as never);
		prismaMock.$transaction.mockRejectedValue(
			new Error("Invalid `prisma.preOrder.create()` invocation"),
		);
		const failed = PreOrderService.createPreOrdersBatch(batch as never, CLIENT);
		await expect(failed).rejects.toThrow(/prisma\.preOrder/);
		await expect(failed).rejects.not.toBeInstanceOf(PreOrderCreateError);
	});

	it("rejeita comparação de outro cliente", async () => {
		prismaMock.comparison.findUnique.mockResolvedValue({
			clientId: "other",
		} as never);

		await expect(
			PreOrderService.createPreOrdersBatch(batch as never, CLIENT),
		).rejects.toThrow(/não autorizada/);
		expect(prismaMock.$transaction).not.toHaveBeenCalled();
	});
});

describe("PreOrderService.listPreOrders", () => {
	beforeEach(() => {
		resetPrismaMock();
		prismaMock.preOrder.findMany.mockResolvedValue([] as never);
		prismaMock.preOrder.count.mockResolvedValue(0 as never);
	});

	it("REPRESENTATIVE: filtra só pela agência dona do Pedido (histórico; outra agência não entra)", async () => {
		await PreOrderService.listPreOrders(
			{ representativeId: "agency-2", supplierIds: ["sup-A"] },
			"REPRESENTATIVE",
		);

		const where = { representativeId: "agency-2" };
		expect(prismaMock.preOrder.findMany.mock.calls[0]?.[0]?.where).toEqual(
			where,
		);
		expect(prismaMock.preOrder.count).toHaveBeenCalledWith({ where });
	});
});

describe("PreOrderService.notifyCompany", () => {
	beforeEach(() => {
		resetPrismaMock();
		vi.mocked(sendNotificationEmail).mockClear();
		prismaMock.user.findMany.mockResolvedValue([
			{ id: "u1", email: "a@b.test" },
		] as never);
	});

	it.each(["PRE_ORDER_PARTIAL", "PRE_ORDER_CANCELLED"] as const)(
		"envia e-mail para %s",
		async (type) => {
			await PreOrderService.notifyCompany("c1", type, "t", "m");
			expect(sendNotificationEmail).toHaveBeenCalledTimes(1);
		},
	);

	it("não notifica usuários removidos (soft delete) da empresa", async () => {
		await PreOrderService.notifyCompany("c1", "PRE_ORDER_CREATED", "t", "m");
		expect(prismaMock.user.findMany.mock.calls[0]?.[0]?.where).toEqual({
			companyId: "c1",
			deletedAt: null,
		});
	});

	it("não propaga falha de notificação", async () => {
		prismaMock.user.findMany.mockRejectedValue(new Error("db down"));
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		await expect(
			PreOrderService.notifyCompany("c1", "PRE_ORDER_CREATED", "t", "m"),
		).resolves.toBeUndefined();
	});
});
