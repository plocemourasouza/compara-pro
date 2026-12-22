import { describe, expect, it } from "vitest";
import {
	calculateAveragePrice,
	parseCellNumber,
	parseNumber,
	priceChangeDirection,
} from "./parsing-utils";

describe("parseNumber", () => {
	it("returns undefined for empty/null/undefined", () => {
		expect(parseNumber("")).toBeUndefined();
		expect(parseNumber(null)).toBeUndefined();
		expect(parseNumber(undefined)).toBeUndefined();
	});

	it("parses plain numbers", () => {
		expect(parseNumber("42")).toBe(42);
		expect(parseNumber(42)).toBe(42);
		expect(parseNumber("3.5")).toBe(3.5);
	});

	it("parses negative numbers", () => {
		expect(parseNumber("-5")).toBe(-5);
	});

	it("returns undefined for non-numeric", () => {
		expect(parseNumber("abc")).toBeUndefined();
	});

	// Requisito alterado (D-1): o separador decimal do pt-BR é a vírgula. Este
	// teste fixava o comportamento antigo como "[known bug]" (1.234 e 9990).
	it("reads pt-BR thousands/decimal separators", () => {
		expect(parseNumber("R$ 1.234")).toBe(1234);
		expect(parseNumber("99,90")).toBe(99.9);
	});

	it.each<[unknown, number | undefined]>([
		["12,50", 12.5],
		["R$ 8,90", 8.9],
		["R$\u00a08,90", 8.9],
		["1.234,56", 1234.56],
		["1.234.567,89", 1234567.89],
		["1234.56", 1234.56],
		["12.50", 12.5],
		["1.234", 1234],
		["1.234.567", 1234567],
		["0.125", 0.125],
		[12.5, 12.5],
		[1.234, 1.234],
		["2,5", 2.5],
		[" 7 ", 7],
		["-3,10", -3.1],
		["R$ -3,10", -3.1],
		["", undefined],
		["   ", undefined],
		[null, undefined],
		[undefined, undefined],
		["abc", undefined],
		["1,234.56", undefined],
		["1,2,3", undefined],
		["1.2.3", undefined],
		["12,50/kg", undefined],
		// Requisito revisto: a unidade depois do número não invalida o valor.
		["12,50 kg", 12.5],
		["10 un", 10],
		["2 cx.", 2],
		["3 peças", 3],
		["R$ 1.234,56 un", 1234.56],
		[Number.NaN, undefined],
	])("parseNumber(%j) → %j", (input, expected) => {
		expect(parseNumber(input)).toBe(expected);
	});
});

describe("parseCellNumber", () => {
	it("keeps the number of a filled numeric cell", () => {
		expect(parseCellNumber("12,50")).toBe(12.5);
		expect(parseCellNumber(12.5)).toBe(12.5);
		expect(parseCellNumber("-3,10")).toBe(-3.1);
	});

	it("returns undefined for an empty cell", () => {
		expect(parseCellNumber("")).toBeUndefined();
		expect(parseCellNumber("  ")).toBeUndefined();
		expect(parseCellNumber(null)).toBeUndefined();
		expect(parseCellNumber(undefined)).toBeUndefined();
	});

	it("treats a dash placeholder as an empty cell", () => {
		expect(parseCellNumber("-")).toBeUndefined();
		expect(parseCellNumber("R$ -")).toBeUndefined();
	});

	it("returns NaN for digits that cannot be read as one number, so validation rejects the row", () => {
		expect(parseCellNumber("1,234.56")).toBeNaN();
		expect(parseCellNumber("12,50/kg")).toBeNaN();
		expect(parseCellNumber("2x10")).toBeNaN();
		expect(parseCellNumber("10%")).toBeNaN();
		expect(parseCellNumber("cx c/ 12")).toBeNaN();
		expect(parseCellNumber(Number.POSITIVE_INFINITY)).toBeNaN();
	});

	// Requisito revisto: uma anotação sem dígitos não é um número errado; o
	// campo opcional fica vazio, como antes do D-1.
	it("treats a note without digits as an empty cell", () => {
		expect(parseCellNumber("abc")).toBeUndefined();
		expect(parseCellNumber("sob consulta")).toBeUndefined();
		expect(parseCellNumber("N/D")).toBeUndefined();
		expect(parseCellNumber(true)).toBeUndefined();
	});

	it("reads a number followed by its unit", () => {
		expect(parseCellNumber("10 un")).toBe(10);
		expect(parseCellNumber("2,5 kg")).toBe(2.5);
		expect(parseCellNumber("1.234 cx")).toBe(1234);
		expect(parseCellNumber("-3 un")).toBe(-3);
	});
});

describe("calculateAveragePrice", () => {
	it("returns null for an empty list", () => {
		expect(calculateAveragePrice([])).toBeNull();
	});

	it("averages positive prices", () => {
		expect(calculateAveragePrice([{ price: 10 }, { price: 20 }])).toBe(15);
	});

	it("falls back to targetPrice when price is missing", () => {
		expect(calculateAveragePrice([{ targetPrice: 8 }, { price: 12 }])).toBe(10);
	});

	it("ignores non-positive and null prices", () => {
		expect(
			calculateAveragePrice([{ price: 0 }, { price: -5 }, { price: 10 }]),
		).toBe(10);
	});

	it("returns null when no valid price exists", () => {
		expect(calculateAveragePrice([{ price: 0 }, { price: null }])).toBeNull();
	});
});

describe("priceChangeDirection", () => {
	it("UP when increase exceeds threshold", () => {
		expect(priceChangeDirection(110, 100)).toBe("UP");
	});

	it("DOWN when decrease exceeds threshold", () => {
		expect(priceChangeDirection(90, 100)).toBe("DOWN");
	});

	it("SAME within the default 1% threshold", () => {
		expect(priceChangeDirection(100.5, 100)).toBe("SAME");
	});

	it("respects a custom threshold", () => {
		expect(priceChangeDirection(105, 100, 0.1)).toBe("SAME");
	});
});
