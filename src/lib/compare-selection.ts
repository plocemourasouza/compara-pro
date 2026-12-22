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
	/**
	 * Who put `supplierId` there. `true`: the desk did (ticking the row, "Marcar
	 * todos", a filter fallback), so the row keeps following the row winner.
	 * `false`: the buyer clicked that price, so it stays while it can be seen.
	 * Absent: opening default of a row that was never ticked.
	 */
	auto?: boolean;
}

export type SelectionMap = Record<string, RowSelection>;
export type HiddenSuppliers = ReadonlySet<string>;
/** Suppliers that have a drawn column when the columns are capped. */
export type ShownSuppliers = ReadonlySet<string>;

function visible(
	offers: SelectionOffer[],
	hidden: HiddenSuppliers,
): SelectionOffer[] {
	return offers.filter((o) => !hidden.has(o.supplierId));
}

function beats(
	offer: SelectionOffer,
	best: SelectionOffer,
	prefer?: ShownSuppliers,
): boolean {
	if (offer.price !== best.price) return offer.price < best.price;
	if (prefer && prefer.has(offer.supplierId) !== prefer.has(best.supplierId))
		return prefer.has(offer.supplierId);
	return offer.supplierName.localeCompare(best.supplierName, "pt-BR") < 0;
}

/**
 * Lowest visible price. On a price tie a supplier with a drawn column (`prefer`)
 * comes before one without, then the first in alphabetical order.
 */
export function bestVisibleOffer(
	offers: SelectionOffer[],
	hidden: HiddenSuppliers,
	prefer?: ShownSuppliers,
): SelectionOffer | null {
	let best: SelectionOffer | null = null;
	for (const offer of visible(offers, hidden)) {
		if (!best || beats(offer, best, prefer)) best = offer;
	}
	return best;
}

export const MAX_COLUMNS = 3;

export interface SupplierColumn {
	id: string;
	name: string;
}

/**
 * Supplier columns to display: every visible supplier, or, when more than `max`
 * are visible, the `max` that win the most rows (lowest price among visible
 * suppliers; ties alphabetical). Result is alphabetical by name.
 */
export function visibleColumns(
	rows: SelectionRow[],
	hidden: HiddenSuppliers,
	max = MAX_COLUMNS,
): SupplierColumn[] {
	const names = new Map<string, string>();
	const wins = new Map<string, number>();
	for (const row of rows) {
		for (const offer of visible(row.offers, hidden)) {
			names.set(offer.supplierId, offer.supplierName);
		}
		const best = bestVisibleOffer(row.offers, hidden);
		if (best) wins.set(best.supplierId, (wins.get(best.supplierId) ?? 0) + 1);
	}
	const byName = (a: SupplierColumn, b: SupplierColumn) =>
		a.name.localeCompare(b.name, "pt-BR");
	const all = [...names].map(([id, name]) => ({ id, name }));
	if (all.length <= max) return all.sort(byName);
	return all
		.sort(
			(a, b) => (wins.get(b.id) ?? 0) - (wins.get(a.id) ?? 0) || byName(a, b),
		)
		.slice(0, max)
		.sort(byName);
}

/**
 * Whether the buyer can see `supplierId` on the row: the supplier is enabled in
 * the chips and, when the columns are capped (`shown`), it either has a drawn
 * column or is the row winner (named in the "Melhor oferta" column).
 */
function selectable(
	row: SelectionRow,
	supplierId: string,
	hidden: HiddenSuppliers,
	shown?: ShownSuppliers,
): boolean {
	if (!visible(row.offers, hidden).some((o) => o.supplierId === supplierId))
		return false;
	if (!shown || shown.has(supplierId)) return true;
	return bestVisibleOffer(row.offers, hidden, shown)?.supplierId === supplierId;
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
	shown?: ShownSuppliers,
): SelectionMap {
	const current = sel[row.id];
	if (!current) return sel;
	if (!included) return { ...sel, [row.id]: { ...current, included: false } };
	const best = bestVisibleOffer(row.offers, hidden, shown);
	if (!best) return sel;
	return {
		...sel,
		[row.id]: {
			...current,
			included: true,
			supplierId: best.supplierId,
			auto: true,
		},
	};
}

export function chooseOffer(
	sel: SelectionMap,
	rowId: string,
	supplierId: string,
): SelectionMap {
	const current = sel[rowId];
	if (!current) return sel;
	return {
		...sel,
		[rowId]: { ...current, included: true, supplierId, auto: false },
	};
}

/**
 * Ticks every row that has a visible offer, at the row winner; rows without one
 * stay as they are. Only a supplier the buyer clicked and can still see is kept.
 */
export function markAll(
	rows: SelectionRow[],
	hidden: HiddenSuppliers,
	sel: SelectionMap,
	shown?: ShownSuppliers,
): SelectionMap {
	const out: SelectionMap = { ...sel };
	for (const row of rows) {
		const current = out[row.id];
		const best = bestVisibleOffer(row.offers, hidden, shown);
		if (!current || !best) continue;
		const clicked =
			current.auto === false &&
			selectable(row, current.supplierId, hidden, shown);
		out[row.id] = clicked
			? { ...current, included: true }
			: {
					...current,
					included: true,
					supplierId: best.supplierId,
					auto: true,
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

/**
 * After the enabled suppliers or the drawn columns change: ticked rows the desk
 * assigned (`auto`) follow the row winner, so a supplier that comes back takes
 * its rows back; a supplier the buyer clicked stays while it can be seen and
 * falls back to the winner otherwise. Rows left with no offer are unticked.
 * Unticked rows are left alone (ticking always starts from the winner).
 */
export function reconcileHidden(
	sel: SelectionMap,
	rows: SelectionRow[],
	hidden: HiddenSuppliers,
	shown?: ShownSuppliers,
): SelectionMap {
	const out: SelectionMap = { ...sel };
	for (const row of rows) {
		const current = out[row.id];
		if (!current?.included) continue;
		if (
			current.auto !== true &&
			selectable(row, current.supplierId, hidden, shown)
		)
			continue;
		const best = bestVisibleOffer(row.offers, hidden, shown);
		out[row.id] = best
			? { ...current, supplierId: best.supplierId, auto: true }
			: { ...current, included: false };
	}
	return out;
}

/**
 * Selection for a reloaded comparison: rows that still exist keep their tick,
 * quantity and supplier. A row whose supplier no longer offers it (or that had
 * none) takes the best offer, unticked.
 */
export function mergeSelection(
	prev: SelectionMap,
	rows: SelectionRow[],
): SelectionMap {
	const out = initialSelection(rows);
	for (const row of rows) {
		const before = prev[row.id];
		const fresh = out[row.id];
		if (!before || !fresh) continue;
		const kept = row.offers.some((o) => o.supplierId === before.supplierId);
		out[row.id] = kept ? before : { ...fresh, quantity: before.quantity };
	}
	return out;
}

/** Lowest visible price of each row times its quantity on the desk. */
export function bestOfferTotal(
	rows: SelectionRow[],
	hidden: HiddenSuppliers,
	sel: SelectionMap,
): number {
	let total = 0;
	for (const row of rows) {
		const best = bestVisibleOffer(row.offers, hidden);
		if (best)
			total += best.price * (sel[row.id]?.quantity ?? sheetQuantity(row));
	}
	return total;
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
