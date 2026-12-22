/**
 * Leitura da planilha pelo importador: CSV em pt-BR (vírgula decimal,
 * ponto e vírgula, Windows-1252), códigos numéricos e número da linha.
 *
 * `parseFile` e `processData` são métodos privados; o acesso por colchete
 * segue o padrão de file-processor.staging.test.ts.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import * as XLSX from "xlsx";
import { prismaMock, resetPrismaMock } from "@/test/prisma-mock";

vi.mock("@/lib/db", () => ({ prisma: prismaMock }));

const { FileProcessor } = await import("./file-processor");

const XLS_MIME = "application/vnd.ms-excel";
const XLSX_MIME =
	"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function utf8(text: string): Uint8Array<ArrayBuffer> {
	return new TextEncoder().encode(text);
}

function windows1252(text: string): Uint8Array<ArrayBuffer> {
	return Uint8Array.from(text, (char) => char.charCodeAt(0));
}

function csvFile(
	bytes: Uint8Array<ArrayBuffer>,
	type = "text/csv",
	name = "lista.csv",
): File {
	return new File([bytes], name, { type });
}

function xlsxFile(aoa: unknown[][]): File {
	const workbook = XLSX.utils.book_new();
	XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(aoa), "Lista");
	const bytes: ArrayBuffer = XLSX.write(workbook, {
		type: "array",
		bookType: "xlsx",
	});
	return new File([bytes], "lista.xlsx", { type: XLSX_MIME });
}

/** Pasta cujo intervalo usado (`!ref`) começa abaixo da linha 1. */
function xlsxFileFromSheet(worksheet: XLSX.WorkSheet): File {
	const workbook = XLSX.utils.book_new();
	XLSX.utils.book_append_sheet(workbook, worksheet, "Lista");
	const bytes: ArrayBuffer = XLSX.write(workbook, {
		type: "array",
		bookType: "xlsx",
	});
	return new File([bytes], "lista.xlsx", { type: XLSX_MIME });
}

function xlsFile(aoa: unknown[][]): File {
	const workbook = XLSX.utils.book_new();
	XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(aoa), "Lista");
	const bytes: ArrayBuffer = XLSX.write(workbook, {
		type: "array",
		bookType: "biff8",
	});
	return new File([bytes], "lista.xls", { type: XLS_MIME });
}

async function importFile(
	file: File,
	uploadType: "SUPPLIER_PRODUCTS" | "CLIENT_REQUIREMENTS",
) {
	// biome-ignore lint/complexity/useLiteralKeys: acesso por colchete alcança o método privado sem recorrer a `any`
	const parsed = await FileProcessor["parseFile"](file);
	// biome-ignore lint/complexity/useLiteralKeys: acesso por colchete alcança o método privado sem recorrer a `any`
	return FileProcessor["processData"](
		parsed.rows,
		"upload-1",
		uploadType,
		"company-1",
		undefined,
		parsed.rowNumbers,
	);
}

function savedRequirements() {
	return prismaMock.uploadedProduct.create.mock.calls.map(
		([args]) => args.data,
	);
}

