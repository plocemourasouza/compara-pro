/** One matched item of a comparison, as needed to total it. */
export interface PricedRequest {
	bestPrice: number | null | undefined;
	quantity: number | null | undefined;
}

/**
 * Comparison total: best unit price × requested quantity, where a missing or
 * non-positive quantity counts as 1 and an item without a best price adds nothing.
 * Same rule as the screen's "Valor Total" and the bestPriceTotal backfill.
 */
export function computeBestPriceTotal(items: readonly PricedRequest[]): number {
	return items.reduce((sum, { bestPrice, quantity }) => {
		const units = quantity && quantity > 0 ? quantity : 1;
		return sum + (bestPrice ?? 0) * units;
	}, 0);
}
