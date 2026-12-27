/**
 * Retroactive characterization test — F6 AC-02 / AC-ERROR-01.
 *
 * `createManualMatchAction` already resolves the supplier product from the
 * `products` catalog (via `Product.id`, the real FK target of
 * `SupplierMatch.supplierProductId`); there is no RED phase to replay (see
 * .specs/features/f6-supplier-staging-cleanup). The negative case that
 * matters: before F6 this action could resolve a supplier product id that
 * pointed at `uploadedProduct` (client staging) instead of `products`,
 * producing a dangling FK. Asserting the lookup is `prisma.product.findUnique`
 * — and that a CLIENT-owned product is rejected exactly like a missing one —
 * is what would have caught that regression.
 *
 * Note: this action does not throw on business-rule failures — it catches
 * everything and returns `{ error: string }`. Tests assert on the return
 * value, not on a thrown exception.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeUser } from "@/test/auth-mock";
import { prismaMock, resetPrismaMock } from "@/test/prisma-mock";

vi.mock("@/lib/db", () => ({ prisma: prismaMock }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth-server", () => ({
	requireAuth: vi.fn().mockResolvedValue(fakeUser("CLIENT", "c1")),
}));

const { createManualMatchAction } = await import("./matching");
const { cache } = await import("@/lib/cache");
const { revalidatePath } = await import("next/cache");

/** Linha de carteira do fornecedor; `linked` = a agência dela ainda o representa. */
function carteiraRows(linked: boolean) {
	return [
		{
			supplierCompanyId: "supplier-co",
			representativeCompanyId: "agency-1",
			supplier: {
				representedByAgencies: linked
					? [
							{
								representativeCompanyId: "agency-1",
								supplierCompanyId: "supplier-co",
							},
						]
					: [],
			},
		},
	] as never;
}

function assertNoWrites() {
	expect(prismaMock.comparisonMatch.create).not.toHaveBeenCalled();
	expect(prismaMock.comparisonMatch.update).not.toHaveBeenCalled();
	expect(prismaMock.supplierMatch.create).not.toHaveBeenCalled();
	expect(prismaMock.supplierMatch.update).not.toHaveBeenCalled();
	expect(prismaMock.comparison.update).not.toHaveBeenCalled();
	expect(prismaMock.notification.create).not.toHaveBeenCalled();
}

/** Runs the interactive transaction callback against the same mock client. */
function runTransactions() {
	prismaMock.$transaction.mockImplementation((async (
		run: (tx: typeof prismaMock) => Promise<unknown>,
	) => run(prismaMock)) as never);
}

