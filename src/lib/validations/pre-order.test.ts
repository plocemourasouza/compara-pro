import { describe, expect, it } from "vitest";
import {
	cancelPreOrderSchema,
	createPreOrderBatchSchema,
	createPreOrderSchema,
	MAX_BULK_PRE_ORDERS,
	MAX_ID_LENGTH,
	MAX_ITEMS,
	MAX_NOTES,
	MAX_QUANTITY,
	MAX_SUPPLIER_GROUPS,
	makeBulkActionSchema,
	makeRespondPreOrderSchema,
	todayInSaoPaulo,
} from "./pre-order";

describe("createPreOrderBatchSchema", () => {
	const valid = {
		comparisonId: "cmp1",
		groups: [
			{
				supplierId: "sup1",
				selectedMatches: ["m1", "m2"],
				quantities: { m1: 3 },
			},
		],
		notes: "ok",
	};

	it("accepts a well-formed batch", () => {
		expect(createPreOrderBatchSchema.safeParse(valid).success).toBe(true);
	});

	it("rejects an empty groups array", () => {
		expect(
			createPreOrderBatchSchema.safeParse({ ...valid, groups: [] }).success,
		).toBe(false);
	});

	it("rejects a group with no selected matches", () => {
		const bad = {
			...valid,
			groups: [{ supplierId: "sup1", selectedMatches: [] }],
		};
		expect(createPreOrderBatchSchema.safeParse(bad).success).toBe(false);
	});

	it("rejects a supplierId repeated across groups", () => {
		const bad = {
			...valid,
			groups: [
				{ supplierId: "sup1", selectedMatches: ["m1"] },
				{ supplierId: "sup1", selectedMatches: ["m2"] },
			],
		};
		const res = createPreOrderBatchSchema.safeParse(bad);
		expect(res.success).toBe(false);
	});

	it("rejects a match id repeated across groups or within a group", () => {
		const across = {
			...valid,
			groups: [
				{ supplierId: "sup1", selectedMatches: ["m1"] },
				{ supplierId: "sup2", selectedMatches: ["m1"] },
			],
		};
		const within = {
			...valid,
			groups: [{ supplierId: "sup1", selectedMatches: ["m1", "m1"] }],
		};
		expect(createPreOrderBatchSchema.safeParse(across).success).toBe(false);
		expect(createPreOrderBatchSchema.safeParse(within).success).toBe(false);
	});

	it("accepts distinct suppliers with distinct matches", () => {
		const ok = {
			...valid,
			groups: [
				{ supplierId: "sup1", selectedMatches: ["m1"] },
				{ supplierId: "sup2", selectedMatches: ["m2"] },
			],
		};
		expect(createPreOrderBatchSchema.safeParse(ok).success).toBe(true);
	});

	it("rejects a missing comparisonId", () => {
		const { comparisonId: _omit, ...bad } = valid;
		expect(createPreOrderBatchSchema.safeParse(bad).success).toBe(false);
	});

	it("rejects non-positive quantities", () => {
		const bad = {
			...valid,
			groups: [
				{ supplierId: "sup1", selectedMatches: ["m1"], quantities: { m1: 0 } },
			],
		};
		expect(createPreOrderBatchSchema.safeParse(bad).success).toBe(false);
	});

	const withQuantity = (quantity: number) => ({
		...valid,
		groups: [
			{
				supplierId: "sup1",
				selectedMatches: ["m1"],
				quantities: { m1: quantity },
			},
		],
	});

	it("rejects a quantity above the Postgres integer range, accepts the limit", () => {
		expect(
			createPreOrderBatchSchema.safeParse(withQuantity(3_000_000_000)).success,
		).toBe(false);
		expect(
			createPreOrderBatchSchema.safeParse(withQuantity(MAX_QUANTITY + 1))
				.success,
		).toBe(false);
		expect(
			createPreOrderBatchSchema.safeParse(withQuantity(MAX_QUANTITY)).success,
		).toBe(true);
	});

	it("rejects fractional quantities", () => {
		expect(createPreOrderBatchSchema.safeParse(withQuantity(1.5)).success).toBe(
			false,
		);
	});

	const ids = (n: number, prefix = "m") =>
		Array.from({ length: n }, (_, i) => `${prefix}${i}`);

	it("accepts a 500-line list sent to a single supplier with every quantity", () => {
		const matches = ids(500);
		const ok = {
			comparisonId: "cmp1",
			groups: [
				{
					supplierId: "sup1",
					selectedMatches: matches,
					quantities: Object.fromEntries(matches.map((id) => [id, 12])),
				},
			],
		};
		expect(createPreOrderBatchSchema.safeParse(ok).success).toBe(true);
	});

	it("accepts a 500-line list split across 50 suppliers", () => {
		const ok = {
			comparisonId: "cmp1",
			groups: Array.from({ length: 50 }, (_, g) => ({
				supplierId: `sup${g}`,
				selectedMatches: ids(10, `g${g}-m`),
			})),
		};
		expect(createPreOrderBatchSchema.safeParse(ok).success).toBe(true);
	});

	it("accepts exactly MAX_ITEMS items and MAX_SUPPLIER_GROUPS groups", () => {
		expect(MAX_ITEMS).toBeGreaterThanOrEqual(5000);
		expect(MAX_SUPPLIER_GROUPS).toBeGreaterThanOrEqual(200);
		expect(
			createPreOrderBatchSchema.safeParse({
				...valid,
				groups: [{ supplierId: "sup1", selectedMatches: ids(MAX_ITEMS) }],
			}).success,
		).toBe(true);
		expect(
			createPreOrderBatchSchema.safeParse({
				...valid,
				groups: Array.from({ length: MAX_SUPPLIER_GROUPS }, (_, g) => ({
					supplierId: `sup${g}`,
					selectedMatches: [`m${g}`],
				})),
			}).success,
		).toBe(true);
	});

	it("rejects more items than MAX_ITEMS, in one group or across groups", () => {
		const oneGroup = {
			...valid,
			groups: [{ supplierId: "sup1", selectedMatches: ids(MAX_ITEMS + 1) }],
		};
		expect(createPreOrderBatchSchema.safeParse(oneGroup).success).toBe(false);

		const half = Math.floor(MAX_ITEMS / 2) + 1;
		const across = {
			...valid,
			groups: [
				{ supplierId: "sup1", selectedMatches: ids(half, "a") },
				{ supplierId: "sup2", selectedMatches: ids(half, "b") },
			],
		};
		expect(createPreOrderBatchSchema.safeParse(across).success).toBe(false);
	});

	it("rejects more supplier groups than MAX_SUPPLIER_GROUPS", () => {
		const bad = {
			...valid,
			groups: Array.from({ length: MAX_SUPPLIER_GROUPS + 1 }, (_, g) => ({
				supplierId: `sup${g}`,
				selectedMatches: [`m${g}`],
			})),
		};
		expect(createPreOrderBatchSchema.safeParse(bad).success).toBe(false);
	});

	it("rejects a quantities map larger than MAX_ITEMS", () => {
		const bad = {
			...valid,
			groups: [
				{
					supplierId: "sup1",
					selectedMatches: ["m1"],
					quantities: Object.fromEntries(
						ids(MAX_ITEMS + 1).map((id) => [id, 1]),
					),
				},
			],
		};
		expect(createPreOrderBatchSchema.safeParse(bad).success).toBe(false);
	});

	it("bounds the buyer notes and the id lengths", () => {
		expect(
			createPreOrderBatchSchema.safeParse({
				...valid,
				notes: "x".repeat(MAX_NOTES),
			}).success,
		).toBe(true);
		expect(
			createPreOrderBatchSchema.safeParse({
				...valid,
				notes: "x".repeat(MAX_NOTES + 1),
			}).success,
		).toBe(false);
		expect(
			createPreOrderBatchSchema.safeParse({
				...valid,
				comparisonId: "c".repeat(MAX_ID_LENGTH + 1),
			}).success,
		).toBe(false);
		expect(
			createPreOrderBatchSchema.safeParse({
				...valid,
				groups: [
					{
						supplierId: "sup1",
						selectedMatches: ["m".repeat(MAX_ID_LENGTH + 1)],
					},
				],
			}).success,
		).toBe(false);
	});
});

