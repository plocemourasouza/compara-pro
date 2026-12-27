import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@/generated/prisma";
import { prismaMock, resetPrismaMock } from "@/test/prisma-mock";
import { TransitionError } from "./pre-order-rules";

vi.mock("@/lib/db", () => ({ prisma: prismaMock }));

const notifyCompany = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("./pre-order-service", () => ({
	PreOrderService: { notifyCompany },
}));

const sendNotificationEmail = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@/lib/email/mailer", () => ({ sendNotificationEmail }));

const {
	respond,
	respondMany,
	failedPreOrderId,
	cancel,
	assertRespondable,
	ForbiddenError,
	InvalidResponseError,
} = await import("./pre-order-lifecycle");

// Agência dona do Pedido (PO.representativeId) que representa o fornecedor.
const OWNER = { representativeId: "rep-1", supplierIds: ["sup-1"] };

const PO = {
	id: "po-1",
	clientId: "client-1",
	supplierId: "sup-1",
	representativeId: "rep-1",
	status: "ACTIVE",
	client: { name: "Mercado Azul" },
	supplier: { name: "Fornecedor X" },
	items: [{ id: "i1" }, { id: "i2" }, { id: "i3" }],
};

function arrange(over: Record<string, unknown> = {}) {
	prismaMock.preOrder.findUnique.mockResolvedValue({ ...PO, ...over } as never);
	prismaMock.preOrder.updateMany.mockResolvedValue({ count: 1 } as never);
	prismaMock.preOrderItem.updateMany.mockResolvedValue({ count: 1 } as never);
	prismaMock.preOrderItem.update.mockResolvedValue({} as never);
	prismaMock.$transaction.mockImplementation((async (
		cb: (tx: typeof prismaMock) => Promise<unknown>,
	) => cb(prismaMock)) as never);
}

function updateData() {
	const call = prismaMock.preOrder.updateMany.mock.calls[0]?.[0];
	return (call?.data ?? {}) as Record<string, unknown>;
}

/** The tagged-template call that writes the not-fulfilled reasons. */
function reasonsCall() {
	const call = prismaMock.$executeRaw.mock.calls[0] as unknown as
		| [readonly string[], ...unknown[]]
		| undefined;
	if (!call) throw new Error("no reasons statement was issued");
	return call;
}

function reasonsSql(): string {
	return reasonsCall()[0].join("?").replace(/\s+/g, " ");
}

function reasonsWrite() {
	const [, ids, reasons, preOrderId] = reasonsCall();
	return { ids, reasons, preOrderId };
}

beforeEach(() => {
	resetPrismaMock();
	notifyCompany.mockClear();
	sendNotificationEmail.mockClear();
});