describe("createManualMatchAction", () => {
	beforeEach(() => {
		resetPrismaMock();
		runTransactions();
	});

	it("comparison belongs to a different company → error, zero writes (negative case)", async () => {
		prismaMock.comparison.findFirst.mockResolvedValue(null);

		const result = await createManualMatchAction("cmp-1", "prod-1", "cp-1");

		expect(result).toEqual({
			error: "Comparação não encontrada ou não autorizada",
		});
		assertNoWrites();
	});

	it("supplier product not found → error, zero writes", async () => {
		prismaMock.comparison.findFirst.mockResolvedValue({
			id: "cmp-1",
			clientId: "c1",
			// biome-ignore lint/suspicious/noExplicitAny: partial Prisma payload
		} as any);
		prismaMock.product.findUnique.mockResolvedValue(null);

		const result = await createManualMatchAction(
			"cmp-1",
			"prod-missing",
			"cp-1",
		);

		expect(result).toEqual({ error: "Produto do fornecedor não encontrado" });
		expect(prismaMock.product.findUnique).toHaveBeenCalledWith(
			expect.objectContaining({ where: { id: "prod-missing" } }),
		);
		assertNoWrites();
	});

	it("resolved product belongs to a CLIENT company → same error as not-found (negative case)", async () => {
		prismaMock.comparison.findFirst.mockResolvedValue({
			id: "cmp-1",
			clientId: "c1",
			// biome-ignore lint/suspicious/noExplicitAny: partial Prisma payload
		} as any);
		prismaMock.product.findUnique.mockResolvedValue({
			id: "prod-1",
			companyId: "client-co",
			name: "Produto",
			price: 10,
			quantity: 5,
			company: { id: "client-co", type: "CLIENT" },
			// biome-ignore lint/suspicious/noExplicitAny: partial Prisma payload
		} as any);

		const result = await createManualMatchAction("cmp-1", "prod-1", "cp-1");

		expect(result).toEqual({ error: "Produto do fornecedor não encontrado" });
		assertNoWrites();
	});

	function mockValidComparisonAndSupplierProduct() {
		prismaMock.comparison.findFirst.mockResolvedValue({
			id: "cmp-1",
			clientId: "c1",
			clientUploadId: "up-1",
			// biome-ignore lint/suspicious/noExplicitAny: partial Prisma payload
		} as any);
		prismaMock.product.findUnique.mockResolvedValue({
			id: "prod-1",
			companyId: "supplier-co",
			name: "Parafuso M8",
			price: 12.5,
			quantity: 100,
			company: { id: "supplier-co", type: "SUPPLIER" },
			// biome-ignore lint/suspicious/noExplicitAny: partial Prisma payload
		} as any);
		prismaMock.uploadedProduct.findFirst.mockResolvedValue({
			id: "cp-1",
			// biome-ignore lint/suspicious/noExplicitAny: partial Prisma payload
		} as any);
		prismaMock.supplierClient.findMany.mockResolvedValue(carteiraRows(true));
		prismaMock.notification.create.mockResolvedValue(
			// biome-ignore lint/suspicious/noExplicitAny: not asserted on
			{} as any,
		);
		prismaMock.supplierMatch.aggregate.mockResolvedValue({
			_min: { price: 12.5 },
		} as never);
		prismaMock.comparisonMatch.findMany.mockResolvedValue([] as never);
		prismaMock.comparisonMatch.create.mockResolvedValue({
			id: "match-new",
		} as never);
	}

	it("existing comparisonMatch + existing supplierMatch → updates both", async () => {
		mockValidComparisonAndSupplierProduct();
		prismaMock.comparisonMatch.findFirst.mockResolvedValue({
			id: "match-1",
			// biome-ignore lint/suspicious/noExplicitAny: partial Prisma payload
		} as any);
		prismaMock.supplierMatch.findFirst.mockResolvedValue({
			id: "smatch-1",
			// biome-ignore lint/suspicious/noExplicitAny: partial Prisma payload
		} as any);

		const result = await createManualMatchAction("cmp-1", "prod-1", "cp-1");

		expect(result).toEqual({
			success: true,
			message: "Match manual criado com sucesso",
		});
		expect(prismaMock.comparisonMatch.update).toHaveBeenCalledWith(
			expect.objectContaining({
				where: { id: "match-1" },
				data: expect.objectContaining({ matchType: "MANUAL", confidence: 1.0 }),
			}),
		);
		expect(prismaMock.supplierMatch.update).toHaveBeenCalledWith(
			expect.objectContaining({ where: { id: "smatch-1" } }),
		);
		expect(prismaMock.supplierMatch.create).not.toHaveBeenCalled();
		expect(prismaMock.comparisonMatch.create).not.toHaveBeenCalled();
	});

	it("existing comparisonMatch, no supplierMatch → creates supplierMatch", async () => {
		mockValidComparisonAndSupplierProduct();
		prismaMock.comparisonMatch.findFirst.mockResolvedValue({
			id: "match-1",
			// biome-ignore lint/suspicious/noExplicitAny: partial Prisma payload
		} as any);
		prismaMock.supplierMatch.findFirst.mockResolvedValue(null);

		const result = await createManualMatchAction("cmp-1", "prod-1", "cp-1");

		expect(result).toEqual({
			success: true,
			message: "Match manual criado com sucesso",
		});
		expect(prismaMock.supplierMatch.create).toHaveBeenCalledWith(
			expect.objectContaining({
				data: expect.objectContaining({
					comparisonMatchId: "match-1",
					supplierProductId: "prod-1",
				}),
			}),
		);
		expect(prismaMock.supplierMatch.update).not.toHaveBeenCalled();
	});

	it("no existing match → creates comparisonMatch sourcing supplierProductId from the products catalog", async () => {
		mockValidComparisonAndSupplierProduct();
		prismaMock.comparisonMatch.findFirst.mockResolvedValue(null);

		const result = await createManualMatchAction("cmp-1", "prod-1", "cp-1");

		expect(result).toEqual({
			success: true,
			message: "Match manual criado com sucesso",
		});
		expect(prismaMock.comparisonMatch.create).toHaveBeenCalledWith(
			expect.objectContaining({
				data: expect.objectContaining({
					comparisonId: "cmp-1",
					clientProductId: "cp-1",
					matchType: "MANUAL",
					confidence: 1.0,
					supplierMatches: {
						create: [
							expect.objectContaining({
								supplierProductId: "prod-1",
								supplierCompanyId: "supplier-co",
							}),
						],
					},
				}),
			}),
		);
	});

	it("on success creates a MATCH_CREATED notification", async () => {
		mockValidComparisonAndSupplierProduct();
		prismaMock.comparisonMatch.findFirst.mockResolvedValue(null);

		await createManualMatchAction("cmp-1", "prod-1", "cp-1");

		expect(prismaMock.notification.create).toHaveBeenCalledWith(
			expect.objectContaining({
				data: expect.objectContaining({
					userId: "user-1",
					type: "MATCH_CREATED",
				}),
			}),
		);
	});

	it("item de outro envio não é pareado", async () => {
		mockValidComparisonAndSupplierProduct();
		prismaMock.uploadedProduct.findFirst.mockResolvedValue(null);

		const result = await createManualMatchAction("cmp-1", "prod-1", "cp-outro");

		expect(result).toEqual({ error: "Item da comparação não encontrado" });
		assertNoWrites();
	});

	it("produto de fornecedor fora da carteira não é pareado", async () => {
		mockValidComparisonAndSupplierProduct();
		prismaMock.supplierClient.findMany.mockResolvedValue([] as never);

		const result = await createManualMatchAction("cmp-1", "prod-1", "cp-1");

		expect(result).toEqual({ error: "Produto fora da sua carteira" });
		assertNoWrites();
	});

	it("agência da carteira que não representa mais o fornecedor: mesmo erro, nada gravado", async () => {
		mockValidComparisonAndSupplierProduct();
		prismaMock.supplierClient.findFirst.mockResolvedValue({
			id: "link-1",
		} as never);
		prismaMock.supplierClient.findMany.mockResolvedValue(carteiraRows(false));

		const result = await createManualMatchAction("cmp-1", "prod-1", "cp-1");

		expect(result).toEqual({ error: "Produto fora da sua carteira" });
		assertNoWrites();
	});

	it("representante não cria pareamento manual", async () => {
		const { requireAuth } = await import("@/lib/auth-server");
		vi.mocked(requireAuth).mockResolvedValueOnce(
			fakeUser("REPRESENTATIVE", "agency-1") as never,
		);

		const result = await createManualMatchAction("cmp-1", "prod-1", "cp-1");

		expect(result).toEqual({ error: "Acesso negado" });
		assertNoWrites();
	});
});

