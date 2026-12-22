import Fuse from "fuse.js";

// ---------------------------------------------------------------------------
// Public types — CONTRACT (F1 shared library)
// ---------------------------------------------------------------------------

export type CanonicalField =
	| "name"
	| "sku"
	| "code"
	| "price"
	| "category"
	| "unit"
	| "description";

/** canonical field -> ORIGINAL header text in the source file */
export type HeaderMapping = Partial<Record<CanonicalField, string>>;

export interface ExpectedField {
	key: CanonicalField;
	label: string;
	required: boolean;
}

// ---------------------------------------------------------------------------
// Field definitions (pt-BR labels, only name is required)
// ---------------------------------------------------------------------------

export const SUPPLIER_FIELDS: ExpectedField[] = [
	{ key: "name", label: "Nome", required: true },
	{ key: "sku", label: "SKU", required: false },
	{ key: "code", label: "Código", required: false },
	{ key: "price", label: "Preço", required: false },
	{ key: "category", label: "Categoria", required: false },
	{ key: "unit", label: "Unidade", required: false },
	{ key: "description", label: "Descrição", required: false },
];

// ---------------------------------------------------------------------------
// Synonym map — values must already be normalizeHeader-normalized
// ---------------------------------------------------------------------------

const FIELD_SYNONYMS: Record<CanonicalField, string[]> = {
	name: [
		"nome",
		"produto",
		"item",
		"nomeproduto",
		"nomedoproduto",
		"nomedo produto",
	],
	sku: ["sku", "codigosku", "skuproduto"],
	code: [
		"codigo",
		"cod",
		"code",
		"referencia",
		"ref",
		"codprod",
		"codigoproduto",
	],
	price: [
		"preco",
		"valor",
		"price",
		"precounitario",
		"valorunitario",
		"precounit",
		"vlunitario",
		"custo",
		"precovenda",
	],
	category: ["categoria", "grupo", "category", "segmento", "linha"],
	unit: ["unidade", "un", "unid", "unit", "umedida", "unidademedida"],
	description: [
		"descricao",
		"description",
		"obs",
		"observacao",
		"observacoes",
		"detalhe",
		"detalhes",
	],
};

// ---------------------------------------------------------------------------
// normalizeHeader
// ---------------------------------------------------------------------------

/**
 * Normalizes a header string for comparison:
 *   1. Strip accents  (NFD decompose + remove combining marks)
 *   2. Lowercase
 *   3. Remove all non-alphanumeric characters (spaces, punctuation, …)
 *   4. Trim
 *
 * Parity with file-processor.normalizeRow — that function lowercases and
 * removes spaces/special chars but does NOT strip accents; normalizeHeader
 * additionally strips accents so "Preço" → "preco".
 */
export function normalizeHeader(h: string): string {
	return h
		.normalize("NFD")
		.replace(/\p{Diacritic}/gu, "")
		.toLowerCase()
		.replace(/[^a-z0-9]/g, "")
		.trim();
}

// ---------------------------------------------------------------------------
// autoMapHeaders
// ---------------------------------------------------------------------------

/**
 * Maps an array of raw header strings to canonical fields.
 *
 * Strategy (per field, in SUPPLIER_FIELDS order):
 *   1. Exact synonym match — pick the first unassigned header whose
 *      normalizeHeader value is in the field's synonym list.
 *   2. Conservative fuzzy fallback (threshold 0.3) — use Fuse.js to match
 *      the field's synonyms against the normalized form of unassigned headers.
 *      Only accept if no already-assigned header was better.
 *
 * A header can only map to one field.  The mapping value is the ORIGINAL
 * (non-normalized) header text, so callers can do row[mapping[field]].
 */
export function autoMapHeaders(headers: string[]): HeaderMapping {
	const mapping: HeaderMapping = {};

	// Build a lookup: normalizedHeader -> original header
	const normalizedToOriginal = new Map<string, string>();
	for (const h of headers) {
		const n = normalizeHeader(h);
		// First occurrence wins if two headers normalize to the same key
		if (!normalizedToOriginal.has(n)) {
			normalizedToOriginal.set(n, h);
		}
	}

	// Track which normalized headers have already been claimed
	const usedNormalized = new Set<string>();

	for (const field of SUPPLIER_FIELDS) {
		const synonyms = FIELD_SYNONYMS[field.key];

		// Pass 1 — exact synonym match
		let matched: string | undefined;
		for (const norm of normalizedToOriginal.keys()) {
			if (usedNormalized.has(norm)) continue;
			if (synonyms.includes(norm)) {
				matched = norm;
				break;
			}
		}

		if (matched !== undefined) {
			const original = normalizedToOriginal.get(matched);
			if (original !== undefined) {
				mapping[field.key] = original;
				usedNormalized.add(matched);
			}
			continue;
		}

		// Pass 2 — fuzzy fallback against synonyms
		// Build a list of candidate (not yet used) normalized headers
		const candidates = [...normalizedToOriginal.keys()].filter(
			(n) => !usedNormalized.has(n),
		);

		if (candidates.length === 0) continue;

		// We search the synonyms inside the list of candidate headers
		// (Fuse searches items for a query — swap: items = candidates, query = each synonym)
		// Use stricter settings for fuzzy: no ignoreLocation (avoids substring hits
		// on very short synonyms) and only use synonyms of at least 3 chars so
		// tokens like "un" or "ref" don't match arbitrary long headers.
		const fuse = new Fuse(candidates, {
			includeScore: true,
			threshold: 0.15,
			ignoreLocation: false,
			minMatchCharLength: 3,
		});

		let bestNorm: string | undefined;
		let bestScore = 1; // lower is better in Fuse (0 = perfect)

		for (const synonym of synonyms) {
			// Skip very short synonyms in fuzzy mode — they cause false positives
			if (synonym.length < 3) continue;

			const results = fuse.search(synonym);
			for (const result of results) {
				const score = result.score ?? 1;
				if (score < bestScore) {
					bestScore = score;
					bestNorm = result.item;
				}
			}
		}

		if (bestNorm !== undefined) {
			const original = normalizedToOriginal.get(bestNorm);
			if (original !== undefined) {
				mapping[field.key] = original;
				usedNormalized.add(bestNorm);
			}
		}
	}

	return mapping;
}

