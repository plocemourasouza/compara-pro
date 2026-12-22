import { z } from "zod";

// ---- Input bounds ----
// Generous for the designed case (a 500-line list split across suppliers) and
// tight enough that one request cannot carry unbounded work.

/** Lines of one Pedido, and of one creation batch across all its suppliers. */
export const MAX_ITEMS = 5000;
/** Suppliers (one Pedido each) in a single creation batch. */
export const MAX_SUPPLIER_GROUPS = 200;
/** `PreOrderItem.quantity` is a Postgres INT4. */
export const MAX_QUANTITY = 2_147_483_647;
/** Pedidos answered by one bulk-action call. */
export const MAX_BULK_PRE_ORDERS = 100;
/** Ids are cuids (25 chars); anything far longer is not an id. */
export const MAX_ID_LENGTH = 100;
/** Buyer's free-text note on the Pedido. */
export const MAX_NOTES = 2000;
/** Shown to the buyer as is: it names the field and the limit. */
export const NOTES_TOO_LONG = `As observações podem ter no máximo ${MAX_NOTES} caracteres`;

const itemIds = z.array(z.string().max(MAX_ID_LENGTH)).max(MAX_ITEMS);
const quantity = z
	.number()
	.int()
	.positive("Quantidade deve ser positiva")
	.max(MAX_QUANTITY);
const quantities = z
	.record(z.string().max(MAX_ID_LENGTH), quantity)
	.refine((map) => Object.keys(map).length <= MAX_ITEMS, "Dados inválidos");
const buyerNotes = z.string().max(MAX_NOTES, NOTES_TOO_LONG);

// Pre-order creation schema
export const createPreOrderSchema = z.object({
	comparisonId: z
		.string()
		.min(1, "Comparison ID é obrigatório")
		.max(MAX_ID_LENGTH),
	supplierId: z.string().min(1, "Supplier ID é obrigatório").max(MAX_ID_LENGTH),
	selectedMatches: itemIds.min(1, "Pelo menos um produto deve ser selecionado"),
	notes: buyerNotes.optional(),
	quantities: quantities.optional(),
});

// Pre-order response schema
export const preOrderResponseSchema = z.object({
	action: z.enum(["APPROVE", "REJECT"]),
	notes: z.string().optional(),
});

// Pre-order item schema
export const preOrderItemSchema = z.object({
	matchId: z.string(),
	quantity: z.number().positive().int(),
	price: z.number().positive(),
	notes: z.string().optional(),
});

// Batch creation — one or more pre-orders (grouped by supplier) in a single action
export const createPreOrderBatchSchema = z
	.object({
		comparisonId: z
			.string()
			.min(1, "Comparison ID é obrigatório")
			.max(MAX_ID_LENGTH),
		groups: z
			.array(
				z.object({
					supplierId: z
						.string()
						.min(1, "Supplier ID é obrigatório")
						.max(MAX_ID_LENGTH),
					selectedMatches: itemIds.min(
						1,
						"Pelo menos um produto deve ser selecionado",
					),
					quantities: quantities.optional(),
				}),
			)
			.min(1, "Pelo menos um fornecedor deve ser selecionado")
			.max(MAX_SUPPLIER_GROUPS),
		notes: buyerNotes.optional(),
	})
	.superRefine((data, ctx) => {
		const suppliers = new Set<string>();
		const matches = new Set<string>();
		for (const group of data.groups) {
			const repeated =
				suppliers.has(group.supplierId) ||
				group.selectedMatches.some((id) => matches.has(id)) ||
				new Set(group.selectedMatches).size !== group.selectedMatches.length;
			if (repeated) {
				ctx.addIssue({
					code: "custom",
					path: ["groups"],
					message: "Dados inválidos",
				});
				return;
			}
			suppliers.add(group.supplierId);
			for (const id of group.selectedMatches) matches.add(id);
		}
		if (matches.size > MAX_ITEMS) {
			ctx.addIssue({
				code: "custom",
				path: ["groups"],
				message: "Dados inválidos",
			});
		}
	});