type StoredOffer = {
	id: string;
	comparisonMatchId: string;
	supplierCompanyId: string;
	price: number;
	isActive: boolean;
};

type StoredMatch = {
	id: string;
	clientProductId: string;
	bestPrice: number | null;
};

/**
 * In-memory rows behind the mock, so the totals are asserted on what the
 * action stored rather than on canned query results.
 */
function fakeStore(options: {
	price: number | null;
	quantities: Record<string, number | null>;
	matches?: StoredMatch[];
	offers?: StoredOffer[];
}) {
	const matches = [...(options.matches ?? [])];
	const offers = [...(options.offers ?? [])];
	const stored: Record<string, unknown> = {};

	prismaMock.comparison.findFirst.mockResolvedValue({
		id: "cmp-1",
		clientUploadId: "up-1",
		totalProducts: 3,
	} as never);
	prismaMock.product.findUnique.mockResolvedValue({
		id: "prod-1",
		companyId: "supplier-co",
		name: "Parafuso M8",
		price: options.price,
		quantity: 100,
		company: { id: "supplier-co", type: "SUPPLIER" },
	} as never);
	prismaMock.uploadedProduct.findFirst.mockResolvedValue({
		id: "cp-1",
	} as never);
	prismaMock.supplierClient.findMany.mockResolvedValue(carteiraRows(true));

	prismaMock.comparisonMatch.findFirst.mockImplementation(
		(async (args: { where: { clientProductId: string } }) =>
			matches.find((m) => m.clientProductId === args.where.clientProductId) ??
			null) as never,
	);
	prismaMock.comparisonMatch.create.mockImplementation((async (args: {
		data: {
			clientProductId: string;
			bestPrice?: number | null;
			supplierMatches: { create: Omit<StoredOffer, "id">[] };
		};
	}) => {
		const match = {
			id: "match-new",
			clientProductId: args.data.clientProductId,
			bestPrice: args.data.bestPrice ?? null,
		};
		matches.push(match);
		for (const offer of args.data.supplierMatches.create) {
			offers.push({
				...offer,
				id: "offer-new",
				comparisonMatchId: match.id,
			});
		}
		return match;
	}) as never);
	prismaMock.comparisonMatch.update.mockImplementation((async (args: {
		where: { id: string };
		data: Partial<StoredMatch>;
	}) => {
		const match = matches.find((m) => m.id === args.where.id);
		return Object.assign(match ?? {}, args.data);
	}) as never);
	prismaMock.comparisonMatch.findMany.mockImplementation((async () =>
		matches.map((m) => ({
			bestPrice: m.bestPrice,
			clientProduct: {
				quantity: options.quantities[m.clientProductId] ?? null,
			},
		}))) as never);

	prismaMock.supplierMatch.findFirst.mockImplementation(
		(async (args: {
			where: { comparisonMatchId: string; supplierCompanyId: string };
		}) =>
			offers.find(
				(o) =>
					o.comparisonMatchId === args.where.comparisonMatchId &&
					o.supplierCompanyId === args.where.supplierCompanyId,
			) ?? null) as never,
	);
	prismaMock.supplierMatch.create.mockImplementation((async (args: {
		data: Omit<StoredOffer, "id">;
	}) => {
		offers.push({ ...args.data, id: "offer-new" });
	}) as never);
	prismaMock.supplierMatch.update.mockImplementation((async (args: {
		where: { id: string };
		data: Partial<StoredOffer>;
	}) => {
		const offer = offers.find((o) => o.id === args.where.id);
		Object.assign(offer ?? {}, args.data);
	}) as never);
	prismaMock.supplierMatch.aggregate.mockImplementation((async (args: {
		where: { comparisonMatchId: string };
	}) => {
		const prices = offers
			.filter(
				(o) =>
					o.comparisonMatchId === args.where.comparisonMatchId &&
					o.isActive &&
					o.price > 0,
			)
			.map((o) => o.price);
		return { _min: { price: prices.length ? Math.min(...prices) : null } };
	}) as never);

	prismaMock.comparison.update.mockImplementation((async (args: {
		data: Record<string, unknown>;
	}) => {
		Object.assign(stored, args.data);
	}) as never);

	return { matches, offers, stored };
}

