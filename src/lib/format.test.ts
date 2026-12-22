import { describe, expect, it } from "vitest";
import { formatImportedPrice } from "./format";

describe("formatImportedPrice", () => {
	it("formats a raw spreadsheet number as reais", () => {
		expect(formatImportedPrice(26)).toBe("R$\u00a026,00");
		expect(formatImportedPrice(100)).toBe("R$\u00a0100,00");
	});

	it("formats a pt-BR amount written in the cell", () => {
		expect(formatImportedPrice("12,50")).toBe("R$\u00a012,50");
		expect(formatImportedPrice("1.234,56")).toBe("R$\u00a01.234,56");
	});

	it("reads the amount as the importer stores it", () => {
		// Ponto sozinho agrupa milhares em pt-BR: o importador grava 1234.
		expect(formatImportedPrice("1.234")).toBe("R$\u00a01.234,00");
		expect(formatImportedPrice("R$ 1.234")).toBe("R$\u00a01.234,00");
		expect(formatImportedPrice("10.50")).toBe("R$\u00a010,50");
		expect(formatImportedPrice("8,90 un")).toBe("R$\u00a08,90");
	});

	it("keeps as written a cell the importer rejects", () => {
		expect(formatImportedPrice("1,234.56")).toBe("1,234.56");
		expect(formatImportedPrice("12,50/kg")).toBe("12,50/kg");
	});

	it("leaves column names and product text untouched", () => {
		expect(formatImportedPrice("Preço")).toBe("Preço");
		expect(formatImportedPrice("137 (coluna 4)")).toBe("137 (coluna 4)");
		expect(formatImportedPrice("")).toBe("");
	});
});
