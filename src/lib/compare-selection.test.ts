import { describe, expect, it } from "vitest";
import {
	bestVisibleOffer,
	chooseOffer,
	displayHidden,
	initialSelection,
	markAll,
	offerSummary,
	reconcileHidden,
	type SelectionRow,
	selectedCount,
	sortNoOfferLast,
	toggleRow,
	unmarkAll,
	visibleColumns,
} from "./compare-selection";

const none = new Set<string>();

function row(
	id: string,
	offers: Array<[string, string, number]>,
	quantity?: number | null,
): SelectionRow {
	return {
		id,
		quantity,
		offers: offers.map(([supplierId, supplierName, price]) => ({
			supplierId,
			supplierName,
			price,
		})),
	};
}

const r1 = row("r1", [
	["sB", "Bravo", 10],
	["sA", "Alfa", 12],
	["sC", "Charlie", 9],
]);
const r2 = row("r2", [["sA", "Alfa", 5]], 4);
const r3 = row("r3", []);

describe("bestVisibleOffer", () => {
	it("returns the lowest price", () => {
		expect(bestVisibleOffer(r1.offers, none)?.supplierId).toBe("sC");
	});

	it("breaks a tie by alphabetical supplier name", () => {
		const tie = row("t", [
			["sB", "Bravo", 7],
			["sA", "Alfa", 7],
		]);
		expect(bestVisibleOffer(tie.offers, none)?.supplierId).toBe("sA");
	});

	it("ignores hidden suppliers", () => {
		expect(bestVisibleOffer(r1.offers, new Set(["sC"]))?.supplierId).toBe("sB");
	});

	it("returns null when every supplier is hidden or there are no offers", () => {
		expect(bestVisibleOffer(r1.offers, new Set(["sA", "sB", "sC"]))).toBeNull();
		expect(bestVisibleOffer(r3.offers, none)).toBeNull();
	});
});

describe("initialSelection", () => {
	it("leaves every row unticked and defaults the quantity", () => {
		const sel = initialSelection([r1, r2, r3]);
		expect(selectedCount(sel)).toBe(0);
		expect(sel.r1?.quantity).toBe(1);
		expect(sel.r2?.quantity).toBe(4);
		expect(sel.r3?.quantity).toBe(1);
	});

	it("treats a non-positive sheet quantity as 1", () => {
		expect(initialSelection([row("z", [], 0)]).z?.quantity).toBe(1);
	});
});

describe("toggleRow", () => {
	it("ticks the row at the best visible offer", () => {
		const sel = toggleRow(initialSelection([r1]), r1, true, new Set(["sC"]));
		expect(sel.r1).toMatchObject({ included: true, supplierId: "sB" });
	});

	it("does not tick a row whose suppliers are all hidden", () => {
		const sel = toggleRow(
			initialSelection([r1]),
			r1,
			true,
			new Set(["sA", "sB", "sC"]),
		);
		expect(sel.r1?.included).toBe(false);
	});

	it("unticks without losing the quantity", () => {
		let sel = initialSelection([r2]);
		sel = toggleRow(sel, r2, true, none);
		sel = toggleRow(sel, r2, false, none);
		expect(sel.r2).toMatchObject({ included: false, quantity: 4 });
	});

	it("does not mutate the input", () => {
		const sel = initialSelection([r1]);
		toggleRow(sel, r1, true, none);
		expect(sel.r1?.included).toBe(false);
	});
});

describe("chooseOffer", () => {
	it("selects a higher-priced supplier and ticks the row", () => {
		const sel = chooseOffer(initialSelection([r1]), "r1", "sA");
		expect(sel.r1).toMatchObject({ included: true, supplierId: "sA" });
	});
});