describe("respond", () => {
	it("CONFIRM: FINALIZED, all items ACCEPTED, notifies the buyer with the date", async () => {
		arrange();
		const res = await respond("po-1", OWNER, {
			action: "CONFIRM",
			deliveryForecast: "2026-12-20",
			note: "ok",
		});
		expect(res).toEqual({ status: "FINALIZED" });
		const call = prismaMock.preOrder.updateMany.mock.calls[0]?.[0];
		expect(call?.where).toEqual({ id: "po-1", status: "ACTIVE" });
		const data = updateData();
		expect(data.status).toBe("FINALIZED");
		expect(data.responseNote).toBe("ok");
		expect(data.deliveryForecast).toEqual(new Date("2026-12-20T00:00:00Z"));
		expect(data.respondedAt).toBeInstanceOf(Date);
		expect(prismaMock.preOrderItem.updateMany).toHaveBeenCalledWith({
			where: { preOrderId: "po-1", deletedAt: null },
			data: { status: "ACCEPTED" },
		});
		expect(notifyCompany).toHaveBeenCalledWith(
			"client-1",
			"PRE_ORDER_APPROVED",
			"Pedido confirmado",
			"Fornecedor X — previsão de entrega 20/12/2026",
			{ preOrderId: "po-1" },
		);
	});

	it("PARTIAL: accepted vs NOT_FULFILLED with reason, notifies count", async () => {
		arrange();
		const res = await respond("po-1", OWNER, {
			action: "PARTIAL",
			deliveryForecast: "2026-12-20",
			acceptedItemIds: ["i1"],
			notFulfilled: [{ itemId: "i2", reason: "sem estoque" }],
		});
		expect(res).toEqual({ status: "PARTIAL" });
		expect(updateData().status).toBe("PARTIAL");
		expect(prismaMock.preOrderItem.updateMany).toHaveBeenCalledWith({
			where: { preOrderId: "po-1", id: { in: ["i1"] }, deletedAt: null },
			data: { status: "ACCEPTED" },
		});
		// Every other item is NOT_FULFILLED in one statement, without a reason...
		expect(prismaMock.preOrderItem.updateMany).toHaveBeenCalledWith({
			where: { preOrderId: "po-1", id: { notIn: ["i1"] }, deletedAt: null },
			data: { status: "NOT_FULFILLED", notFulfilledReason: null },
		});
		expect(prismaMock.preOrderItem.updateMany).toHaveBeenCalledTimes(2);
		expect(prismaMock.preOrderItem.update).not.toHaveBeenCalled();
		// ...and the reasons are written by ONE more statement: i2 gets its reason,
		// i3 (no reason sent) keeps null.
		expect(prismaMock.$executeRaw).toHaveBeenCalledTimes(1);
		expect(reasonsWrite()).toEqual({
			ids: ["i2"],
			reasons: ["sem estoque"],
			preOrderId: "po-1",
		});
		expect(notifyCompany).toHaveBeenCalledWith(
			"client-1",
			"PRE_ORDER_PARTIAL",
			"Pedido confirmado parcialmente",
			"Fornecedor X — previsão de entrega 20/12/2026 · 2 itens não atendidos",
			{ preOrderId: "po-1" },
		);
	});

	it("PARTIAL: the number of statements does not grow with the number of items nor of distinct reasons", async () => {
		const items = Array.from({ length: 300 }, (_, i) => ({ id: `it-${i}` }));
		arrange({ items });
		// 200 not-fulfilled items: 50 without a reason and 150 with a reason of
		// their own (free text per item), padded with spaces.
		const notFulfilled = items.slice(100).map((item, i) => ({
			itemId: item.id,
			reason: i < 50 ? undefined : ` falta ${item.id} `,
		}));
		const acceptedItemIds = items.slice(0, 100).map((item) => item.id);
		await respond("po-1", OWNER, {
			action: "PARTIAL",
			deliveryForecast: "2026-12-20",
			acceptedItemIds,
			notFulfilled,
		});

		// Status guard + accepted + not-fulfilled + reasons, inside the same
		// transaction: 4 statements whatever the item and reason counts.
		expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
		expect(prismaMock.preOrder.updateMany).toHaveBeenCalledTimes(1);
		expect(prismaMock.preOrderItem.updateMany).toHaveBeenCalledTimes(2);
		expect(prismaMock.$executeRaw).toHaveBeenCalledTimes(1);
		expect(prismaMock.preOrderItem.update).not.toHaveBeenCalled();

		expect(prismaMock.preOrderItem.updateMany).toHaveBeenCalledWith({
			where: {
				preOrderId: "po-1",
				id: { notIn: acceptedItemIds },
				deletedAt: null,
			},
			data: { status: "NOT_FULFILLED", notFulfilledReason: null },
		});
		const write = reasonsWrite();
		expect(write.preOrderId).toBe("po-1");
		expect(write.ids).toEqual(items.slice(150).map((item) => item.id));
		expect(write.reasons).toEqual(
			items.slice(150).map((item) => `falta ${item.id}`),
		);
	});

	it("PARTIAL: the reasons statement only touches NOT_FULFILLED items of this Pedido", async () => {
		arrange();
		await respond("po-1", OWNER, {
			action: "PARTIAL",
			deliveryForecast: "2026-12-20",
			acceptedItemIds: ["i1"],
			notFulfilled: [{ itemId: "i2", reason: "sem estoque" }],
		});
		const sql = reasonsSql();
		expect(sql).toContain('UPDATE "public"."pre_order_items"');
		expect(sql).toContain('"notFulfilledReason"');
		expect(sql).toContain("unnest(");
		expect(sql).toContain('"preOrderId" =');
		expect(sql).toContain('"deletedAt" IS NULL');
		expect(sql).toContain("'NOT_FULFILLED'");
	});

	it("PARTIAL: a reason sent for an accepted or foreign item is never written", async () => {
		arrange();
		await respond("po-1", OWNER, {
			action: "PARTIAL",
			deliveryForecast: "2026-12-20",
			acceptedItemIds: ["i1"],
			notFulfilled: [
				{ itemId: "i1", reason: "aceito, não pode ter motivo" },
				{ itemId: "de-outro-pedido", reason: "x" },
			],
		});
		// accepted + not-fulfilled only: no statement carries a reason.
		expect(prismaMock.preOrderItem.updateMany).toHaveBeenCalledTimes(2);
		expect(prismaMock.preOrderItem.updateMany).toHaveBeenCalledWith({
			where: { preOrderId: "po-1", id: { notIn: ["i1"] }, deletedAt: null },
			data: { status: "NOT_FULFILLED", notFulfilledReason: null },
		});
		expect(prismaMock.$executeRaw).not.toHaveBeenCalled();
	});

	it("PARTIAL: rejects invalid acceptance (all items / none / foreign)", async () => {
		arrange();
		for (const acceptedItemIds of [["i1", "i2", "i3"], ["zzz"]]) {
			await expect(
				respond("po-1", OWNER, {
					action: "PARTIAL",
					deliveryForecast: "2026-12-20",
					acceptedItemIds,
				}),
			).rejects.toBeInstanceOf(InvalidResponseError);
		}
		expect(prismaMock.preOrder.updateMany).not.toHaveBeenCalled();
	});

	it("REJECT: REJECTED with reason, items untouched, notifies the reason", async () => {
		arrange();
		const res = await respond("po-1", OWNER, {
			action: "REJECT",
			reason: "fora de linha",
		});
		expect(res).toEqual({ status: "REJECTED" });
		const data = updateData();
		expect(data.status).toBe("REJECTED");
		expect(data.rejectionReason).toBe("fora de linha");
		expect(prismaMock.preOrderItem.updateMany).not.toHaveBeenCalled();
		expect(notifyCompany).toHaveBeenCalledWith(
			"client-1",
			"PRE_ORDER_REJECTED",
			"Pedido recusado",
			"Fornecedor X — fora de linha",
			{ preOrderId: "po-1" },
		);
	});

	it("never writes notes", async () => {
		arrange();
		await respond("po-1", OWNER, {
			action: "CONFIRM",
			deliveryForecast: "2026-12-20",
			note: "x",
		});
		expect(Object.keys(updateData())).not.toContain("notes");
	});

	it("Forbidden when the supplier is not represented (nothing written, nobody notified)", async () => {
		arrange();
		await expect(
			respond(
				"po-1",
				{ representativeId: "rep-1", supplierIds: ["other"] },
				{ action: "REJECT", reason: "x" },
			),
		).rejects.toBeInstanceOf(ForbiddenError);
		expect(prismaMock.$transaction).not.toHaveBeenCalled();
		expect(notifyCompany).not.toHaveBeenCalled();
	});

	it("Forbidden for another agency that represents the same supplier (nothing written, nobody notified)", async () => {
		arrange();
		for (const action of ["CONFIRM", "PARTIAL", "REJECT"] as const) {
			await expect(
				respond(
					"po-1",
					{ representativeId: "rep-2", supplierIds: ["sup-1"] },
					action === "REJECT"
						? { action, reason: "x" }
						: action === "PARTIAL"
							? {
									action,
									deliveryForecast: "2026-12-20",
									acceptedItemIds: ["i1"],
								}
							: { action, deliveryForecast: "2026-12-20" },
				),
			).rejects.toBeInstanceOf(ForbiddenError);
		}
		expect(prismaMock.$transaction).not.toHaveBeenCalled();
		expect(prismaMock.preOrder.updateMany).not.toHaveBeenCalled();
		expect(notifyCompany).not.toHaveBeenCalled();
	});

	it("Forbidden for a user without an agency", async () => {
		arrange();
		await expect(
			respond(
				"po-1",
				{ representativeId: null, supplierIds: ["sup-1"] },
				{ action: "REJECT", reason: "x" },
			),
		).rejects.toBeInstanceOf(ForbiddenError);
		expect(prismaMock.$transaction).not.toHaveBeenCalled();
	});

	it("Forbidden when the Pedido does not exist", async () => {
		prismaMock.preOrder.findUnique.mockResolvedValue(null as never);
		await expect(
			respond("nope", OWNER, { action: "REJECT", reason: "x" }),
		).rejects.toBeInstanceOf(ForbiddenError);
	});

	it("TransitionError when already answered", async () => {
		arrange({ status: "FINALIZED" });
		await expect(
			respond("po-1", OWNER, { action: "REJECT", reason: "x" }),
		).rejects.toBeInstanceOf(TransitionError);
		expect(prismaMock.$transaction).not.toHaveBeenCalled();
	});

	it("lost race (count 0) -> TransitionError, no item writes, no notification", async () => {
		arrange();
		prismaMock.preOrder.updateMany.mockResolvedValue({ count: 0 } as never);
		await expect(
			respond("po-1", OWNER, {
				action: "CONFIRM",
				deliveryForecast: "2026-12-20",
			}),
		).rejects.toBeInstanceOf(TransitionError);
		expect(prismaMock.preOrderItem.updateMany).not.toHaveBeenCalled();
		expect(notifyCompany).not.toHaveBeenCalled();
	});
});

