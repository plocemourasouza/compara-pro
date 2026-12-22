export type PreOrderStatusValue =
	| "ACTIVE"
	| "FINALIZED"
	| "REJECTED"
	| "PARTIAL"
	| "CANCELLED";

export type PreOrderAction = "CONFIRM" | "PARTIAL" | "REJECT" | "CANCEL";

export type PreOrderItemStatusValue = "PENDING" | "ACCEPTED" | "NOT_FULFILLED";

const TARGET: Record<PreOrderAction, PreOrderStatusValue> = {
	CONFIRM: "FINALIZED",
	PARTIAL: "PARTIAL",
	REJECT: "REJECTED",
	CANCEL: "CANCELLED",
};

export class TransitionError extends Error {
	constructor(
		readonly from: PreOrderStatusValue,
		readonly action: PreOrderAction,
	) {
		super(`Transição inválida: ${action} a partir de ${from}`);
		this.name = "TransitionError";
	}
}

/**
 * Expected business failure while creating Pedidos. Its message is written for
 * the buyer and is safe to return; any other error stays server-side.
 */
export class PreOrderCreateError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "PreOrderCreateError";
	}
}

/** A Pedido can only be answered or cancelled while it is ACTIVE. */
export function nextStatus(
	from: PreOrderStatusValue,
	action: PreOrderAction,
): PreOrderStatusValue {
	if (from !== "ACTIVE") throw new TransitionError(from, action);
	return TARGET[action];
}

export type PartialValidation = { ok: true } | { ok: false; reason: string };

/** A partial answer accepts at least one item and leaves at least one out. */
export function validatePartial(
	itemIds: readonly string[],
	acceptedIds: readonly string[],
): PartialValidation {
	const known = new Set(itemIds);
	const accepted = new Set(acceptedIds);
	if (accepted.size !== acceptedIds.length) {
		return { ok: false, reason: "Itens repetidos na resposta" };
	}
	for (const id of accepted) {
		if (!known.has(id)) {
			return { ok: false, reason: "Item não pertence ao pedido" };
		}
	}
	if (accepted.size < 1) {
		return { ok: false, reason: "Marque ao menos um item como atendido" };
	}
	if (accepted.size >= known.size) {
		return {
			ok: false,
			reason: "Para atender todos os itens, confirme o pedido",
		};
	}
	return { ok: true };
}

/** Total of the items the representative accepted, rounded to cents. */
export function acceptedAmount(
	items: ReadonlyArray<{ status: PreOrderItemStatusValue; totalPrice: number }>,
): number {
	const cents = items.reduce(
		(sum, i) =>
			i.status === "ACCEPTED" ? sum + Math.round(i.totalPrice * 100) : sum,
		0,
	);
	return cents / 100;
}