describe("FileProcessor.parseFile — CSV", () => {
	it("hands pt-BR numbers over as written, not pre-coerced", async () => {
		const file = csvFile(
			utf8("Nome;Preço;Quantidade;Código\r\nArroz 5kg;12,50;2,5;007890\r\n"),
		);

		// biome-ignore lint/complexity/useLiteralKeys: acesso por colchete alcança o método privado sem recorrer a `any`
		const { rows } = await FileProcessor["parseFile"](file);

		expect(rows).toEqual([
			{
				Nome: "Arroz 5kg",
				Preço: "12,50",
				Quantidade: "2,5",
				Código: "007890",
			},
		]);
	});

	it.each([
		["UTF-8 enviado como text/csv", utf8, "text/csv"],
		["UTF-8 enviado como planilha do Excel", utf8, XLS_MIME],
		["Windows-1252 enviado como text/csv", windows1252, "text/csv"],
		["Windows-1252 enviado como planilha do Excel", windows1252, XLS_MIME],
	])("keeps accented headers and names: %s", async (_label, encode, type) => {
		const file = csvFile(encode("Nome;Preço;Código\nCafé;18,90;A1\n"), type);

		// biome-ignore lint/complexity/useLiteralKeys: acesso por colchete alcança o método privado sem recorrer a `any`
		const { rows } = await FileProcessor["parseFile"](file);

		expect(rows).toEqual([{ Nome: "Café", Preço: "18,90", Código: "A1" }]);
	});

	it("reads a UTF-8 file that starts with a byte order mark", async () => {
		const bytes = new Uint8Array([
			0xef,
			0xbb,
			0xbf,
			...utf8("Nome;Preço\nCafé;18,90\n"),
		]);

		// biome-ignore lint/complexity/useLiteralKeys: acesso por colchete alcança o método privado sem recorrer a `any`
		const { rows } = await FileProcessor["parseFile"](csvFile(bytes));

		expect(rows).toEqual([{ Nome: "Café", Preço: "18,90" }]);
	});

	it("splits on semicolons when commas are just as frequent", async () => {
		const file = csvFile(
			utf8("Produto;Preço\nArroz, tipo 1;12,50\nFeijão;8,90\n"),
		);

		// biome-ignore lint/complexity/useLiteralKeys: acesso por colchete alcança o método privado sem recorrer a `any`
		const { rows } = await FileProcessor["parseFile"](file);

		expect(rows).toEqual([
			{ Produto: "Arroz, tipo 1", Preço: "12,50" },
			{ Produto: "Feijão", Preço: "8,90" },
		]);
	});

	it("splits on semicolons when a title line above the header has a comma", async () => {
		const file = csvFile(
			utf8("Lista de compras, março\n\nNome;Preço\nArroz;12,50\n"),
		);

		// biome-ignore lint/complexity/useLiteralKeys: acesso por colchete alcança o método privado sem recorrer a `any`
		const { rows } = await FileProcessor["parseFile"](file);

		expect(rows).toEqual([{ Nome: "Arroz", Preço: "12,50" }]);
	});

	it("keeps a comma-separated file whose text has semicolons", async () => {
		const file = csvFile(
			utf8("Nome,Descrição\nArroz,tipo 1; pacote\nFeijão,carioca\n"),
		);

		// biome-ignore lint/complexity/useLiteralKeys: acesso por colchete alcança o método privado sem recorrer a `any`
		const { rows } = await FileProcessor["parseFile"](file);

		expect(rows).toEqual([
			{ Nome: "Arroz", Descrição: "tipo 1; pacote" },
			{ Nome: "Feijão", Descrição: "carioca" },
		]);
	});

	it.each([
		["sem aspas", 'Nome;Código;Preço\nArroz;="007890";12,50\n'],
		["entre aspas", 'Nome;Código;Preço\nArroz;"=""007890""";12,50\n'],
	])("unwraps Excel's text formula around a code: %s", async (_label, csv) => {
		// biome-ignore lint/complexity/useLiteralKeys: acesso por colchete alcança o método privado sem recorrer a `any`
		const { rows } = await FileProcessor["parseFile"](csvFile(utf8(csv)));

		expect(rows).toEqual([{ Nome: "Arroz", Código: "007890", Preço: "12,50" }]);
	});
});

describe("FileProcessor.parseFile — texto salvo como .xls", () => {
	beforeEach(() => {
		resetPrismaMock();
	});

	it("comprador: texto separado por tabulação grava os números como escritos", async () => {
		const file = new File(
			[utf8("Nome\tPreco\tQuantidade\r\nArroz\t12,50\t2,5\r\n")],
			"export.xls",
			{ type: XLS_MIME },
		);

		const result = await importFile(file, "CLIENT_REQUIREMENTS");

		expect(result.errors).toEqual([]);
		expect(savedRequirements()).toEqual([
			expect.objectContaining({
				name: "Arroz",
				targetPrice: 12.5,
				quantity: 2.5,
			}),
		]);
	});

	it.each([
		["xlsx", xlsxFile],
		["xls binário", xlsFile],
	])(
		"numeric cells of a real %s workbook stay numbers",
		async (_label, build) => {
			const file = build([
				["Nome", "Preço", "Quantidade"],
				["Arroz", 1.234, 12.5],
			]);

			// biome-ignore lint/complexity/useLiteralKeys: acesso por colchete alcança o método privado sem recorrer a `any`
			const { rows } = await FileProcessor["parseFile"](file);

			expect(rows).toEqual([{ Nome: "Arroz", Preço: 1.234, Quantidade: 12.5 }]);
		},
	);
});

