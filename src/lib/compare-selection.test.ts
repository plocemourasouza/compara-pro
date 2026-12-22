import { describe, expect, it } from "vitest";
import {
	bestOfferTotal,
	bestVisibleOffer,
	chooseOffer,
	initialSelection,
	markAll,
	mergeSelection,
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

	it("breaks a tie in favour of a drawn column before the alphabetical rule", () => {
		const tie = row("t", [
			["sD", "Delta", 3],
			["sG", "Gama", 3],
			["sZ", "Zulu", 3],
		]);
		expect(bestVisibleOffer(tie.offers, none)?.supplierId).toBe("sD");
		expect(
			bestVisibleOffer(tie.offers, none, new Set(["sG"]))?.supplierId,
		).toBe("sG");
		// Two drawn columns tied: alphabetical among them.
		expect(
			bestVisibleOffer(tie.offers, none, new Set(["sZ", "sG"]))?.supplierId,
		).toBe("sG");
	});

	it("a lower price without a drawn column still wins", () => {
		const r = row("r", [
			["sD", "Delta", 2],
			["sG", "Gama", 3],
		]);
		expect(bestVisibleOffer(r.offers, none, new Set(["sG"]))?.supplierId).toBe(
			"sD",
		);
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

	it("leaves unticked rows alone: hide -> show -> markAll ticks the best offer", () => {
		let sel = initialSelection([r1]);
		sel = reconcileHidden(sel, [r1], new Set(["sC"]));
		expect(sel.r1).toMatchObject({ included: false, supplierId: "sC" });
		sel = reconcileHidden(sel, [r1], none);
		sel = markAll([r1], none, sel);
		expect(sel.r1).toMatchObject({ included: true, supplierId: "sC" });
	});
});

describe("mergeSelection", () => {
	it("keeps ticks, quantities and chosen suppliers of rows that still exist", () => {
		let prev = chooseOffer(initialSelection([r1, r2]), "r1", "sA");
		prev = { ...prev, r1: { included: true, supplierId: "sA", quantity: 7 } };
		const out = mergeSelection(prev, [r1, r2]);
		expect(out.r1).toEqual({ included: true, supplierId: "sA", quantity: 7 });
		expect(out.r2).toEqual({ included: false, supplierId: "sA", quantity: 4 });
	});

	it("gives a newly matched row the best offer, unticked", () => {
		const before = row("n", []);
		const after = row("n", [
			["sB", "Bravo", 3],
			["sA", "Alfa", 2],
		]);
		const out = mergeSelection(initialSelection([before]), [after]);
		expect(out.n).toEqual({ included: false, supplierId: "sA", quantity: 1 });
	});

	it("unticks a row whose chosen supplier no longer offers it", () => {
		const prev = { r2: { included: true, supplierId: "sZ", quantity: 9 } };
		const out = mergeSelection(prev, [r2]);
		expect(out.r2).toEqual({ included: false, supplierId: "sA", quantity: 9 });
	});

	it("drops rows that left the comparison and adds new ones", () => {
		const out = mergeSelection(initialSelection([r1]), [r2]);
		expect(Object.keys(out)).toEqual(["r2"]);
	});
});

describe("bestOfferTotal", () => {
	it("sums the lowest price of each row times its quantity", () => {
		// r1: 9 x 1, r2: 5 x 4, r3: no offer.
		const sel = initialSelection([r1, r2, r3]);
		expect(bestOfferTotal([r1, r2, r3], none, sel)).toBe(29);
	});

	it("follows the quantity edited on the desk and the enabled suppliers", () => {
		const sel = {
			...initialSelection([r1, r2]),
			r1: { included: false, supplierId: "sC", quantity: 3 },
		};
		// r1: 9 x 3, r2: 5 x 4.
		expect(bestOfferTotal([r1, r2], none, sel)).toBe(47);
		// Without Charlie r1 goes to Bravo (10 x 3).
		expect(bestOfferTotal([r1, r2], new Set(["sC"]), sel)).toBe(50);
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

describe("column cap does not change the row winner", () => {
	// Alfa, Bravo, Charlie and Delta win 2 rows each: Delta is cut alphabetically.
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
	const only = row("only", [["sD", "Delta", 4]]);
	const rows = [
		a,
		{ ...a, id: "a2" },
		b,
		{ ...b, id: "b2" },
		c,
		{ ...c, id: "c2" },
		d,
		only,
	];
	const shown = new Set(visibleColumns(rows, none).map((col) => col.id));

	it("draws 3 columns but ranks every enabled supplier", () => {
		expect([...shown]).toEqual(["sA", "sB", "sC"]);
		const sel = markAll(rows, none, initialSelection(rows), shown);
		expect(sel.d).toMatchObject({ included: true, supplierId: "sD" });
		expect(sel.only).toMatchObject({ included: true, supplierId: "sD" });
		expect(offerSummary(rows, none)).toEqual({ withOffer: 8, withoutOffer: 0 });
	});

	it("keeps a ticked row at the capped-out supplier when it is the row winner", () => {
		let sel = chooseOffer(initialSelection(rows), "d", "sD");
		sel = reconcileHidden(sel, rows, none, shown);
		expect(sel.d).toMatchObject({ included: true, supplierId: "sD" });
	});

	it("re-points a ticked row whose supplier is neither drawn nor the winner", () => {
		let sel = chooseOffer(initialSelection(rows), "a", "sD");
		sel = reconcileHidden(sel, rows, none, shown);
		expect(sel.a).toMatchObject({ included: true, supplierId: "sA" });
	});

	it("markAll drops a stored supplier that is neither drawn nor the winner", () => {
		const stored = {
			...initialSelection(rows),
			a: { included: false, supplierId: "sD", quantity: 1 },
		};
		expect(markAll(rows, none, stored, shown).a).toMatchObject({
			included: true,
			supplierId: "sA",
		});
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

describe("ticked rows follow the winner unless the buyer picked the supplier", () => {
	it("markAll -> hide the winner -> show it again leaves the row at the winner", () => {
		let sel = markAll([r1], none, initialSelection([r1]));
		sel = reconcileHidden(sel, [r1], new Set(["sC"]));
		expect(sel.r1).toMatchObject({ included: true, supplierId: "sB" });
		sel = reconcileHidden(sel, [r1], none);
		expect(sel.r1).toMatchObject({ included: true, supplierId: "sC" });
	});

	it("ticking the row -> hide the winner -> show it again returns to the winner", () => {
		let sel = toggleRow(initialSelection([r1]), r1, true, none);
		sel = reconcileHidden(sel, [r1], new Set(["sC"]));
		sel = reconcileHidden(sel, [r1], none);
		expect(sel.r1).toMatchObject({ included: true, supplierId: "sC" });
	});

	it("unmarkAll -> markAll after hide/show ticks the best offer again", () => {
		let sel = markAll([r1], none, initialSelection([r1]));
		sel = reconcileHidden(sel, [r1], new Set(["sC"]));
		sel = reconcileHidden(sel, [r1], none);
		sel = markAll([r1], none, unmarkAll(sel));
		expect(sel.r1).toMatchObject({ included: true, supplierId: "sC" });
	});

	it("unmarkAll while the winner is hidden does not stick to the next supplier", () => {
		let sel = markAll([r1], none, initialSelection([r1]));
		sel = unmarkAll(reconcileHidden(sel, [r1], new Set(["sC"])));
		sel = markAll([r1], none, reconcileHidden(sel, [r1], none));
		expect(sel.r1).toMatchObject({ included: true, supplierId: "sC" });
	});

	it("a supplier the buyer clicked survives hiding and showing another one", () => {
		let sel = chooseOffer(initialSelection([r1]), "r1", "sA");
		sel = reconcileHidden(sel, [r1], new Set(["sC"]));
		sel = reconcileHidden(sel, [r1], none);
		expect(sel.r1).toMatchObject({ included: true, supplierId: "sA" });
	});

	it("a clicked supplier that gets hidden falls back to the winner and follows it", () => {
		let sel = chooseOffer(initialSelection([r1]), "r1", "sA");
		sel = reconcileHidden(sel, [r1], new Set(["sA", "sC"]));
		expect(sel.r1).toMatchObject({ included: true, supplierId: "sB" });
		sel = reconcileHidden(sel, [r1], none);
		expect(sel.r1).toMatchObject({ included: true, supplierId: "sC" });
	});
});

describe("price tie between a drawn column and a capped-out supplier", () => {
	// Columns are Alfa, Bravo and Gama; Delta is enabled but has no column.
	const shown = new Set(["sA", "sB", "sG"]);
	const tie = row("tie", [
		["sD", "Delta", 3],
		["sG", "Gama", 3],
		["sA", "Alfa", 4],
	]);

	it("ticking the row selects the drawn column", () => {
		const sel = toggleRow(initialSelection([tie]), tie, true, none, shown);
		expect(sel.tie).toMatchObject({ included: true, supplierId: "sG" });
	});

	it("markAll selects the drawn column", () => {
		const sel = markAll([tie], none, initialSelection([tie]), shown);
		expect(sel.tie).toMatchObject({ included: true, supplierId: "sG" });
	});

	it("reconcileHidden moves a ticked row off the capped-out supplier", () => {
		const sel = toggleRow(initialSelection([tie]), tie, true, none);
		expect(sel.tie?.supplierId).toBe("sD");
		const out = reconcileHidden(sel, [tie], none, shown);
		expect(out.tie).toMatchObject({ included: true, supplierId: "sG" });
	});

	it("keeps a clicked drawn column that ties with the capped-out supplier", () => {
		const sel = chooseOffer(initialSelection([tie]), "tie", "sG");
		const out = reconcileHidden(sel, [tie], none, shown);
		expect(out.tie).toMatchObject({ included: true, supplierId: "sG" });
	});
});
