import type { Prisma } from "@/generated/prisma";
import { prisma } from "@/lib/db";
import { formatForecast } from "@/lib/pre-order-status";
import type {
	CancelPreOrderData,
	RespondPreOrderData,
} from "@/lib/validations/pre-order";
import {
	nextStatus,
	type PreOrderStatusValue,
	TransitionError,
	validatePartial,
} from "./pre-order-rules";
import {
	type RepresentativeScope,
	representativeOwnsPreOrder,
} from "./pre-order-scope";
import { PreOrderService } from "./pre-order-service";

export class ForbiddenError extends Error {
	constructor() {
		super("Pedido não encontrado ou não autorizado");
		this.name = "ForbiddenError";
	}
}

export class InvalidResponseError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "InvalidResponseError";
	}
}

export type LifecycleResult = { status: PreOrderStatusValue };

const orderSelect = {
	id: true,
	clientId: true,
	supplierId: true,
	representativeId: true,
	status: true,
	client: { select: { name: true } },
	supplier: { select: { name: true } },
	items: { where: { deletedAt: null }, select: { id: true } },
} as const;

/** Marks which Pedido stopped a batch; the error keeps its class. */
function withFailedId(error: unknown, preOrderId: string): unknown {
	return error instanceof Error
		? Object.assign(error, { failedPreOrderId: preOrderId })
		: error;
}

export function failedPreOrderId(error: unknown): string | undefined {
	return error instanceof Error &&
		"failedPreOrderId" in error &&
		typeof error.failedPreOrderId === "string"
		? error.failedPreOrderId
		: undefined;
}

/** `YYYY-MM-DD` -> the UTC midnight stored in the `@db.Date` column. */
function toDateOnly(isoDate: string): Date {
	return new Date(`${isoDate}T00:00:00Z`);
}

/** Ownership of the whole batch first (403 wins), then status (409). */
function assertBatchRespondable(
	orders: readonly {
		id: string;
		supplierId: string;
		representativeId: string;
		status: PreOrderStatusValue;
	}[],
	ids: readonly string[],
	scope: RepresentativeScope,
): void {
	const byId = new Map(orders.map((o) => [o.id, o]));
	for (const id of ids) {
		const order = byId.get(id);
		if (!order || !representativeOwnsPreOrder(scope, order)) {
			throw withFailedId(new ForbiddenError(), id);
		}
	}
	for (const id of ids) {
		const status = byId.get(id)?.status;
		if (status && status !== "ACTIVE") {
			throw withFailedId(new TransitionError(status, "CONFIRM"), id);
		}
	}
}

/**
 * Bulk pre-flight: every id must exist, belong to the user's agency (and to a
 * supplier it still represents) and still be ACTIVE. Throws before anything is
 * written, so a bulk answer is all-or-nothing up to concurrent changes
 * (respond still re-checks atomically).
 */
export async function assertRespondable(
	preOrderIds: readonly string[],
	scope: RepresentativeScope,
): Promise<void> {
	const ids = [...new Set(preOrderIds)];
	const orders = await prisma.preOrder.findMany({
		where: { id: { in: ids } },
		select: {
			id: true,
			supplierId: true,
			representativeId: true,
			status: true,
		},
	});
	assertBatchRespondable(orders, ids, scope);
}

/**
 * Representative answers an ACTIVE Pedido. A Pedido belongs to ONE agency
 * (`representativeId`): another agency of the same supplier gets a
 * ForbiddenError. The status flip is a conditional update so a concurrent
 * answer or cancel loses with a TransitionError. `notes` is never written.
 */
export async function respond(
	preOrderId: string,
	scope: RepresentativeScope,
	input: RespondPreOrderData,
): Promise<LifecycleResult> {
	const plan = await planResponse(prisma, preOrderId, scope, input);
	await prisma.$transaction((tx) => writeResponse(tx, plan));
	await notifyResponse(plan);
	return { status: plan.status };
}

/** A partial answer names the items of one Pedido, so it has no batch form. */
export type BatchRespondData = Exclude<
	RespondPreOrderData,
	{ action: "PARTIAL" }
>;

/**
 * Same answer for several Pedidos, all-or-nothing: one transaction holds the
 * read and the writes, so any failure rolls the whole batch back. Set-based:
 * the number of statements does not grow with the number of Pedidos. A 403 or
 * 409 names the Pedido that stopped the batch; other errors name none. Buyers
 * are notified only after the commit.
 */