describe("markAll / unmarkAll", () => {
	it("ticks only rows with a visible offer", () => {
		const sel = markAll([r1, r2, r3], none, initialSelection([r1, r2, r3]));
		expect(sel.r1?.included).toBe(true);
		expect(sel.r2?.included).toBe(true);
		expect(sel.r3?.included).toBe(false);
		expect(selectedCount(sel)).toBe(2);
	});

	it("skips rows whose offers are all hidden", () => {
		const sel = markAll([r2], new Set(["sA"]), initialSelection([r2]));
		expect(selectedCount(sel)).toBe(0);
	});

	it("keeps a previously chosen supplier that is still visible", () => {
		const chosen = chooseOffer(initialSelection([r1]), "r1", "sA");
		const unticked = toggleRow(chosen, r1, false, none);
		const sel = markAll([r1], none, unticked);
		expect(sel.r1?.supplierId).toBe("sA");
	});

	it("unmarkAll clears every tick", () => {
		const all = markAll([r1, r2], none, initialSelection([r1, r2]));
		expect(selectedCount(unmarkAll(all))).toBe(0);
	});
});

describe("reconcileHidden", () => {
	it("moves a ticked row to the next best visible supplier", () => {
		const sel = toggleRow(initialSelection([r1]), r1, true, none);
		const out = reconcileHidden(sel, [r1], new Set(["sC"]));
		expect(out.r1).toMatchObject({ included: true, supplierId: "sB" });
	});

	it("unticks a row when its chosen supplier was the only visible one", () => {
		const sel = toggleRow(initialSelection([r2]), r2, true, none);
		const out = reconcileHidden(sel, [r2], new Set(["sA"]));
		expect(out.r2?.included).toBe(false);
	});

	it("leaves rows with visible choices untouched", () => {
		const sel = chooseOffer(initialSelection([r1]), "r1", "sA");
		const out = reconcileHidden(sel, [r1], new Set(["sC"]));
		expect(out.r1).toMatchObject({ included: true, supplierId: "sA" });
	});
});

describe("sortNoOfferLast", () => {
	it("moves rows without a visible offer last, keeping the order otherwise", () => {
		const a = row("a", []);
		const b = row("b", [["s1", "S1", 1]]);
		const c = row("c", [["s2", "S2", 1]]);
		const d = row("d", []);
		expect(sortNoOfferLast([a, b, c, d], none).map((r) => r.id)).toEqual([
			"b",
			"c",
			"a",
			"d",
		]);
		expect(sortNoOfferLast([b, c], new Set(["s1"])).map((r) => r.id)).toEqual([
			"c",
			"b",
		]);
	});
});

describe("offerSummary", () => {
	it("counts rows with and without a visible offer", () => {
		expect(offerSummary([r1, r2, r3], none)).toEqual({
			withOffer: 2,
			withoutOffer: 1,
		});
		expect(offerSummary([r1, r2, r3], new Set(["sA"]))).toEqual({
			withOffer: 1,
			withoutOffer: 2,
		});
	});
});