const CLIENT_ROW_KEYS: Record<string, string> = {
	name: "name",
	nome: "name",
	produto: "name",
	item: "name",
	nomeproduto: "name",
	sku: "sku",
	codigosku: "sku",
	code: "code",
	codigo: "code",
	cod: "code",
	referencia: "code",
	description: "description",
	descricao: "description",
	category: "category",
	categoria: "category",
	unit: "unit",
	unidade: "unit",
	un: "unit",
	targetprice: "targetprice",
	precoalvo: "targetprice",
	precotarget: "targetprice",
	quantity: "quantity",
	quantidade: "quantity",
	qtd: "quantity",
};

/** Used as target price only when the sheet has no "Preço Alvo" column. */
const CLIENT_PRICE_FALLBACK_KEYS = new Set(["preco", "valor", "price"]);

/** Maps a buyer spreadsheet row onto the keys the importer stores. */
export function readClientRow(
	row: Record<string, unknown>,
): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	let fallbackPrice: unknown;
	for (const [key, value] of Object.entries(row)) {
		const header = normalizeHeader(key);
		const clean = typeof value === "string" ? value.trim() : value;
		if (CLIENT_PRICE_FALLBACK_KEYS.has(header)) {
			fallbackPrice ??= clean;
			continue;
		}
		const canonical = CLIENT_ROW_KEYS[header];
		if (!canonical) continue;
		out[canonical] = clean;
	}
	// A plain "Preço"/"Valor" column is the buyer's reference price.
	if (out.targetprice === undefined && fallbackPrice !== undefined) {
		out.targetprice = fallbackPrice;
	}
	return out;
}

// ---------------------------------------------------------------------------
// applyMapping
// ---------------------------------------------------------------------------

/**
 * Reads field values out of a raw spreadsheet row using the mapping produced
 * by autoMapHeaders.  Values are returned as-is (no type coercion — price
 * parsing stays in the server's parseNumber).
 */
export function applyMapping(
	row: Record<string, unknown>,
	mapping: HeaderMapping,
): Partial<Record<CanonicalField, unknown>> {
	const result: Partial<Record<CanonicalField, unknown>> = {};

	const field: CanonicalField[] = [
		"name",
		"sku",
		"code",
		"price",
		"category",
		"unit",
		"description",
	];

	for (const f of field) {
		const originalHeader = mapping[f];
		if (originalHeader !== undefined && originalHeader in row) {
			result[f] = row[originalHeader];
		}
	}

	return result;
}

// ---------------------------------------------------------------------------
// Header-row detection + row building (files may have a title/blank row above
// the real header). Used by BOTH the browser preview and the server import so
// the chosen column mapping stays consistent on both sides.
// ---------------------------------------------------------------------------

/**
 * Picks the most likely header row from an array-of-arrays sheet. Scans the
 * first rows and chooses the one whose cells map to the most canonical fields
 * (via autoMapHeaders). Ties keep the earliest row; near-empty rows (< 2
 * non-empty cells) are skipped. Falls back to row 0 when nothing scores.
 */
export function detectHeaderRow(rows: unknown[][]): {
	headerIndex: number;
	headers: string[];
} {
	const scan = Math.min(rows.length, 8);
	let bestIndex = 0;
	let bestScore = -1;

	for (let i = 0; i < scan; i++) {
		const cells = (rows[i] ?? []).map((c) => String(c ?? "").trim());
		if (cells.filter((c) => c !== "").length < 2) continue;
		const headerStrings = cells.map((c, idx) => c || `__col${idx}`);
		const score = Object.keys(autoMapHeaders(headerStrings)).length;
		if (score > bestScore) {
			bestScore = score;
			bestIndex = i;
		}
	}

	const headers = uniqueHeaders(
		(rows[bestIndex] ?? []).map((c, idx) => {
			const s = String(c ?? "").trim();
			return s || `__col${idx}`;
		}),
	);

	return { headerIndex: bestIndex, headers };
}