export async function respondMany(
	preOrderIds: readonly string[],
	scope: RepresentativeScope,
	input: BatchRespondData,
): Promise<void> {
	// Sorted so the Pedido named by an error does not depend on the request.
	const ids = [...new Set(preOrderIds)].sort();
	const plans = await prisma.$transaction(
		async (tx) => {
			const orders = await tx.preOrder.findMany({
				where: { id: { in: ids } },
				select: orderSelect,
			});
			assertBatchRespondable(orders, ids, scope);
			const byId = new Map(orders.map((o) => [o.id, o]));
			const planned = ids.map((id) =>
				buildPlan(byId.get(id), id, scope, input),
			);

			// Returns the rows it changed, so a lost race can be named.
			const updated = await tx.preOrder.updateManyAndReturn({
				where: { id: { in: ids }, status: "ACTIVE" },
				data: responseData(input, nextStatus("ACTIVE", input.action)),
				select: { id: true },
			});
			if (updated.length !== ids.length) {
				const done = new Set(updated.map((o) => o.id));
				const error = new TransitionError("ACTIVE", input.action);
				const lost = ids.find((id) => !done.has(id));
				throw lost ? withFailedId(error, lost) : error;
			}

			if (input.action === "CONFIRM") {
				await tx.preOrderItem.updateMany({
					where: { preOrderId: { in: ids }, deletedAt: null },
					data: { status: "ACCEPTED" },
				});
			}
			return planned;
		},
		// Few statements, but each may touch many rows on a distant database.
		{ maxWait: 5_000, timeout: 30_000 },
	);
	for (const plan of plans) await notifyResponse(plan);
}

type ResponsePlan = ReturnType<typeof buildPlan>;

/** Reads and validates one answer. Writes nothing. */
async function planResponse(
	db: Prisma.TransactionClient,
	preOrderId: string,
	scope: RepresentativeScope,
	input: RespondPreOrderData,
) {
	const order = await readOrder(db, preOrderId);
	return buildPlan(order, preOrderId, scope, input);
}

function readOrder(db: Prisma.TransactionClient, preOrderId: string) {
	return db.preOrder.findUnique({
		where: { id: preOrderId },
		select: orderSelect,
	});
}

/** The rules of one answer, shared by the single and the batch paths. */
function buildPlan(
	order: Awaited<ReturnType<typeof readOrder>> | undefined,
	preOrderId: string,
	scope: RepresentativeScope,
	input: RespondPreOrderData,
) {
	if (!order || !representativeOwnsPreOrder(scope, order)) {
		throw new ForbiddenError();
	}

	const status = nextStatus(
		order.status,
		input.action === "REJECT" ? "REJECT" : input.action,
	);

	const itemIds = order.items.map((i) => i.id);
	let rejectedCount = 0;
	// Reasons of the not-fulfilled items as two parallel arrays, so they are
	// written by ONE statement however many distinct reasons there are.
	const reasonItemIds: string[] = [];
	const reasons: string[] = [];
	if (input.action === "PARTIAL") {
		const check = validatePartial(itemIds, input.acceptedItemIds);
		if (!check.ok) throw new InvalidResponseError(check.reason);
		const reasonById = new Map<string, string>();
		for (const nf of input.notFulfilled ?? []) {
			const reason = nf.reason?.trim();
			if (reason) reasonById.set(nf.itemId, reason);
		}
		const accepted = new Set(input.acceptedItemIds);
		for (const id of itemIds) {
			if (accepted.has(id)) continue;
			const reason = reasonById.get(id);
			if (!reason) continue;
			reasonItemIds.push(id);
			reasons.push(reason);
		}
		rejectedCount = itemIds.length - input.acceptedItemIds.length;
	}

	return {
		preOrderId,
		input,
		order,
		status,
		reasonItemIds,
		reasons,
		rejectedCount,
	};
}

/** Columns an answer sets on the Pedido itself. */
function responseData(input: RespondPreOrderData, status: PreOrderStatusValue) {
	const respondedAt = new Date();
	return input.action === "REJECT"
		? { status, respondedAt, rejectionReason: input.reason }
		: {
				status,
				respondedAt,
				deliveryForecast: toDateOnly(input.deliveryForecast),
				responseNote: input.note || null,
			};
}

