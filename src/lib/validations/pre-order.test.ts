import { describe, expect, it } from "vitest";
import {
	cancelPreOrderSchema,
	createPreOrderBatchSchema,
	createPreOrderSchema,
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
});