describe("createPreOrderSchema", () => {
	it("accepts a single-supplier pre-order", () => {
		const ok = createPreOrderSchema.safeParse({
			comparisonId: "cmp1",
			supplierId: "sup1",
			selectedMatches: ["m1"],
		});
		expect(ok.success).toBe(true);
	});

	it("rejects no selected matches", () => {
		const bad = createPreOrderSchema.safeParse({
			comparisonId: "cmp1",
			supplierId: "sup1",
			selectedMatches: [],
		});
		expect(bad.success).toBe(false);
	});

	it("bounds quantities (positive integers within the Postgres range) and the item count", () => {
		const base = {
			comparisonId: "cmp1",
			supplierId: "sup1",
			selectedMatches: ["m1"],
		};
		for (const quantity of [0, 1.5, MAX_QUANTITY + 1]) {
			expect(
				createPreOrderSchema.safeParse({
					...base,
					quantities: { m1: quantity },
				}).success,
			).toBe(false);
		}
		expect(
			createPreOrderSchema.safeParse({ ...base, quantities: { m1: 3 } })
				.success,
		).toBe(true);
		expect(
			createPreOrderSchema.safeParse({
				...base,
				selectedMatches: Array.from(
					{ length: MAX_ITEMS + 1 },
					(_, i) => `m${i}`,
				),
			}).success,
		).toBe(false);
	});
});