/** First copy keeps the original text. Later copies name the spreadsheet column. */
function uniqueHeaders(headers: string[]): string[] {
	const used = new Set<string>();
	return headers.map((header, index) => {
		if (!used.has(header)) {
			used.add(header);
			return header;
		}
		let column = index + 1;
		let candidate = `${header} (coluna ${column})`;
		while (used.has(candidate)) {
			column += 1;
			candidate = `${header} (coluna ${column})`;
		}
		used.add(candidate);
		return candidate;
	});
}

/**
 * Converts an array-of-arrays sheet (XLSX `sheet_to_json(ws, { header: 1 })`)
 * into object rows, auto-detecting the header row and dropping blank rows.
 * `rowNumbers[i]` is the 1-based spreadsheet row `rows[i]` came from, so an
 * error can point at the line the user sees despite title and blank rows.
 */
export function buildNumberedRows(aoa: unknown[][]): {
	headers: string[];
	rows: Record<string, unknown>[];
	rowNumbers: number[];
} {
	if (aoa.length === 0) return { headers: [], rows: [], rowNumbers: [] };
	const { headerIndex, headers } = detectHeaderRow(aoa);
	const rows: Record<string, unknown>[] = [];
	const rowNumbers: number[] = [];
	for (let index = headerIndex + 1; index < aoa.length; index++) {
		const r = aoa[index];
		if (!Array.isArray(r) || !r.some((c) => String(c ?? "").trim() !== "")) {
			continue;
		}
		const obj: Record<string, unknown> = {};
		headers.forEach((h, i) => {
			obj[h] = r[i] ?? "";
		});
		rows.push(obj);
		rowNumbers.push(index + 1);
	}
	return { headers, rows, rowNumbers };
}

/**
 * Converts an array-of-arrays sheet (XLSX `sheet_to_json(ws, { header: 1 })`)
 * into object rows, auto-detecting the header row and dropping blank rows.
 */
export function buildRows(aoa: unknown[][]): {
	headers: string[];
	rows: Record<string, unknown>[];
} {
	const { headers, rows } = buildNumberedRows(aoa);
	return { headers, rows };
}

// ---------------------------------------------------------------------------
// CSV text. The browser reports a .csv as text/csv or as an Excel type, and
// Excel saves it as UTF-8 or Windows-1252, so neither can pick the decoding.
// ---------------------------------------------------------------------------

/** True for a CSV whatever MIME type the browser reported for it. */
export function isCsvFile(file: { name: string; type: string }): boolean {
	if (/\.csv$/i.test(file.name)) return true;
	return file.type === "text/csv" && !/\.xlsx?$/i.test(file.name);
}

/**
 * Decodes CSV bytes: UTF-16 when its byte order mark says so, otherwise UTF-8
 * (dropping a BOM), or Windows-1252 when the bytes are not valid UTF-8.
 */
export function decodeCsvText(bytes: ArrayBuffer | Uint8Array): string {
	const head = new Uint8Array(
		bytes instanceof Uint8Array ? bytes.subarray(0, 2) : bytes.slice(0, 2),
	);
	if (head[0] === 0xff && head[1] === 0xfe) {
		return new TextDecoder("utf-16le").decode(bytes);
	}
	if (head[0] === 0xfe && head[1] === 0xff) {
		return new TextDecoder("utf-16be").decode(bytes);
	}
	try {
		return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
	} catch {
		return new TextDecoder("windows-1252").decode(bytes);
	}
}

/** Candidates in order of preference when two are found on as many lines. */
const CSV_SEPARATORS = [";", "\t", ",", "|"];

/** Lines read to choose the separator: a title block plus a few data rows. */
const SEPARATOR_SAMPLE_LINES = 10;

/**
 * Picks the column separator of a CSV text: the candidate found, outside
 * quotes, on the most of its first lines. A count of characters is misled by
 * pt-BR decimals and by commas in product names, so a tie goes to the
 * semicolon. Undefined when no candidate is present.
 */
export function detectCsvSeparator(text: string): string | undefined {
	const linesWith = new Map<string, number>();
	let onLine = new Set<string>();
	let lineHasText = false;
	let inQuotes = false;
	let lines = 0;

	const closeLine = () => {
		if (lineHasText) lines += 1;
		for (const separator of onLine) {
			linesWith.set(separator, (linesWith.get(separator) ?? 0) + 1);
		}
		onLine = new Set();
		lineHasText = false;
	};

	for (const char of text) {
		if (lines >= SEPARATOR_SAMPLE_LINES) break;
		if (char === '"') inQuotes = !inQuotes;
		if (inQuotes) continue;
		if (char === "\n" || char === "\r") {
			closeLine();
			continue;
		}
		lineHasText = true;
		if (CSV_SEPARATORS.includes(char)) onLine.add(char);
	}
	closeLine();

	let best: string | undefined;
	for (const separator of CSV_SEPARATORS) {
		const count = linesWith.get(separator) ?? 0;
		if (count > (best === undefined ? 0 : (linesWith.get(best) ?? 0))) {
			best = separator;
		}
	}
	return best;
}
