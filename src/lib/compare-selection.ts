export interface SelectionOffer {
	supplierId: string;
	supplierName: string;
	price: number;
}

export interface SelectionRow {
	id: string;
	/** Quantity written in the buyer's sheet, when any. */
	quantity?: number | null;
	offers: SelectionOffer[];
}

export interface RowSelection {
	included: boolean;
	supplierId: string;
	quantity: number;
}

export type SelectionMap = Record<string, RowSelection>;
export type HiddenSuppliers = ReadonlySet<string>;

function visible(
	offers: SelectionOffer[],
	hidden: HiddenSuppliers,
): SelectionOffer[] {
	return offers.filter((o) => !hidden.has(o.supplierId));
}

/** Lowest visible price; ties go to the first supplier in alphabetical column order. */
export function bestVisibleOffer(
	offers: SelectionOffer[],
	hidden: HiddenSuppliers,
): SelectionOffer | null {
	let best: SelectionOffer | null = null;
	for (const offer of visible(offers, hidden)) {
		if (
			!best ||
			offer.price < best.price ||
			(offer.price === best.price &&
				offer.supplierName.localeCompare(best.supplierName, "pt-BR") < 0)
		) {
			best = offer;
		}
	}
	return best;
}

const TOP_N = 3;

/** The n cheapest visible offers, cheapest first; ties alphabetical. */
export function topOffers(
	offers: SelectionOffer[],
	hidden: HiddenSuppliers,
	n = TOP_N,
): SelectionOffer[] {
	return visible(offers, hidden)
		.sort(
			(a, b) =>
				a.price - b.price ||
				a.supplierName.localeCompare(b.supplierName, "pt-BR"),
		)
		.slice(0, n);
}

function inTop(
	row: SelectionRow,
	supplierId: string,
	hidden: HiddenSuppliers,
): boolean {
	return topOffers(row.offers, hidden).some((o) => o.supplierId === supplierId);
}

function sheetQuantity(row: SelectionRow): number {
	return row.quantity && row.quantity > 0 ? row.quantity : 1;
}

/** Nothing is ticked when the desk opens. */
export function initialSelection(rows: SelectionRow[]): SelectionMap {
	const out: SelectionMap = {};
	for (const row of rows) {
		out[row.id] = {
			included: false,
			supplierId: bestVisibleOffer(row.offers, new Set())?.supplierId ?? "",
			quantity: sheetQuantity(row),
		};
	}
	return out;
}

export function toggleRow(
	sel: SelectionMap,
	row: SelectionRow,
	included: boolean,
	hidden: HiddenSuppliers,
): SelectionMap {
	const current = sel[row.id];
	if (!current) return sel;
	if (!included) return { ...sel, [row.id]: { ...current, included: false } };
	const best = bestVisibleOffer(row.offers, hidden);
	if (!best) return sel;
	return {
		...sel,
		[row.id]: { ...current, included: true, supplierId: best.supplierId },
	};
}

export function chooseOffer(
	sel: SelectionMap,
	rowId: string,
	supplierId: string,
): SelectionMap {
	const current = sel[rowId];
	if (!current) return sel;
	return { ...sel, [rowId]: { ...current, included: true, supplierId } };
}

/** Ticks every row that has a visible offer; rows without one stay as they are. */
export function markAll(
	rows: SelectionRow[],
	hidden: HiddenSuppliers,
	sel: SelectionMap,
): SelectionMap {
	const out: SelectionMap = { ...sel };
	for (const row of rows) {
		const current = out[row.id];
		const best = bestVisibleOffer(row.offers, hidden);
		if (!current || !best) continue;
		out[row.id] = {
			...current,
			included: true,
			supplierId: inTop(row, current.supplierId, hidden)
				? current.supplierId
				: best.supplierId,
		};
	}
	return out;
}

export function unmarkAll(sel: SelectionMap): SelectionMap {
	const out: SelectionMap = {};
	for (const [id, s] of Object.entries(sel))
		out[id] = { ...s, included: false };
	return out;
}

/** After the hidden set changes: re-point rows whose supplier left the top 3 to the new 1st, untick rows left with none. */
export function reconcileHidden(
	sel: SelectionMap,
	rows: SelectionRow[],
	hidden: HiddenSuppliers,
): SelectionMap {
	const out: SelectionMap = { ...sel };
	for (const row of rows) {
		const current = out[row.id];
		if (!current || inTop(row, current.supplierId, hidden)) continue;
		const best = bestVisibleOffer(row.offers, hidden);
		out[row.id] = best
			? { ...current, supplierId: best.supplierId }
			: { ...current, included: false };
	}
	return out;
}

/** Stable: rows without a visible offer move to the end. */
export function sortNoOfferLast<T extends SelectionRow>(
	rows: T[],
	hidden: HiddenSuppliers,
): T[] {
	const withOffer: T[] = [];
	const without: T[] = [];
	for (const row of rows) {
		(bestVisibleOffer(row.offers, hidden) ? withOffer : without).push(row);
	}
	return [...withOffer, ...without];
}

export function offerSummary(
	rows: SelectionRow[],
	hidden: HiddenSuppliers,
): { withOffer: number; withoutOffer: number } {
	let withOffer = 0;
	for (const row of rows) {
		if (bestVisibleOffer(row.offers, hidden)) withOffer += 1;
	}
	return { withOffer, withoutOffer: rows.length - withOffer };
}

export function selectedCount(sel: SelectionMap): number {
	return Object.values(sel).filter((s) => s.included).length;
}