const otherMatch = { id: "match-other", clientProductId: "cp-2", bestPrice: 2 };

describe("createManualMatchAction — totais da comparação", () => {
	beforeEach(() => {
		resetPrismaMock();
		runTransactions();
	});

	it("novo match soma preço × quantidade ao total e atualiza os contadores", async () => {
		const { matches, stored } = fakeStore({
			price: 12.5,
			quantities: { "cp-1": 4, "cp-2": 10 },
			matches: [{ ...otherMatch }],
		});

		await createManualMatchAction("cmp-1", "prod-1", "cp-1");

		expect(matches.find((m) => m.id === "match-new")?.bestPrice).toBe(12.5);
		expect(stored).toEqual({
			bestPriceTotal: 70,
			matchedProducts: 2,
			unmatchedProducts: 1,
		});
	});

	it("trocar o fornecedor de um match existente muda bestPrice e total", async () => {
		const { matches, stored } = fakeStore({
			price: 6,
			quantities: { "cp-1": 4, "cp-2": 10 },
			matches: [
				{ ...otherMatch },
				{ id: "match-1", clientProductId: "cp-1", bestPrice: 9 },
			],
			offers: [
				{
					id: "offer-old",
					comparisonMatchId: "match-1",
					supplierCompanyId: "other-supplier",
					price: 9,
					isActive: true,
				},
			],
		});

		await createManualMatchAction("cmp-1", "prod-1", "cp-1");

		expect(matches.find((m) => m.id === "match-1")?.bestPrice).toBe(6);
		expect(stored).toEqual({
			bestPriceTotal: 44,
			matchedProducts: 2,
			unmatchedProducts: 1,
		});
	});

	it("o mesmo fornecedor com produto mais caro sobe o bestPrice", async () => {
		const { matches, stored } = fakeStore({
			price: 11,
			quantities: { "cp-1": 2 },
			matches: [{ id: "match-1", clientProductId: "cp-1", bestPrice: 9 }],
			offers: [
				{
					id: "offer-old",
					comparisonMatchId: "match-1",
					supplierCompanyId: "supplier-co",
					price: 9,
					isActive: true,
				},
			],
		});

		await createManualMatchAction("cmp-1", "prod-1", "cp-1");

		expect(matches[0]?.bestPrice).toBe(11);
		expect(stored.bestPriceTotal).toBe(22);
	});

	it.each([null, 0])("quantidade %s conta 1", async (quantity) => {
		const { stored } = fakeStore({
			price: 12.5,
			quantities: { "cp-1": quantity },
		});

		await createManualMatchAction("cmp-1", "prod-1", "cp-1");

		expect(stored.bestPriceTotal).toBe(12.5);
	});

	it("produto sem preço não vira melhor preço", async () => {
		const { matches, stored } = fakeStore({
			price: null,
			quantities: { "cp-1": 4 },
		});

		await createManualMatchAction("cmp-1", "prod-1", "cp-1");

		expect(matches[0]?.bestPrice).toBeNull();
		expect(stored.bestPriceTotal).toBe(0);
	});

	it("todas as escritas ficam dentro de uma única transação", async () => {
		fakeStore({ price: 12.5, quantities: { "cp-1": 4 } });
		prismaMock.$transaction.mockResolvedValue(undefined as never);

		await createManualMatchAction("cmp-1", "prod-1", "cp-1");

		expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
		expect(prismaMock.comparisonMatch.create).not.toHaveBeenCalled();
		expect(prismaMock.comparison.update).not.toHaveBeenCalled();
	});

	it("falha no recálculo → erro genérico, sem notificação", async () => {
		fakeStore({ price: 12.5, quantities: { "cp-1": 4 } });
		prismaMock.comparison.update.mockRejectedValue(new Error("db down"));

		const result = await createManualMatchAction("cmp-1", "prod-1", "cp-1");

		expect(result).toEqual({ error: "Erro ao criar match manual" });
		expect(prismaMock.notification.create).not.toHaveBeenCalled();
	});
});