describe("visibleColumns", () => {
	// Alfa wins p1,p2; Bravo wins p3; Charlie wins p4; Delta never wins.
	const p1 = row("p1", [
		["sA", "Alfa", 1],
		["sB", "Bravo", 2],
		["sD", "Delta", 3],
	]);
	const p2 = row("p2", [
		["sA", "Alfa", 1],
		["sC", "Charlie", 2],
		["sD", "Delta", 3],
	]);
	const p3 = row("p3", [
		["sA", "Alfa", 5],
		["sB", "Bravo", 2],
		["sD", "Delta", 3],
	]);
	const p4 = row("p4", [
		["sA", "Alfa", 5],
		["sC", "Charlie", 2],
		["sD", "Delta", 3],
	]);
	const rows = [p1, p2, p3, p4];

	it("returns every visible supplier, alphabetical, when at most max", () => {
		expect(visibleColumns([p1], none).map((c) => c.name)).toEqual([
			"Alfa",
			"Bravo",
			"Delta",
		]);
	});

	it("caps at 3 keeping the suppliers that win the most rows", () => {
		expect(visibleColumns(rows, none).map((c) => c.id)).toEqual([
			"sA",
			"sB",
			"sC",
		]);
	});

	it("breaks win-count ties alphabetically", () => {
		// Bravo and Charlie win 1 each; with a 4th winner Delta (1) tie -> alphabetical cut.
		const q1 = row("q1", [
			["sA", "Alfa", 1],
			["sB", "Bravo", 2],
		]);
		const q2 = row("q2", [
			["sB", "Bravo", 1],
			["sC", "Charlie", 2],
		]);
		const q3 = row("q3", [
			["sC", "Charlie", 1],
			["sD", "Delta", 2],
		]);
		const q4 = row("q4", [
			["sD", "Delta", 1],
			["sA", "Alfa", 2],
		]);
		expect(visibleColumns([q1, q2, q3, q4], none).map((c) => c.id)).toEqual([
			"sA",
			"sB",
			"sC",
		]);
	});

	it("hiding a supplier recomputes winners and swaps another column in", () => {
		const out = visibleColumns(rows, new Set(["sA"]));
		// Without Alfa: Bravo wins p1,p3; Charlie p2,p4; Delta none.
		expect(out.map((c) => c.id)).toEqual(["sB", "sC", "sD"]);
	});

	it("returns [] when nothing is visible", () => {
		expect(visibleColumns(rows, new Set(["sA", "sB", "sC", "sD"]))).toEqual([]);
	});
});

describe("displayHidden", () => {
	it("adds capped-out suppliers so the winner is picked among displayed columns", () => {
		const p = row("p", [
			["sA", "Alfa", 9],
			["sB", "Bravo", 8],
			["sC", "Charlie", 7],
			["sD", "Delta", 1],
		]);
		const only = row("o", [
			["sD", "Delta", 1],
			["sA", "Alfa", 2],
		]);
		const eff = displayHidden([p, only, only], none);
		expect(eff.has("sD")).toBe(false);
		expect(eff.size).toBe(1);
		expect(bestVisibleOffer(p.offers, eff)?.supplierId).toBe("sD");
	});

	it("a selection on a capped-out supplier falls back to the row winner", () => {
		const a = row("a", [
			["sA", "Alfa", 1],
			["sB", "Bravo", 3],
			["sD", "Delta", 2],
		]);
		const b = row("b", [
			["sB", "Bravo", 1],
			["sC", "Charlie", 3],
			["sD", "Delta", 2],
		]);
		const c = row("c", [
			["sC", "Charlie", 1],
			["sA", "Alfa", 3],
			["sD", "Delta", 2],
		]);
		const d = row("d", [
			["sD", "Delta", 1],
			["sA", "Alfa", 3],
		]);
		const rows = [a, b, c, d];
		// Alfa, Bravo, Charlie, Delta win 1 each: Delta is cut alphabetically.
		const eff = displayHidden(rows, none);
		expect(eff.has("sD")).toBe(true);
		let sel = chooseOffer(initialSelection([d]), "d", "sD");
		sel = reconcileHidden(sel, [d], eff);
		expect(sel.d?.supplierId).toBe("sA");
	});
});

describe("reconcileHidden over displayed columns", () => {
	it("keeps a chosen non-winner that is still displayed", () => {
		const r = row("r", [
			["sA", "Alfa", 5],
			["sB", "Bravo", 9],
		]);
		const sel = { r: { included: true, supplierId: "sB", quantity: 1 } };
		expect(reconcileHidden(sel, [r], none).r?.supplierId).toBe("sB");
	});

	it("falls back to the winner when the chosen supplier is hidden", () => {
		const r = row("r", [
			["sA", "Alfa", 5],
			["sB", "Bravo", 9],
			["sC", "Charlie", 7],
		]);
		const sel = { r: { included: true, supplierId: "sB", quantity: 1 } };
		const out = reconcileHidden(sel, [r], new Set(["sB"]));
		expect(out.r?.supplierId).toBe("sA");
		expect(out.r?.included).toBe(true);
	});
});