describe("importação — números em pt-BR", () => {
	beforeEach(() => {
		resetPrismaMock();
	});

	it("comprador: CSV com vírgula decimal grava preço e quantidade corretos", async () => {
		const file = csvFile(
			utf8(
				[
					"Nome;Preço;Quantidade",
					"Arroz 5kg;12,50;10",
					"Óleo;1.234,56;1",
					"Feijão;R$ 8,90;2,5",
				].join("\r\n"),
			),
		);

		const result = await importFile(file, "CLIENT_REQUIREMENTS");

		expect(result.errors).toEqual([]);
		expect(savedRequirements()).toEqual([
			expect.objectContaining({
				name: "Arroz 5kg",
				targetPrice: 12.5,
				quantity: 10,
			}),
			expect.objectContaining({
				name: "Óleo",
				targetPrice: 1234.56,
				quantity: 1,
			}),
			expect.objectContaining({
				name: "Feijão",
				targetPrice: 8.9,
				quantity: 2.5,
			}),
		]);
	});

	it("comprador: CSV separado por vírgula com decimal entre aspas", async () => {
		const file = csvFile(
			utf8('Nome,Preço Alvo,Quantidade\n"Arroz, tipo 1","12,50",10\n'),
		);

		const result = await importFile(file, "CLIENT_REQUIREMENTS");

		expect(result.errors).toEqual([]);
		expect(savedRequirements()).toEqual([
			expect.objectContaining({
				name: "Arroz, tipo 1",
				targetPrice: 12.5,
				quantity: 10,
			}),
		]);
	});

	it("comprador: planilha com preço em célula de texto", async () => {
		const file = xlsxFile([
			["Nome", "Preço Alvo", "Quantidade"],
			["Arroz 5kg", "12,50", 10],
			["Feijão", 8.9, "2,5"],
		]);

		const result = await importFile(file, "CLIENT_REQUIREMENTS");

		expect(result.errors).toEqual([]);
		expect(savedRequirements()).toEqual([
			expect.objectContaining({ targetPrice: 12.5, quantity: 10 }),
			expect.objectContaining({ targetPrice: 8.9, quantity: 2.5 }),
		]);
	});

	it("fornecedor: preço com vírgula decimal chega ao catálogo sem multiplicar", async () => {
		prismaMock.product.upsert.mockResolvedValue(
			// biome-ignore lint/suspicious/noExplicitAny: not asserted on
			{} as any,
		);
		const rows = [
			{ Produto: "Parafuso M8", Valor: "12,50", Ref: "P-1" },
			{ Produto: "Porca M8", Valor: "R$ 1.234,56", Ref: "P-2" },
		];

		// biome-ignore lint/complexity/useLiteralKeys: acesso por colchete alcança o método privado sem recorrer a `any`
		const result = await FileProcessor["processData"](
			rows,
			"upload-1",
			"SUPPLIER_PRODUCTS",
			"company-1",
			{ name: "Produto", price: "Valor", sku: "Ref" },
		);

		expect(result.errors).toEqual([]);
		expect(
			prismaMock.product.upsert.mock.calls.map(([args]) => args.create.price),
		).toEqual([12.5, 1234.56]);
	});

	it("comprador: preço ilegível vira erro da linha, não um número errado", async () => {
		const rows = [
			{ Nome: "Arroz", "Preço Alvo": "12,50/kg", Quantidade: 1 },
			{ Nome: "Feijão", "Preço Alvo": "1,234.56", Quantidade: 1 },
		];

		// biome-ignore lint/complexity/useLiteralKeys: acesso por colchete alcança o método privado sem recorrer a `any`
		const result = await FileProcessor["processData"](
			rows,
			"upload-1",
			"CLIENT_REQUIREMENTS",
			"company-1",
		);

		expect(result.errors).toEqual([
			{
				row: 2,
				field: "Preço alvo",
				message: "Valor inválido no campo Preço alvo",
				value: "12,50/kg",
			},
			{
				row: 3,
				field: "Preço alvo",
				message: "Valor inválido no campo Preço alvo",
				value: "1,234.56",
			},
		]);
		expect(prismaMock.uploadedProduct.create).not.toHaveBeenCalled();
	});

	it("fornecedor: preço ilegível vira erro da linha", async () => {
		const rows = [{ Produto: "Parafuso", Valor: "12,50/kg" }];

		// biome-ignore lint/complexity/useLiteralKeys: acesso por colchete alcança o método privado sem recorrer a `any`
		const result = await FileProcessor["processData"](
			rows,
			"upload-1",
			"SUPPLIER_PRODUCTS",
			"company-1",
			{ name: "Produto", price: "Valor" },
		);

		expect(result.errors).toEqual([
			{
				row: 2,
				field: "Preço",
				message: "Valor inválido no campo Preço",
				value: "12,50/kg",
			},
		]);
		expect(prismaMock.product.create).not.toHaveBeenCalled();
	});

	// Requisito revisto: uma anotação sem dígitos em coluna numérica opcional
	// deixa o campo vazio, como antes do D-1, em vez de rejeitar a linha.
	it('fornecedor: preço "sob consulta" mantém o produto no catálogo, sem preço', async () => {
		const rows = [
			{ Produto: "Parafuso", Valor: "sob consulta" },
			{ Produto: "Porca", Valor: "N/D" },
		];

		// biome-ignore lint/complexity/useLiteralKeys: acesso por colchete alcança o método privado sem recorrer a `any`
		const result = await FileProcessor["processData"](
			rows,
			"upload-1",
			"SUPPLIER_PRODUCTS",
			"company-1",
			{ name: "Produto", price: "Valor" },
		);

		expect(result.errors).toEqual([]);
		expect(
			prismaMock.product.create.mock.calls.map(([args]) => [
				args.data.name,
				args.data.price,
			]),
		).toEqual([
			["Parafuso", null],
			["Porca", null],
		]);
	});

	it("comprador: quantidade com unidade é lida como número", async () => {
		const rows = [
			{ Nome: "Arroz", "Preço Alvo": "12,50", Quantidade: "10 un" },
			{ Nome: "Feijão", "Preço Alvo": "a combinar", Quantidade: "2,5 cx" },
		];

		// biome-ignore lint/complexity/useLiteralKeys: acesso por colchete alcança o método privado sem recorrer a `any`
		const result = await FileProcessor["processData"](
			rows,
			"upload-1",
			"CLIENT_REQUIREMENTS",
			"company-1",
		);

		expect(result.errors).toEqual([]);
		expect(savedRequirements()).toEqual([
			expect.objectContaining({
				name: "Arroz",
				targetPrice: 12.5,
				quantity: 10,
			}),
			expect.objectContaining({ name: "Feijão", quantity: 2.5 }),
		]);
		expect(savedRequirements()[1]?.targetPrice).toBeUndefined();
	});

	it("célula de preço vazia continua opcional", async () => {
		const rows = [{ Nome: "Arroz", "Preço Alvo": "", Quantidade: "" }];

		// biome-ignore lint/complexity/useLiteralKeys: acesso por colchete alcança o método privado sem recorrer a `any`
		const result = await FileProcessor["processData"](
			rows,
			"upload-1",
			"CLIENT_REQUIREMENTS",
			"company-1",
		);

		expect(result.errors).toEqual([]);
		expect(prismaMock.uploadedProduct.create).toHaveBeenCalledTimes(1);
	});
});