describe("todayInSaoPaulo", () => {
	it("uses the America/Sao_Paulo calendar day, not UTC", () => {
		// 02:30 UTC on the 15th is still the 14th in Sao Paulo (UTC-3).
		expect(todayInSaoPaulo(new Date("2026-12-15T02:30:00Z"))).toBe(
			"2026-12-14",
		);
		expect(todayInSaoPaulo(new Date("2026-12-15T12:00:00Z"))).toBe(
			"2026-12-15",
		);
	});
});

describe("respondPreOrderSchema", () => {
	const schema = makeRespondPreOrderSchema(() => "2026-12-14");
	const confirm = (deliveryForecast: string) => ({
		action: "CONFIRM",
		deliveryForecast,
	});

	it("rejects a forecast in the past", () => {
		expect(schema.safeParse(confirm("2026-12-13")).success).toBe(false);
	});

	it("accepts today and tomorrow", () => {
		expect(schema.safeParse(confirm("2026-12-14")).success).toBe(true);
		expect(schema.safeParse(confirm("2026-12-15")).success).toBe(true);
	});

	it("rejects an impossible calendar date", () => {
		expect(schema.safeParse(confirm("2026-02-30")).success).toBe(false);
	});

	it("rejects a malformed date", () => {
		expect(schema.safeParse(confirm("14/12/2026")).success).toBe(false);
		expect(schema.safeParse({ action: "CONFIRM" }).success).toBe(false);
	});

	it("accepts an optional note and rejects one over 1000 chars", () => {
		expect(
			schema.safeParse({ ...confirm("2026-12-15"), note: "ok" }).success,
		).toBe(true);
		expect(
			schema.safeParse({ ...confirm("2026-12-15"), note: "x".repeat(1001) })
				.success,
		).toBe(false);
	});

	it("accepts a partial answer with per-item reasons", () => {
		const ok = schema.safeParse({
			action: "PARTIAL",
			deliveryForecast: "2026-12-20",
			acceptedItemIds: ["i1"],
			notFulfilled: [{ itemId: "i2", reason: "Sem estoque" }, { itemId: "i3" }],
		});
		expect(ok.success).toBe(true);
	});

	it("rejects a partial answer with no accepted items or no date", () => {
		expect(
			schema.safeParse({
				action: "PARTIAL",
				deliveryForecast: "2026-12-20",
				acceptedItemIds: [],
			}).success,
		).toBe(false);
		expect(
			schema.safeParse({ action: "PARTIAL", acceptedItemIds: ["i1"] }).success,
		).toBe(false);
	});

	it("rejects a notFulfilled reason over 1000 chars", () => {
		expect(
			schema.safeParse({
				action: "PARTIAL",
				deliveryForecast: "2026-12-20",
				acceptedItemIds: ["i1"],
				notFulfilled: [{ itemId: "i2", reason: "x".repeat(1001) }],
			}).success,
		).toBe(false);
	});

	it("requires a non-blank reason to reject, and trims it", () => {
		expect(schema.safeParse({ action: "REJECT", reason: "   " }).success).toBe(
			false,
		);
		expect(schema.safeParse({ action: "REJECT" }).success).toBe(false);
		const ok = schema.safeParse({
			action: "REJECT",
			reason: "  Sem estoque  ",
		});
		expect(ok.success && ok.data).toMatchObject({ reason: "Sem estoque" });
		expect(
			schema.safeParse({ action: "REJECT", reason: "x".repeat(1001) }).success,
		).toBe(false);
	});

	it("rejects an unknown action", () => {
		expect(schema.safeParse({ action: "CANCEL" }).success).toBe(false);
	});

	it("accepts a partial answer for a 500-item Pedido and bounds the item lists", () => {
		const partial = (accepted: number, notFulfilled: number) => ({
			action: "PARTIAL",
			deliveryForecast: "2026-12-20",
			acceptedItemIds: Array.from({ length: accepted }, (_, i) => `a${i}`),
			notFulfilled: Array.from({ length: notFulfilled }, (_, i) => ({
				itemId: `n${i}`,
				reason: "Sem estoque",
			})),
		});
		expect(schema.safeParse(partial(300, 200)).success).toBe(true);
		expect(schema.safeParse(partial(MAX_ITEMS + 1, 1)).success).toBe(false);
		expect(schema.safeParse(partial(1, MAX_ITEMS + 1)).success).toBe(false);
	});
});

