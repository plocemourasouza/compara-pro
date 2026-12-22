/**
 * Pure parsing / price-math utilities for the file processor.
 * No I/O, no state — safe to unit test in isolation.
 */

export type PriceChangeDirection = "UP" | "DOWN" | "SAME";

/**
 * Optional sign and "R$" around the digits, then an optional unit ("un",
 * "cx."), after whitespace is removed.
 */
const NUMBER_TEXT = /^([-+]?)(?:R\$)?([-+]?)([\d.,]+)(?:\p{L}[\p{L}.]*)?$/iu;

/** "1.234" and "1.234.567": dots that group thousands (pt-BR). */
const THOUSANDS = /^[1-9]\d{0,2}(?:\.\d{3})+$/;

/** Rewrites pt-BR or plain digits as a JS decimal literal, or undefined. */
function plainDecimal(digits: string): string | undefined {
	if (digits.includes(",")) {
		// With a comma, dots group thousands and the comma is the decimal separator.
		const parts = /^([\d.]*),(\d+)$/.exec(digits);
		const whole = parts?.[1] ?? "";
		if (!parts || !(THOUSANDS.test(whole) || /^\d*$/.test(whole))) {
			return undefined;
		}
		return `${whole.replace(/\./g, "") || "0"}.${parts[2]}`;
	}
	if (THOUSANDS.test(digits)) return digits.replace(/\./g, "");
	return /^(?:\d+\.?\d*|\.\d+)$/.test(digits) ? digits : undefined;
}

/**
 * Reads a spreadsheet cell as a number, pt-BR aware ("1.234,56", "R$ 8,90",
 * "10 un"). Returns undefined for a cell with no number in it: empty, a dash,
 * or a note such as "sob consulta". Returns NaN when the cell has digits that
 * cannot be read as one number ("1,234.56", "12,50/kg"), so schema validation
 * rejects the row instead of storing a wrong value.
 */
export function parseCellNumber(value: unknown): number | undefined {
	if (value === null || value === undefined) return undefined;
	// A numeric cell is already a number: the text rules below would re-read
	// 1.234 as one thousand two hundred and thirty-four.
	if (typeof value === "number") {
		return Number.isFinite(value) ? value : Number.NaN;
	}

	const text = String(value).replace(/\s/g, "");
	if (!/\d/.test(text)) return undefined;

	const match = NUMBER_TEXT.exec(text);
	if (!match) return Number.NaN;
	const [, signBefore = "", signAfter = "", digits = ""] = match;
	if (signBefore && signAfter) return Number.NaN;
	const plain = plainDecimal(digits);
	if (plain === undefined) return Number.NaN;

	const num = Number(plain);
	return (signBefore || signAfter) === "-" ? -num : num;
}

/** Parse a loose spreadsheet cell into a number, or undefined when not numeric. */
export function parseNumber(value: unknown): number | undefined {
	const num = parseCellNumber(value);
	return num === undefined || Number.isNaN(num) ? undefined : num;
}

/** Average of positive prices (price falls back to targetPrice). Null when none. */
export function calculateAveragePrice(
	products: { price?: number | null; targetPrice?: number | null }[],
): number | null {
	const prices = products
		.map((p) => p.price || p.targetPrice)
		.filter((price): price is number => price != null && price > 0);

	if (prices.length === 0) {
		return null;
	}

	return prices.reduce((sum, price) => sum + price, 0) / prices.length;
}

/** Direction of change between two averages, within a relative threshold. */
export function priceChangeDirection(
	currentAvg: number,
	previousAvg: number,
	threshold = 0.01,
): PriceChangeDirection {
	const percentChange = (currentAvg - previousAvg) / previousAvg;

	if (percentChange > threshold) return "UP";
	if (percentChange < -threshold) return "DOWN";
	return "SAME";
}