describe("cancel", () => {
	it("CANCELLED with reason and notifies the representative agency", async () => {
		arrange();
		const res = await cancel("po-1", "client-1", "desisti");
		expect(res).toEqual({ status: "CANCELLED" });
		const call = prismaMock.preOrder.updateMany.mock.calls[0]?.[0];
		expect(call?.where).toEqual({ id: "po-1", status: "ACTIVE" });
		const data = updateData();
		expect(data.status).toBe("CANCELLED");
		expect(data.cancelReason).toBe("desisti");
		expect(data.cancelledAt).toBeInstanceOf(Date);
		expect(Object.keys(data)).not.toContain("notes");
		expect(notifyCompany).toHaveBeenCalledWith(
			"rep-1",
			"PRE_ORDER_CANCELLED",
			"Pedido cancelado",
			"Mercado Azul cancelou o pedido de Fornecedor X — desisti",
			{ preOrderId: "po-1" },
		);
	});

	it("reason is optional", async () => {
		arrange();
		await cancel("po-1", "client-1");
		expect(updateData().cancelReason).toBeNull();
		expect(notifyCompany).toHaveBeenCalledWith(
			"rep-1",
			"PRE_ORDER_CANCELLED",
			"Pedido cancelado",
			"Mercado Azul cancelou o pedido de Fornecedor X",
			{ preOrderId: "po-1" },
		);
	});

	it("Forbidden for a different buyer", async () => {
		arrange();
		await expect(cancel("po-1", "client-2")).rejects.toBeInstanceOf(
			ForbiddenError,
		);
		expect(prismaMock.preOrder.updateMany).not.toHaveBeenCalled();
	});

	it("TransitionError when not ACTIVE, and on a lost race", async () => {
		arrange({ status: "PARTIAL" });
		await expect(cancel("po-1", "client-1")).rejects.toBeInstanceOf(
			TransitionError,
		);
		arrange();
		prismaMock.preOrder.updateMany.mockResolvedValue({ count: 0 } as never);
		await expect(cancel("po-1", "client-1")).rejects.toBeInstanceOf(
			TransitionError,
		);
		expect(notifyCompany).not.toHaveBeenCalled();
	});
});

