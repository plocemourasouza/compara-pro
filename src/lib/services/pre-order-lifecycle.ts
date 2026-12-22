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

/** `YYYY-MM-DD` -> the UTC midnight stored in the `@db.Date` column. */
function toDateOnly(isoDate: string): Date {
	return new Date(`${isoDate}T00:00:00Z`);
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
	if (
		orders.length !== ids.length ||
		orders.some((o) => !representativeOwnsPreOrder(scope, o))
	) {
		throw new ForbiddenError();
	}
	for (const o of orders) {
		if (o.status !== "ACTIVE") throw new TransitionError(o.status, "CONFIRM");
	}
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
	const order = await prisma.preOrder.findUnique({
		where: { id: preOrderId },
		select: orderSelect,
	});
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

	const now = new Date();
	await prisma.$transaction(async (tx) => {
		const updated = await tx.preOrder.updateMany({
			where: { id: preOrderId, status: "ACTIVE" },
			data:
				input.action === "REJECT"
					? { status, respondedAt: now, rejectionReason: input.reason }
					: {
							status,
							respondedAt: now,
							deliveryForecast: toDateOnly(input.deliveryForecast),
							responseNote: input.note || null,
						},
		});
		if (updated.count !== 1) throw new TransitionError("ACTIVE", input.action);

		if (input.action === "CONFIRM") {
			await tx.preOrderItem.updateMany({
				where: { preOrderId, deletedAt: null },
				data: { status: "ACCEPTED" },
			});
		} else if (input.action === "PARTIAL") {
			// Fixed number of statements: the transaction keeps the default 5 s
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
	});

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

	return { status };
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