describe("importação — SKU e Código numéricos", () => {
	beforeEach(() => {
		resetPrismaMock();
	});

	it("comprador: planilha com código de barras em célula numérica", async () => {
		const file = xlsxFile([
			["SKU", "Código", "Nome", "Preço Alvo", "Quantidade", "Unidade"],
			[1001, 7890000000017, "Arroz 5kg", 12.5, 10, 1],
		]);

		const result = await importFile(file, "CLIENT_REQUIREMENTS");

		expect(result.errors).toEqual([]);
		expect(savedRequirements()).toEqual([
			expect.objectContaining({
				sku: "1001",
				code: "7890000000017",
				name: "Arroz 5kg",
				unit: "1",
			}),
		]);
	});

	it("comprador: CSV mantém os zeros à esquerda do código", async () => {
		const file = csvFile(
			utf8(
				"SKU,Código,Nome,Preço Alvo,Quantidade\n1001,007890,Arroz,12.50,10\n",
			),
		);

		const result = await importFile(file, "CLIENT_REQUIREMENTS");

		expect(result.errors).toEqual([]);
		expect(savedRequirements()).toEqual([
			expect.objectContaining({
				sku: "1001",
				code: "007890",
				targetPrice: 12.5,
				quantity: 10,
			}),
		]);
	});

	it("fornecedor sem mapeamento: SKU em célula numérica", async () => {
		prismaMock.product.upsert.mockResolvedValue(
			// biome-ignore lint/suspicious/noExplicitAny: not asserted on
			{} as any,
		);
		const rows = [{ Sku: 1001, Code: 7890000000017, Name: "Arroz", Price: 10 }];

		// biome-ignore lint/complexity/useLiteralKeys: acesso por colchete alcança o método privado sem recorrer a `any`
		const result = await FileProcessor["processData"](
			rows,
			"upload-1",
			"SUPPLIER_PRODUCTS",
			"company-1",
		);

		expect(result.errors).toEqual([]);
		expect(prismaMock.product.upsert).toHaveBeenCalledWith(
			expect.objectContaining({
				where: { companyId_sku: { companyId: "company-1", sku: "1001" } },
				create: expect.objectContaining({ code: "7890000000017" }),
			}),
		);
	});
});