describe("createManualMatchAction — caches em memória", () => {
	const KEYS = ["parecer:cmp-1", "comparison:cmp-1"];
	const OTHER_KEYS = ["parecer:cmp-2", "comparison:cmp-2"];
	const present = (keys: string[]) =>
		keys.filter((key) => cache.comparisons.get(key) !== undefined);

	beforeEach(() => {
		resetPrismaMock();
		runTransactions();
		vi.mocked(revalidatePath).mockClear();
		cache.comparisons.clear();
		for (const key of [...KEYS, ...OTHER_KEYS]) {
			cache.comparisons.set(key, { total: 1 });
		}
		fakeStore({ price: 12.5, quantities: { "cp-1": 4 } });
		prismaMock.notification.create.mockResolvedValue({} as never);
	});

	it("sucesso descarta parecer e comparação só daquela comparação", async () => {
		await createManualMatchAction("cmp-1", "prod-1", "cp-1");

		expect(present(KEYS)).toEqual([]);
		expect(present(OTHER_KEYS)).toEqual(OTHER_KEYS);
		expect(revalidatePath).toHaveBeenCalledWith("/client/compare");
	});

	it("só descarta depois do commit", async () => {
		let duringTransaction: string[] = [];
		prismaMock.$transaction.mockImplementation((async (
			run: (tx: typeof prismaMock) => Promise<unknown>,
		) => {
			await run(prismaMock);
			duringTransaction = present(KEYS);
		}) as never);

		await createManualMatchAction("cmp-1", "prod-1", "cp-1");

		expect(duringTransaction).toEqual(KEYS);
		expect(present(KEYS)).toEqual([]);
	});

	it("descarta mesmo se a notificação falhar depois do commit", async () => {
		prismaMock.notification.create.mockRejectedValue(new Error("down"));

		await createManualMatchAction("cmp-1", "prod-1", "cp-1");

		expect(present(KEYS)).toEqual([]);
	});

	it("ação recusada mantém os caches", async () => {
		prismaMock.supplierClient.findMany.mockResolvedValue([] as never);

		await createManualMatchAction("cmp-1", "prod-1", "cp-1");

		expect(present(KEYS)).toEqual(KEYS);
		expect(revalidatePath).not.toHaveBeenCalled();
	});

	it("transação que falha mantém os caches", async () => {
		prismaMock.comparison.update.mockRejectedValue(new Error("db down"));

		await createManualMatchAction("cmp-1", "prod-1", "cp-1");

		expect(present(KEYS)).toEqual(KEYS);
	});
});
