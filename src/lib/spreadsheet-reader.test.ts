import { describe, expect, it, vi } from "vitest";
import * as XLSX from "xlsx";
import { autoMapHeaders } from "@/lib/file-mapping";
import { prismaMock } from "@/test/prisma-mock";
import { readSheetRows } from "./spreadsheet-reader";

vi.mock("@/lib/db", () => ({ prisma: prismaMock }));

const { FileProcessor } = await import("@/lib/services/file-processor");

const XLS_MIME = "application/vnd.ms-excel";

function utf8(text: string): ArrayBuffer {
	return new TextEncoder().encode(text).buffer;
}

function windows1252(text: string): ArrayBuffer {
	return Uint8Array.from(text, (char) => char.charCodeAt(0)).buffer;
}

/** Modelo que a tela do representante oferece para download (UTF-8, sem BOM). */
const TEMPLATE_CSV = [
	"SKU,Código,Nome,Preço,Descrição,Categoria,Unidade",
	"PROD001,007890,Café 500g,25.99,Torrado e moído,Bebidas,UN",
].join("\n");

describe("readSheetRows — prévia do navegador e importador leem igual", () => {
	it.each([
		["text/csv", "text/csv"],
		["planilha do Excel (Windows)", XLS_MIME],
	])(
		"UTF-8 sem BOM enviado como %s: mesmos cabeçalhos dos dois lados",
		async (_label, type) => {
			const file = new File([utf8(TEMPLATE_CSV)], "modelo_produtos.csv", {
				type,
			});

			const preview = readSheetRows(await file.arrayBuffer(), file);
			// biome-ignore lint/complexity/useLiteralKeys: acesso por colchete alcança o método privado sem recorrer a `any`
			const imported = await FileProcessor["parseFile"](file);

			expect(preview?.headers).toEqual([
				"SKU",
				"Código",
				"Nome",
				"Preço",
				"Descrição",
				"Categoria",
				"Unidade",
			]);
			expect(Object.keys(imported.rows[0] ?? {})).toEqual(preview?.headers);
			expect(imported.rows).toEqual(preview?.rows);
			expect(imported.rowNumbers).toEqual(preview?.rowNumbers);
			expect(autoMapHeaders(preview?.headers ?? [])).toMatchObject({
				price: "Preço",
				code: "Código",
				description: "Descrição",
			});
		},
	);

	it("Windows-1252: cabeçalhos acentuados e preço como escrito", () => {
		const file = { name: "lista.csv", type: XLS_MIME };

		const sheet = readSheetRows(
			windows1252("Nome;Preço\r\nCafé;12,50\r\n"),
			file,
		);

		// "12,50" chega como texto: a prévia não mostra 1250.
		expect(sheet).toEqual({
			headers: ["Nome", "Preço"],
			rows: [{ Nome: "Café", Preço: "12,50" }],
			rowNumbers: [2],
		});
	});

	it("planilha .xlsx: células numéricas continuam números", () => {
		const workbook = XLSX.utils.book_new();
		XLSX.utils.book_append_sheet(
			workbook,
			XLSX.utils.aoa_to_sheet([
				["Nome", "Preço"],
				["Café", 12.5],
			]),
			"Lista",
		);
		const bytes: ArrayBuffer = XLSX.write(workbook, {
			type: "array",
			bookType: "xlsx",
		});

		expect(readSheetRows(bytes, { name: "lista.xlsx", type: "" })).toEqual({
			headers: ["Nome", "Preço"],
			rows: [{ Nome: "Café", Preço: 12.5 }],
			rowNumbers: [2],
		});
	});
});
