import { parseCellNumber } from "@/lib/services/parsing-utils";

const BRL = new Intl.NumberFormat("pt-BR", {
	style: "currency",
	currency: "BRL",
});

export function formatCurrency(value: number): string {
	return BRL.format(value);
}

/**
 * Shows a spreadsheet price as BRL, read by the importer's own parser so the
 * preview and the stored value agree. Column names, other text and a cell the
 * importer rejects stay as written.
 */
export function formatImportedPrice(value: unknown): string {
	if (typeof value === "number") {
		return Number.isFinite(value) ? formatCurrency(value) : "";
	}
	const text = String(value ?? "").trim();
	if (text === "") return "";
	const amount = parseCellNumber(text);
	return amount === undefined || Number.isNaN(amount)
		? text
		: formatCurrency(amount);
}

/** Renders a percent that may be null (zero-denominator) as an em dash. */
export function formatPct(value: number | null): string {
	return value === null ? "—" : `${value.toLocaleString("pt-BR")}%`;
}