describe("cancelPreOrderSchema", () => {
	it("accepts no reason, and trims a provided one", () => {
		expect(cancelPreOrderSchema.safeParse({}).success).toBe(true);
		const ok = cancelPreOrderSchema.safeParse({ reason: " mudei de ideia " });
		expect(ok.success && ok.data.reason).toBe("mudei de ideia");
	});

	it("rejects a reason over 1000 chars", () => {
		expect(
			cancelPreOrderSchema.safeParse({ reason: "x".repeat(1001) }).success,
		).toBe(false);
	});
});

describe("bulkActionSchema", () => {
	const schema = makeBulkActionSchema(() => "2026-12-14");

	it("requires a forecast for APPROVE", () => {
		expect(
			schema.safeParse({ preOrderIds: ["a"], action: "APPROVE" }).success,
		).toBe(false);
	});

	it("accepts APPROVE with a valid forecast", () => {
		expect(
			schema.safeParse({
				preOrderIds: ["a"],
				action: "APPROVE",
				deliveryForecast: "2026-12-15",
			}).success,
		).toBe(true);
	});

	it("rejects APPROVE with a past or impossible forecast", () => {
		for (const d of ["2026-12-13", "2026-02-30"]) {
			expect(
				schema.safeParse({
					preOrderIds: ["a"],
					action: "APPROVE",
					deliveryForecast: d,
				}).success,
			).toBe(false);
		}
	});

	it("requires notes for REJECT", () => {
		expect(
			schema.safeParse({ preOrderIds: ["a"], action: "REJECT" }).success,
		).toBe(false);
		expect(
			schema.safeParse({ preOrderIds: ["a"], action: "REJECT", notes: " " })
				.success,
		).toBe(false);
		expect(
			schema.safeParse({ preOrderIds: ["a"], action: "REJECT", notes: "Sem" })
				.success,
		).toBe(true);
	});

	it("rejects an empty id list", () => {
		expect(
			schema.safeParse({
				preOrderIds: [],
				action: "REJECT",
				notes: "x",
			}).success,
		).toBe(false);
	});

	it("accepts up to MAX_BULK_PRE_ORDERS ids and rejects more", () => {
		const reject = (n: number) => ({
			preOrderIds: Array.from({ length: n }, (_, i) => `po-${i}`),
			action: "REJECT",
			notes: "x",
		});
		expect(schema.safeParse(reject(MAX_BULK_PRE_ORDERS)).success).toBe(true);
		expect(schema.safeParse(reject(MAX_BULK_PRE_ORDERS + 1)).success).toBe(
			false,
		);
		expect(MAX_BULK_PRE_ORDERS).toBe(100);
	});

	it("rejects an oversized id", () => {
		expect(
			schema.safeParse({
				preOrderIds: ["p".repeat(MAX_ID_LENGTH + 1)],
				action: "REJECT",
				notes: "x",
			}).success,
		).toBe(false);
	});
});
