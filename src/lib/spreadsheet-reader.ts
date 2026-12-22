import * as XLSX from "xlsx";
import {
	buildNumberedRows,
	decodeCsvText,
	detectCsvSeparator,
	isCsvFile,
} from "@/lib/file-mapping";

export interface SheetRows {
	headers: string[];
	rows: Record<string, unknown>[];
	/** 1-based line of the file each row came from. */
	rowNumbers: number[];
}

/** `="007890"`: how exporters keep a code's leading zeros in a text file. */
const TEXT_FORMULA = /^="[\s\S]*"$/;

/** A first line such as "sep=;" names the separator. SheetJS drops it. */
const SEPARATOR_LINE = /^sep=[\s\S][\r\n]/;

function unwrapTextFormula(cell: unknown): unknown {
	return typeof cell === "string" && TEXT_FORMULA.test(cell)
		? cell.slice(2, -1).replace(/""/g, '"')
		: cell;
}

/**
 * Reads the first sheet of an uploaded spreadsheet into object rows. The one
 * reader for the browser preview and the server import: the column mapping the
 * user confirms is keyed by these headers, so the two sides must read alike.
 * Returns null when the file has no sheet.
 *
 * Text cells stay as written (raw): "12,50" and "007890" reach the importer's
 * own parsing instead of SheetJS reading them as 1250 and 7890.
 */
export function readSheetRows(
	bytes: ArrayBuffer,
	file: { name: string; type: string },
): SheetRows | null {
	let workbook: XLSX.WorkBook;
	let droppedLines = 0;
	if (isCsvFile(file)) {
		const text = decodeCsvText(bytes);
		workbook = XLSX.read(text, {
			type: "string",
			raw: true,
			FS: detectCsvSeparator(text),
		});
		if (SEPARATOR_LINE.test(text)) droppedLines = 1;
	} else {
		// raw only affects text saved under an Excel name (a tab-separated
		// ".xls"); the cells of a real workbook keep their types.
		workbook = XLSX.read(bytes, { type: "array", raw: true });
	}

	const sheetName = workbook.SheetNames[0];
	const worksheet =
		sheetName === undefined ? undefined : workbook.Sheets[sheetName];
	if (!worksheet) return null;

	const aoa = XLSX.utils
		.sheet_to_json<unknown[]>(worksheet, { header: 1, defval: "" })
		.map((row) => row.map(unwrapTextFormula));
	const { headers, rows, rowNumbers } = buildNumberedRows(aoa);

	// The array starts at the first used row of the sheet, not at its row 1.
	const firstRow =
		XLSX.utils.decode_range(worksheet["!ref"] ?? "A1").s.r + droppedLines;
	return {
		headers,
		rows,
		rowNumbers: rowNumbers.map((rowNumber) => rowNumber + firstRow),
	};
}
