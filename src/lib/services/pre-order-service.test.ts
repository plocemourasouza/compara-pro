import { beforeEach, describe, expect, it, vi } from "vitest";
import { prismaMock, resetPrismaMock } from "@/test/prisma-mock";

vi.mock("@/lib/db", () => ({ prisma: prismaMock }));
vi.mock("@/lib/email/mailer", () => ({
	sendNotificationEmail: vi.fn(async () => undefined),
}));

const { PreOrderService } = await import("./pre-order-service");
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

function setupTwoSuppliers() {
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

	it("não propaga falha de notificação", async () => {
		prismaMock.user.findMany.mockRejectedValue(new Error("db down"));
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		await expect(
			PreOrderService.notifyCompany("c1", "PRE_ORDER_CREATED", "t", "m"),
		).resolves.toBeUndefined();
	});
});
