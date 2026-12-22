import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { buildRows, decodeCsvText, readClientRow } from "@/lib/file-mapping";
import { parseNumber } from "@/lib/services/parsing-utils";
import { templateCsv } from "./template-csv";

/** Lê o modelo como o importador lê um CSV enviado. */
function importedRows(csv: string): Record<string, unknown>[] {
	const text = decodeCsvText(new TextEncoder().encode(csv));
	const workbook = XLSX.read(text, { type: "string", raw: true });
	const sheet = workbook.Sheets[workbook.SheetNames[0] ?? ""];
	if (!sheet) throw new Error("sem planilha");
	const aoa = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
		header: 1,
		defval: "",
	});
	return buildRows(aoa).rows;
}

describe("templateCsv", () => {
	it("separa o cabeçalho e o exemplo em linhas", () => {
		const lines = templateCsv("CLIENT_REQUIREMENTS").split("\r\n");

		expect(lines).toHaveLength(2);
		expect(lines[0]).toBe(
			"\uFEFFSKU;Código;Nome;Descrição;Categoria;Unidade;Preço Alvo;Quantidade",
		);
		expect(lines[1]).toBe(
			"PROD001;ABC123;Produto Necessário;Descrição da necessidade;Categoria A;UN;10,00;100",
		);
	});

	it("comprador: o modelo baixado é importado como uma linha válida", () => {
		const rows = importedRows(templateCsv("CLIENT_REQUIREMENTS"));

		expect(rows).toHaveLength(1);
		const row = readClientRow(rows[0] ?? {});
		expect(row).toMatchObject({
			sku: "PROD001",
			code: "ABC123",
			name: "Produto Necessário",
			unit: "UN",
		});
		expect(parseNumber(row.targetprice)).toBe(10);
		expect(parseNumber(row.quantity)).toBe(100);
	});

	it("representante: o modelo traz a coluna Preço com vírgula decimal", () => {
		const rows = importedRows(templateCsv("SUPPLIER_PRODUCTS"));

		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({ Nome: "Produto Exemplo", Preço: "10,50" });
		expect(parseNumber(rows[0]?.Preço)).toBe(10.5);
	});
});