describe("respondMany", () => {
	const orders = (ids: string[]) =>
		ids.map((id) => ({ ...PO, id, clientId: `client-${id}` }));

	function arrangeBatch(rows: ReturnType<typeof orders>, updated = rows) {
		arrange();
		prismaMock.preOrder.findMany.mockResolvedValue(rows as never);
		prismaMock.preOrder.updateManyAndReturn.mockResolvedValue(
			updated.map(({ id }) => ({ id })) as never,
		);
		// One buyer user per client company.
		prismaMock.user.findMany.mockResolvedValue(
			rows.map((r) => ({
				id: `user-${r.id}`,
				email: `${r.id}@buyer.test`,
				companyId: r.clientId,
			})) as never,
		);
		prismaMock.notification.createMany.mockResolvedValue({
			count: rows.length,
		} as never);
	}

	function notificationRows() {
		const call = prismaMock.notification.createMany.mock.calls[0]?.[0];
		return (call?.data ?? []) as Prisma.NotificationCreateManyInput[];
	}

	const knownError = (code: string, sqlState?: string) =>
		new Prisma.PrismaClientKnownRequestError("tx aborted", {
			code,
			clientVersion: "7",
			meta: sqlState
				? { driverAdapterError: { cause: { originalCode: sqlState } } }
				: undefined,
		});

	const abortOnce = (error: Error) =>
		prismaMock.$transaction.mockImplementationOnce((async () => {
			throw error;
		}) as never);

	const CONFIRM = {
		action: "CONFIRM",
		deliveryForecast: "2026-12-20",
	} as const;

	it("CONFIRM: one read and two set-based writes for 100 Pedidos", async () => {
		const ids = Array.from({ length: 100 }, (_, i) => `po-${100 + i}`);
		arrangeBatch(orders(ids));

		await respondMany(ids, OWNER, CONFIRM);

		expect(prismaMock.preOrder.findMany).toHaveBeenCalledTimes(1);
		expect(prismaMock.preOrder.findUnique).not.toHaveBeenCalled();
		expect(prismaMock.preOrder.updateManyAndReturn).toHaveBeenCalledTimes(1);
		expect(prismaMock.preOrder.updateMany).not.toHaveBeenCalled();
		expect(
			prismaMock.preOrder.updateManyAndReturn.mock.calls[0]?.[0]?.where,
		).toEqual({ id: { in: ids }, status: "ACTIVE" });
		expect(prismaMock.preOrderItem.updateMany).toHaveBeenCalledTimes(1);
		expect(prismaMock.preOrderItem.updateMany).toHaveBeenCalledWith({
			where: { preOrderId: { in: ids }, deletedAt: null },
			data: { status: "ACCEPTED" },
		});
		expect(notificationRows()).toHaveLength(100);
	});

	it("locks the rows in id order before reading them", async () => {
		arrangeBatch(orders(["a", "b", "c"]));

		await respondMany(["c", "a", "b", "a"], OWNER, CONFIRM);

		expect(prismaMock.$queryRaw).toHaveBeenCalledTimes(1);
		const [strings, joined] = prismaMock.$queryRaw.mock.calls[0] as unknown as [
			readonly string[],
			Prisma.Sql,
		];
		const sql = strings.join("?").replace(/\s+/g, " ");
		expect(sql).toContain('FROM "public"."pre_orders"');
		expect(sql).toContain("ORDER BY id FOR UPDATE");
		expect(joined.values).toEqual(["a", "b", "c"]);
		expect(prismaMock.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
			prismaMock.preOrder.findMany.mock.invocationCallOrder[0] ?? 0,
		);
	});

	it.each([
		["a raw-query deadlock", () => knownError("P2010", "40P01")],
		["a raw-query serialization failure", () => knownError("P2010", "40001")],
		["a P2034 write conflict", () => knownError("P2034")],
	])("retries the transaction once after %s", async (_name, make) => {
		arrangeBatch(orders(["a", "b"]));
		abortOnce(make());

		await respondMany(["a", "b"], OWNER, CONFIRM);

		expect(prismaMock.$transaction).toHaveBeenCalledTimes(2);
		expect(prismaMock.notification.createMany).toHaveBeenCalledTimes(1);
	});

	it("a second deadlock escapes, names no Pedido and notifies nobody", async () => {
		arrangeBatch(orders(["a", "b"]));
		const second = knownError("P2034");
		abortOnce(knownError("P2010", "40P01"));
		abortOnce(second);

		const error = await respondMany(["a", "b"], OWNER, CONFIRM).catch(
			(e: unknown) => e,
		);

		expect(error).toBe(second);
		expect(failedPreOrderId(error)).toBeUndefined();
		expect(prismaMock.$transaction).toHaveBeenCalledTimes(2);
		expect(prismaMock.notification.createMany).not.toHaveBeenCalled();
	});

	it("does not retry any other database error", async () => {
		arrangeBatch(orders(["a"]));
		const other = knownError("P2010", "23505");
		abortOnce(other);

		await expect(respondMany(["a"], OWNER, CONFIRM)).rejects.toBe(other);
		expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
	});

	it("writes every buyer notification in ONE statement, then one e-mail per Pedido", async () => {
		arrangeBatch(orders(["a", "b"]));

		await respondMany(["a", "b"], OWNER, { action: "REJECT", reason: "x" });

		expect(prismaMock.user.findMany).toHaveBeenCalledTimes(1);
		expect(prismaMock.user.findMany).toHaveBeenCalledWith({
			where: {
				companyId: { in: ["client-a", "client-b"] },
				deletedAt: null,
			},
			select: { id: true, email: true, companyId: true },
		});
		expect(prismaMock.notification.createMany).toHaveBeenCalledTimes(1);
		expect(notificationRows()).toEqual(
			["a", "b"].map((id) => ({
				userId: `user-${id}`,
				type: "PRE_ORDER_REJECTED",
				title: "Pedido recusado",
				message: "Fornecedor X — x",
				metadata: JSON.stringify({ preOrderId: id }),
			})),
		);
		expect(notifyCompany).not.toHaveBeenCalled();
		expect(sendNotificationEmail.mock.calls).toEqual(
			["a", "b"].map((id) => [
				{
					to: [`${id}@buyer.test`],
					subject: "Pedido recusado",
					message: "Fornecedor X — x",
				},
			]),
		);
	});

	it("stops e-mailing after 3 consecutive failures and logs how many were skipped", async () => {
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		arrangeBatch(orders(["a", "b", "c", "d", "e"]));
		sendNotificationEmail
			.mockResolvedValueOnce(false as never)
			.mockRejectedValueOnce(new Error("smtp down"))
			.mockResolvedValueOnce(false as never);

		await respondMany(["a", "b", "c", "d", "e"], OWNER, CONFIRM);

		expect(sendNotificationEmail).toHaveBeenCalledTimes(3);
		expect(log).toHaveBeenCalledWith(
			"Notification e-mails aborted:",
			JSON.stringify({ consecutiveFailures: 3, skipped: 2 }),
		);
		expect(JSON.stringify(log.mock.calls)).not.toContain("@buyer.test");
		log.mockRestore();
	});

	it("a delivered e-mail resets the failure count", async () => {
		const ids = ["a", "b", "c", "d", "e", "f"];
		arrangeBatch(orders(ids));
		for (const result of [false, false, undefined, false, false, undefined]) {
			sendNotificationEmail.mockResolvedValueOnce(result as never);
		}

		await respondMany(ids, OWNER, CONFIRM);

		expect(sendNotificationEmail).toHaveBeenCalledTimes(6);
	});

	it("a notification failure does not fail the committed batch", async () => {
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		arrangeBatch(orders(["a"]));
		prismaMock.notification.createMany.mockRejectedValue(new Error("down"));

		await expect(respondMany(["a"], OWNER, CONFIRM)).resolves.toBeUndefined();

		expect(log).toHaveBeenCalledWith(
			"Create notification error:",
			expect.any(Error),
		);
		expect(sendNotificationEmail).not.toHaveBeenCalled();
		log.mockRestore();
	});

	it("REJECT: one status write, items untouched", async () => {
		arrangeBatch(orders(["a", "b"]));

		await respondMany(["a", "b"], OWNER, { action: "REJECT", reason: "x" });

		expect(prismaMock.preOrder.updateManyAndReturn).toHaveBeenCalledTimes(1);
		expect(prismaMock.preOrderItem.updateMany).not.toHaveBeenCalled();
	});

	it("lost race: fewer rows updated -> TransitionError naming the missing Pedido", async () => {
		const rows = orders(["a", "b", "c"]);
		arrangeBatch(rows, orders(["a", "c"]));

		const error = await respondMany(["a", "b", "c"], OWNER, CONFIRM).catch(
			(e: unknown) => e,
		);

		expect(error).toBeInstanceOf(TransitionError);
		expect(failedPreOrderId(error)).toBe("b");
		expect(prismaMock.preOrderItem.updateMany).not.toHaveBeenCalled();
		expect(prismaMock.notification.createMany).not.toHaveBeenCalled();
	});

	it("403 wins over 409 whatever the order of the ids", async () => {
		arrangeBatch(
			orders(["a", "b"]).map((order) =>
				order.id === "a"
					? { ...order, status: "CANCELLED" }
					: { ...order, representativeId: "rep-2" },
			),
		);

		const error = await respondMany(["a", "b"], OWNER, CONFIRM).catch(
			(e: unknown) => e,
		);

		expect(error).toBeInstanceOf(ForbiddenError);
		expect(failedPreOrderId(error)).toBe("b");
		expect(prismaMock.preOrder.updateManyAndReturn).not.toHaveBeenCalled();
	});

	it("an infrastructure error names no Pedido", async () => {
		arrangeBatch(orders(["a", "b"]));
		prismaMock.preOrderItem.updateMany.mockRejectedValue(new Error("P2028"));

		const error = await respondMany(["a", "b"], OWNER, CONFIRM).catch(
			(e: unknown) => e,
		);

		expect(error).toBeInstanceOf(Error);
		expect(failedPreOrderId(error)).toBeUndefined();
		expect(prismaMock.notification.createMany).not.toHaveBeenCalled();
	});
});

