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
 * Bulk pre-flight: every id must exist, belong to a represented supplier and
 * still be ACTIVE. Throws before anything is written, so a bulk answer is
 * all-or-nothing up to concurrent changes (respond still re-checks atomically).
 */
export async function assertRespondable(
	preOrderIds: readonly string[],
	representedSupplierIds: readonly string[],
): Promise<void> {
	const ids = [...new Set(preOrderIds)];
	const orders = await prisma.preOrder.findMany({
		where: { id: { in: ids } },
		select: { id: true, supplierId: true, status: true },
	});
	if (
		orders.length !== ids.length ||
		orders.some((o) => !representedSupplierIds.includes(o.supplierId))
	) {
		throw new ForbiddenError();
	}
	for (const o of orders) {
		if (o.status !== "ACTIVE") throw new TransitionError(o.status, "CONFIRM");
	}
}

/**
 * Representative answers an ACTIVE Pedido. Ownership is by represented
 * supplier (D-3); the status flip is a conditional update so a concurrent
 * answer or cancel loses with a TransitionError. `notes` is never written.
 */
export async function respond(
	preOrderId: string,
	representedSupplierIds: readonly string[],
	input: RespondPreOrderData,
): Promise<LifecycleResult> {
	const order = await prisma.preOrder.findUnique({
		where: { id: preOrderId },
		select: orderSelect,
	});
	if (!order || !representedSupplierIds.includes(order.supplierId)) {
		throw new ForbiddenError();
	}

	const status = nextStatus(
		order.status,
		input.action === "REJECT" ? "REJECT" : input.action,
	);

	const itemIds = order.items.map((i) => i.id);
	let rejectedCount = 0;
	const reasonById = new Map<string, string | null>();
	if (input.action === "PARTIAL") {
		const check = validatePartial(itemIds, input.acceptedItemIds);
		if (!check.ok) throw new InvalidResponseError(check.reason);
		for (const nf of input.notFulfilled ?? []) {
			reasonById.set(nf.itemId, nf.reason?.trim() || null);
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
			await tx.preOrderItem.updateMany({
				where: {
					preOrderId,
					id: { in: [...input.acceptedItemIds] },
					deletedAt: null,
				},
				data: { status: "ACCEPTED" },
			});
			const accepted = new Set(input.acceptedItemIds);
			for (const id of itemIds) {
				if (accepted.has(id)) continue;
				await tx.preOrderItem.update({
					where: { id },
					data: {
						status: "NOT_FULFILLED",
						notFulfilledReason: reasonById.get(id) ?? null,
					},
				});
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
