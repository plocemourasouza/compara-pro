import { describe, expect, it } from "vitest";
import {
	bestVisibleOffer,
	chooseOffer,
	initialSelection,
	markAll,
	offerSummary,
	reconcileHidden,
	type SelectionRow,
	selectedCount,
	sortNoOfferLast,
	toggleRow,
	topOffers,
	unmarkAll,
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

describe("topOffers", () => {
	const five = row("r5", [
		["sD", "Delta", 8],
		["sB", "Bravo", 10],
		["sA", "Alfa", 12],
		["sC", "Charlie", 9],
		["sE", "Echo", 11],
	]);

	it("returns the three cheapest offers, cheapest first", () => {
		expect(topOffers(five.offers, none).map((o) => o.supplierId)).toEqual([
			"sD",
			"sC",
			"sB",
		]);
	});

	it("drops hidden suppliers before ranking, so the next ones move up", () => {
		const out = topOffers(five.offers, new Set(["sD", "sC"]));
		expect(out.map((o) => o.supplierId)).toEqual(["sB", "sE", "sA"]);
	});

	it("returns fewer than n when fewer offers are visible", () => {
		expect(topOffers(r2.offers, none)).toHaveLength(1);
		expect(topOffers(r2.offers, new Set(["sA"]))).toEqual([]);
		expect(topOffers(r3.offers, none)).toEqual([]);
	});

	it("breaks price ties alphabetically and agrees with bestVisibleOffer", () => {
		const tie = row("t", [
			["sZ", "Zulu", 5],
			["sA", "Alfa", 5],
			["sM", "Mike", 5],
		]);
		const out = topOffers(tie.offers, none);
		expect(out.map((o) => o.supplierName)).toEqual(["Alfa", "Mike", "Zulu"]);
		expect(out[0]).toEqual(bestVisibleOffer(tie.offers, none));
	});

	it("honours a custom n", () => {
		expect(topOffers(five.offers, none, 1)).toHaveLength(1);
	});
});

describe("reconcileHidden with top-3", () => {
	const five = row("r5", [
		["sD", "Delta", 8],
		["sB", "Bravo", 10],
		["sA", "Alfa", 12],
		["sC", "Charlie", 9],
		["sE", "Echo", 11],
	]);

	it("falls back to the new 1st when the chosen supplier leaves the top 3", () => {
		const sel = {
			r5: { included: true, supplierId: "sB", quantity: 1 },
		};
		// sB is 3rd of five: still inside the top 3.
		const out = reconcileHidden(sel, [five], none);
		expect(out.r5?.supplierId).toBe("sB"); // still top 3, untouched
		const cheaper = row("r5", [
			["sD", "Delta", 8],
			["sB", "Bravo", 10],
			["sC", "Charlie", 9],
			["sF", "Foxtrot", 7],
		]);
		const out2 = reconcileHidden(sel, [cheaper], none);
		expect(out2.r5?.supplierId).toBe("sF"); // sB is now 4th
		expect(out2.r5?.included).toBe(true);
	});
});