describe("assertRespondable", () => {
	const row = (id: string, over: Record<string, unknown> = {}) => ({
		id,
		supplierId: "sup-1",
		representativeId: "rep-1",
		status: "ACTIVE",
		...over,
	});

	it("passes when every order is in scope and ACTIVE", async () => {
		prismaMock.preOrder.findMany.mockResolvedValue([
			row("a"),
			row("b"),
		] as never);
		await expect(assertRespondable(["a", "b"], OWNER)).resolves.toBeUndefined();
	});

	it("ForbiddenError when an id is missing or out of scope", async () => {
		prismaMock.preOrder.findMany.mockResolvedValue([
			row("a"),
			row("b", { supplierId: "sup-9" }),
		] as never);
		await expect(assertRespondable(["a", "b"], OWNER)).rejects.toBeInstanceOf(
			ForbiddenError,
		);
		prismaMock.preOrder.findMany.mockResolvedValue([row("a")] as never);
		await expect(assertRespondable(["a", "zz"], OWNER)).rejects.toBeInstanceOf(
			ForbiddenError,
		);
	});

	it("ForbiddenError when one order belongs to another agency of the same supplier", async () => {
		prismaMock.preOrder.findMany.mockResolvedValue([
			row("a"),
			row("b", { representativeId: "rep-2" }),
		] as never);
		await expect(assertRespondable(["a", "b"], OWNER)).rejects.toBeInstanceOf(
			ForbiddenError,
		);
	});

	it("TransitionError when any order is no longer ACTIVE", async () => {
		prismaMock.preOrder.findMany.mockResolvedValue([
			row("a"),
			row("b", { status: "CANCELLED" }),
		] as never);
		await expect(assertRespondable(["a", "b"], OWNER)).rejects.toBeInstanceOf(
			TransitionError,
		);
	});
});
