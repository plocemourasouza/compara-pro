/**
 * Integration tests against the REAL local Postgres: rollback, row locks and
 * the deadlock retry cannot be proven on in-memory fakes. Fail-closed: skipped
 * unless RUN_DB_INTEGRATION=1 AND DATABASE_URL points at the local container.
 * Run with `bun run test:db`.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma";

// Never send real e-mail, whatever the loaded env says.
vi.mock("@/lib/email/mailer", () => ({
	sendNotificationEmail: vi.fn(async () => undefined),
}));

const LOCAL_HOSTS: readonly string[] = ["localhost:5435", "127.0.0.1:5435"];

function isLocalDatabase(url: string | undefined): boolean {
	if (!url || !URL.canParse(url)) return false;
	const { host, searchParams } = new URL(url);
	// `pg` lets query parameters override the host written in the URL.
	const overridden = ["host", "hostaddr", "port"].some((key) =>
		searchParams.has(key),
	);
	return !overridden && LOCAL_HOSTS.includes(host);
}

const enabled =
	process.env.RUN_DB_INTEGRATION === "1" &&
	isLocalDatabase(process.env.DATABASE_URL);

describe.skipIf(!enabled)("respondMany on Postgres", () => {
	const marker = `dbit-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
	const agencyId = `${marker}-agency`;
	const supplierId = `${marker}-supplier`;
	const clientId = `${marker}-client`;
	const userId = `${marker}-user`;
	const productId = `${marker}-product`;
	const companyIds = [agencyId, supplierId, clientId];
	const scope = { representativeId: agencyId, supplierIds: [supplierId] };
	const confirm = {
		action: "CONFIRM",
		deliveryForecast: "2999-01-01",
	} as const;

	let prisma: PrismaClient;
	let lifecycle: typeof import("./pre-order-lifecycle");
	let sequence = 0;
	// pg warns (once per process) when one client gets two queries at a time,
	// e.g. two relations loaded inside an interactive transaction.
	const warnings = vi.spyOn(process, "emitWarning");

	/** Creates ACTIVE Pedidos with two PENDING items; ids come back sorted. */
	async function createOrders(count: number): Promise<string[]> {
		const ids: string[] = [];
		for (let i = 0; i < count; i++) {
			const id = `${marker}-po-${String(++sequence).padStart(3, "0")}`;
			const item = { productId, price: 1, totalPrice: 1 };
			await prisma.preOrder.create({
				data: {
					id,
					clientId,
					supplierId,
					representativeId: agencyId,
					status: "ACTIVE",
					items: { create: [item, item] },
				},
			});
			ids.push(id);
		}
		return ids;
	}

	async function state(ids: string[]) {
		const orders = await prisma.preOrder.findMany({
			where: { id: { in: ids } },
			orderBy: { id: "asc" },
			select: { status: true, items: { select: { status: true } } },
		});
		return orders.map((o) => ({
			status: o.status,
			items: o.items.map((i) => i.status),
		}));
	}

	/** Pedido id of each notification written for this run's buyer. */
	async function notified(ids: string[]): Promise<string[]> {
		const rows = await prisma.notification.findMany({
			where: { userId },
			select: { metadata: true },
		});
		return rows
			.map((r) => JSON.parse(String(r.metadata)).preOrderId as string)
			.filter((id) => ids.includes(id))
			.sort();
	}

	const answered = { status: "FINALIZED", items: ["ACCEPTED", "ACCEPTED"] };
	const untouched = { status: "ACTIVE", items: ["PENDING", "PENDING"] };

	beforeAll(async () => {
		({ prisma } = await import("@/lib/db"));
		lifecycle = await import("./pre-order-lifecycle");
		await prisma.company.createMany({
			data: [
				{ id: agencyId, name: agencyId, type: "REPRESENTATIVE" },
				{ id: supplierId, name: supplierId, type: "SUPPLIER" },
				{ id: clientId, name: clientId, type: "CLIENT" },
			],
		});
		await prisma.user.create({
			data: {
				id: userId,
				name: marker,
				email: `${marker}@example.invalid`,
				companyId: clientId,
			},
		});
		await prisma.product.create({
			data: { id: productId, name: marker, companyId: supplierId },
		});
	});

	afterAll(async () => {
		if (!prisma) return;
		const own = { supplierId };
		await prisma.supplierMatch.deleteMany({
			where: { supplierCompanyId: supplierId },
		});
		await prisma.comparisonMatch.deleteMany({
			where: { comparison: { clientId } },
		});
		await prisma.comparison.deleteMany({ where: { clientId } });
		await prisma.uploadedProduct.deleteMany({
			where: { upload: { companyId: clientId } },
		});
		await prisma.uploadHistory.deleteMany({ where: { companyId: clientId } });
		await prisma.supplierClient.deleteMany({
			where: { supplierCompanyId: supplierId },
		});
		await prisma.representativeSupplier.deleteMany({
			where: { representativeCompanyId: agencyId },
		});
		await prisma.notification.deleteMany({ where: { userId } });
		await prisma.preOrderItem.deleteMany({ where: { preOrder: own } });
		await prisma.preOrder.deleteMany({ where: own });
		await prisma.product.deleteMany({ where: { id: productId } });
		await prisma.user.deleteMany({ where: { id: userId } });
		await prisma.company.deleteMany({ where: { id: { in: companyIds } } });
		await prisma.$disconnect();
	});

	it("rolls the whole batch back when one Pedido is no longer ACTIVE", async () => {
		const ids = await createOrders(3);
		const [first, cancelled, last] = ids as [string, string, string];
		await prisma.preOrder.update({
			where: { id: cancelled },
			data: { status: "CANCELLED" },
		});

		const error = await lifecycle
			.respondMany(ids, scope, confirm)
			.catch((e: unknown) => e);

		expect(error).toMatchObject({ name: "TransitionError" });
		expect(lifecycle.failedPreOrderId(error)).toBe(cancelled);
		expect(await state([first, last])).toEqual([untouched, untouched]);
		expect(await state([cancelled])).toEqual([
			{ status: "CANCELLED", items: ["PENDING", "PENDING"] },
		]);
		expect(await notified(ids)).toEqual([]);
	});

	it("answers each Pedido once when overlapping batches race", async () => {
		const ids = await createOrders(20);
		// Opposite orders, overlapping in the middle.
		const batches = [ids.slice(0, 15), ids.slice(5).reverse()];

		const results = await Promise.allSettled(
			batches.map((batch) => lifecycle.respondMany(batch, scope, confirm)),
		);

		const winners = batches.filter(
			(_, i) => results[i]?.status === "fulfilled",
		);
		const losers = results.filter((r) => r.status === "rejected");
		expect(winners).toHaveLength(1);
		expect(losers.map((r) => r.reason?.name)).toEqual(["TransitionError"]);
		const won = [...(winners[0] ?? [])].sort();
		expect(await state(won)).toEqual(won.map(() => answered));
		const left = ids.filter((id) => !won.includes(id));
		expect(await state(left)).toEqual(left.map(() => untouched));
		expect(await notified(ids)).toEqual(won);
	});

	it("writes the statuses and exactly one notification per Pedido", async () => {
		const ids = await createOrders(3);

		await lifecycle.respondMany(ids, scope, confirm);

		expect(await state(ids)).toEqual(ids.map(() => answered));
		expect(await notified(ids)).toEqual(ids);
		expect(warnings).not.toHaveBeenCalled();
	});

	it("creates a Pedido without concurrent queries on the transaction client", async () => {
		const { PreOrderService } = await import("./pre-order-service");
		await prisma.representativeSupplier.create({
			data: {
				representativeCompanyId: agencyId,
				supplierCompanyId: supplierId,
			},
		});
		await prisma.supplierClient.create({
			data: {
				supplierCompanyId: supplierId,
				clientCompanyId: clientId,
				representativeCompanyId: agencyId,
			},
		});
		const upload = await prisma.uploadHistory.create({
			data: {
				companyId: clientId,
				uploadedById: userId,
				fileName: marker,
				fileSize: 1,
				uploadType: "CLIENT_REQUIREMENTS",
				status: "COMPLETED",
				totalRows: 1,
				processedRows: 1,
				errorRows: 0,
				products: { create: { name: marker, originalRow: 1 } },
			},
			include: { products: true },
		});
		const comparison = await prisma.comparison.create({
			data: {
				clientUploadId: upload.id,
				clientId,
				totalProducts: 1,
				matchedProducts: 1,
				unmatchedProducts: 0,
			},
		});
		const match = await prisma.comparisonMatch.create({
			data: {
				comparisonId: comparison.id,
				clientProductId: String(upload.products[0]?.id),
				productName: marker,
				matchType: "NAME",
				confidence: 1,
				supplierMatches: {
					create: {
						supplierProductId: productId,
						supplierCompanyId: supplierId,
						price: 2,
					},
				},
			},
		});

		const [summary] = await PreOrderService.createPreOrdersBatch(
			{
				comparisonId: comparison.id,
				groups: [{ supplierId, selectedMatches: [match.id] }],
			},
			clientId,
		);

		expect(summary).toMatchObject({ itemCount: 1, totalAmount: 2 });
		expect(warnings).not.toHaveBeenCalled();
	});

	it("survives a real deadlock by retrying once", async () => {
		const ids = await createOrders(2);
		const [low, high] = ids as [string, string];
		const transaction = vi.spyOn(prisma, "$transaction");
		let batch: Promise<void> | undefined;

		// A writer that locks in the opposite order: it holds `high`, waits until
		// the batch holds `low` and blocks on `high`, then asks for `low`.
		// Postgres aborts the session that has waited longest: the batch.
		await prisma.$transaction(
			async (tx) => {
				const touch = (id: string) =>
					tx.preOrder.update({ where: { id }, data: { notes: marker } });
				await touch(high);
				batch = lifecycle.respondMany(ids, scope, confirm);
				batch.catch(() => {});
				await vi.waitFor(
					async () => {
						const waiting = await prisma.$queryRaw<unknown[]>`
							SELECT 1 FROM pg_stat_activity
							WHERE wait_event_type = 'Lock' AND query LIKE '%FOR UPDATE%'
								AND query LIKE '%pre_orders%' AND pid <> pg_backend_pid()`;
						expect(waiting.length).toBeGreaterThan(0);
					},
					{ timeout: 5_000, interval: 20 },
				);
				await touch(low);
			},
			{ timeout: 15_000 },
		);
		await batch;

		// The competing writer, then the batch twice.
		expect(transaction).toHaveBeenCalledTimes(3);
		transaction.mockRestore();
		expect(await state(ids)).toEqual([answered, answered]);
		expect(await notified(ids)).toEqual(ids);
	}, 20_000);
});