/** The writes of one answer; must run inside a transaction. */
async function writeResponse(
	tx: Prisma.TransactionClient,
	{ preOrderId, input, status, reasonItemIds, reasons }: ResponsePlan,
): Promise<void> {
	const updated = await tx.preOrder.updateMany({
		where: { id: preOrderId, status: "ACTIVE" },
		data: responseData(input, status),
	});
	if (updated.count !== 1) throw new TransitionError("ACTIVE", input.action);

	if (input.action === "CONFIRM") {
		await tx.preOrderItem.updateMany({
			where: { preOrderId, deletedAt: null },
			data: { status: "ACCEPTED" },
		});
	} else if (input.action === "PARTIAL") {
		// Fixed number of statements: `respond` keeps the default 5 s
		// timeout, so it must not grow with the items or with their reasons.
		const acceptedItemIds = [...input.acceptedItemIds];
		await tx.preOrderItem.updateMany({
			where: { preOrderId, id: { in: acceptedItemIds }, deletedAt: null },
			data: { status: "ACCEPTED" },
		});
		await tx.preOrderItem.updateMany({
			where: { preOrderId, id: { notIn: acceptedItemIds }, deletedAt: null },
			data: { status: "NOT_FULFILLED", notFulfilledReason: null },
		});
		if (reasonItemIds.length > 0) {
			// One UPDATE for every reason (`updatedAt` was set just above).
			await tx.$executeRaw`
					UPDATE "public"."pre_order_items" AS i
					SET "notFulfilledReason" = v.reason
					FROM unnest(${reasonItemIds}::text[], ${reasons}::text[]) AS v(id, reason)
					WHERE i.id = v.id
						AND i."preOrderId" = ${preOrderId}
						AND i."deletedAt" IS NULL
						AND i.status = 'NOT_FULFILLED'`;
		}
	}
}

async function notifyResponse({
	preOrderId,
	input,
	order,
	rejectedCount,
}: ResponsePlan): Promise<void> {
	const supplierName = order.supplier.name;
	const data = { preOrderId };
	if (input.action === "CONFIRM") {
		await PreOrderService.notifyCompany(
			order.clientId,
			"PRE_ORDER_APPROVED",
			"Pedido confirmado",
			`${supplierName} — previsão de entrega ${formatForecast(input.deliveryForecast)}`,
			data,
		);
	} else if (input.action === "PARTIAL") {
		await PreOrderService.notifyCompany(
			order.clientId,
			"PRE_ORDER_PARTIAL",
			"Pedido confirmado parcialmente",
			`${supplierName} — previsão de entrega ${formatForecast(input.deliveryForecast)} · ${rejectedCount} ${rejectedCount === 1 ? "item não atendido" : "itens não atendidos"}`,
			data,
		);
	} else {
		await PreOrderService.notifyCompany(
			order.clientId,
			"PRE_ORDER_REJECTED",
			"Pedido recusado",
			`${supplierName} — ${input.reason}`,
			data,
		);
	}
}

/** Buyer cancels their own ACTIVE Pedido; the representative agency is told. */
export async function cancel(
	preOrderId: string,
	clientCompanyId: string,
	reason?: CancelPreOrderData["reason"],
): Promise<LifecycleResult> {
	const order = await prisma.preOrder.findUnique({
		where: { id: preOrderId },
		select: orderSelect,
	});
	if (!order || order.clientId !== clientCompanyId) throw new ForbiddenError();

	const status = nextStatus(order.status, "CANCEL");
	const cleanReason = reason?.trim() || null;

	const updated = await prisma.preOrder.updateMany({
		where: { id: preOrderId, status: "ACTIVE" },
		data: { status, cancelledAt: new Date(), cancelReason: cleanReason },
	});
	if (updated.count !== 1) throw new TransitionError("ACTIVE", "CANCEL");

	await PreOrderService.notifyCompany(
		order.representativeId,
		"PRE_ORDER_CANCELLED",
		"Pedido cancelado",
		`${order.client.name} cancelou o pedido de ${order.supplier.name}${cleanReason ? ` — ${cleanReason}` : ""}`,
		{ preOrderId },
	);

	return { status };
}
