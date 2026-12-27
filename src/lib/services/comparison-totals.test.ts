import { describe, expect, it } from "vitest";
import { computeBestPriceTotal } from "./comparison-totals";

describe("computeBestPriceTotal", () => {
	it("soma melhor preço × quantidade pedida", () => {
		expect(
			computeBestPriceTotal([
				{ bestPrice: 0.5, quantity: 500 },
				{ bestPrice: 1.25, quantity: 100 },
			]),
		).toBe(375);
	});

	it("quantidade ausente, zero ou negativa conta 1", () => {
		expect(
			computeBestPriceTotal([
				{ bestPrice: 10, quantity: null },
				{ bestPrice: 20, quantity: 0 },
				{ bestPrice: 30, quantity: -4 },
				{ bestPrice: 40, quantity: undefined },
			]),
		).toBe(100);
	});

	it("item sem melhor preço não entra; lista vazia soma 0", () => {
		expect(
			computeBestPriceTotal([
				{ bestPrice: null, quantity: 9 },
				{ bestPrice: undefined, quantity: 9 },
			]),
		).toBe(0);
		expect(computeBestPriceTotal([])).toBe(0);
	});
});