export type CreatePreOrderBatchData = z.infer<typeof createPreOrderBatchSchema>;
export type CreatePreOrderData = z.infer<typeof createPreOrderSchema>;
export type PreOrderResponseData = z.infer<typeof preOrderResponseSchema>;
export type PreOrderItemData = z.infer<typeof preOrderItemSchema>;

// ---- Pedido lifecycle (respond / cancel / bulk-action) ----

const MAX_TEXT = 1000;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const SAO_PAULO_DAY = new Intl.DateTimeFormat("en-CA", {
	timeZone: "America/Sao_Paulo",
	year: "numeric",
	month: "2-digit",
	day: "2-digit",
});

/** Calendar day (YYYY-MM-DD) in America/Sao_Paulo. */
export function todayInSaoPaulo(now: Date = new Date()): string {
	return SAO_PAULO_DAY.format(now);
}

function isRealCalendarDate(value: string): boolean {
	if (!ISO_DATE.test(value)) return false;
	const [y, m, d] = value.split("-").map(Number) as [number, number, number];
	const date = new Date(Date.UTC(y, m - 1, d));
	return (
		date.getUTCFullYear() === y &&
		date.getUTCMonth() === m - 1 &&
		date.getUTCDate() === d
	);
}

function forecastSchema(today: () => string) {
	return z
		.string()
		.regex(ISO_DATE, "Informe a previsão de entrega")
		.refine(isRealCalendarDate, "Data inválida")
		.refine((v) => v >= today(), "A previsão não pode estar no passado");
}

const optionalText = z.string().trim().max(MAX_TEXT).optional();
const requiredReason = z
	.string()
	.trim()
	.min(1, "Informe o motivo")
	.max(MAX_TEXT);

/** `today` is injectable so tests do not depend on the clock. */
export function makeRespondPreOrderSchema(
	today: () => string = todayInSaoPaulo,
) {
	const deliveryForecast = forecastSchema(today);
	return z.discriminatedUnion("action", [
		z.object({
			action: z.literal("CONFIRM"),
			deliveryForecast,
			note: optionalText,
		}),
		z.object({
			action: z.literal("PARTIAL"),
			deliveryForecast,
			acceptedItemIds: z
				.array(z.string().min(1).max(MAX_ID_LENGTH))
				.min(1)
				.max(MAX_ITEMS),
			notFulfilled: z
				.array(
					z.object({
						itemId: z.string().min(1).max(MAX_ID_LENGTH),
						reason: optionalText,
					}),
				)
				.max(MAX_ITEMS)
				.optional(),
			note: optionalText,
		}),
		z.object({ action: z.literal("REJECT"), reason: requiredReason }),
	]);
}

export const respondPreOrderSchema = makeRespondPreOrderSchema();

export const cancelPreOrderSchema = z.object({ reason: optionalText });

export function makeBulkActionSchema(today: () => string = todayInSaoPaulo) {
	return z
		.object({
			preOrderIds: z
				.array(z.string().max(MAX_ID_LENGTH))
				.min(1)
				.max(
					MAX_BULK_PRE_ORDERS,
					`Selecione no máximo ${MAX_BULK_PRE_ORDERS} pedidos por vez`,
				),
			action: z.enum(["APPROVE", "REJECT"]),
			notes: z.string().max(MAX_TEXT, "Texto muito longo").optional(),
			deliveryForecast: z.string().optional(),
		})
		.superRefine((data, ctx) => {
			if (data.action === "APPROVE") {
				const parsed = forecastSchema(today).safeParse(data.deliveryForecast);
				if (!parsed.success) {
					ctx.addIssue({
						code: "custom",
						path: ["deliveryForecast"],
						message:
							parsed.error.issues[0]?.message ??
							"Informe a previsão de entrega",
					});
				}
			} else if (!data.notes?.trim()) {
				ctx.addIssue({
					code: "custom",
					path: ["notes"],
					message: "Informe o motivo da recusa",
				});
			}
		});
}

export const bulkActionSchema = makeBulkActionSchema();

export type RespondPreOrderData = z.infer<
	ReturnType<typeof makeRespondPreOrderSchema>
>;
export type CancelPreOrderData = z.infer<typeof cancelPreOrderSchema>;
export type BulkActionData = z.infer<ReturnType<typeof makeBulkActionSchema>>;