describe("importação — número da linha", () => {
	beforeEach(() => {
		resetPrismaMock();
	});

	it("informa a linha da planilha quando há título e linhas em branco", async () => {
		const file = xlsxFile([
			["Lista de compras"],
			[],
			["Nome", "Preço Alvo", "Quantidade"],
			["Arroz", 10, 1],
			[],
			["", 5, 1],
		]);

		const result = await importFile(file, "CLIENT_REQUIREMENTS");

		expect(result.errors).toEqual([
			{
				row: 6,
				field: "Nome",
				message: "Campo obrigatório ausente: Nome",
				value: "",
			},
		]);
		expect(savedRequirements()).toEqual([
			expect.objectContaining({ name: "Arroz", originalRow: 4 }),
		]);
	});

	it("conta as linhas sem células acima do cabeçalho", async () => {
		// Como o Excel grava quando as linhas 1 a 4 só têm uma imagem ou estão vazias.
		const file = xlsxFileFromSheet({
			"!ref": "A5:C7",
			A5: { t: "s", v: "Nome" },
			B5: { t: "s", v: "Preço Alvo" },
			C5: { t: "s", v: "Quantidade" },
			A6: { t: "s", v: "Arroz" },
			B6: { t: "n", v: 10 },
			C6: { t: "n", v: 1 },
			B7: { t: "n", v: 5 },
			C7: { t: "n", v: 1 },
		});

		const result = await importFile(file, "CLIENT_REQUIREMENTS");

		expect(result.errors).toEqual([
			expect.objectContaining({ row: 7, field: "Nome" }),
		]);
		expect(savedRequirements()).toEqual([
			expect.objectContaining({ name: "Arroz", originalRow: 6 }),
		]);
	});

	it.each([
		["CRLF", "\r\n"],
		["LF", "\n"],
	])("conta a linha sep= do Excel no CSV (%s)", async (_label, eol) => {
		const file = csvFile(
			utf8(["sep=;", "Nome;Preço Alvo", "Arroz;12,50", ";8,90", ""].join(eol)),
		);

		const result = await importFile(file, "CLIENT_REQUIREMENTS");

		expect(result.errors).toEqual([
			expect.objectContaining({ row: 4, field: "Nome" }),
		]);
		expect(savedRequirements()).toEqual([
			expect.objectContaining({
				name: "Arroz",
				targetPrice: 12.5,
				originalRow: 3,
			}),
		]);
	});
});
