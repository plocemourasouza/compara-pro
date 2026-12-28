import { parseCellNumber } from "../parsing-utils";
import { CatalogLinkError } from "./errors";
import { between, decodeEntities, plainText } from "./html-text";

export interface CatalogLinkProduct {
	code: string;
	name: string;
	brand: string | null;
	category: string | null;
	/** Pack as printed, e.g. "24X500ML". */
	packaging: string | null;
	/** Units per pack: the number before the first "x". */
	packQuantity: number | null;
	/** Price as printed; believed to be per unit, so never multiplied. */
	price: number;
	promoMinQuantity: number | null;
	promoLabel: string | null;
	sourceUrl: string | null;
	imageUrl: string | null;
}

export interface ParsedCatalog {
	title: string;
	validFrom: Date | null;
	validTo: Date | null;
	products: CatalogLinkProduct[];
	/** Cards left out; `index` is the 1-based position in the catalog. */
	skipped: { index: number; reason: string }[];
}

const IMAGE_HOSTS: readonly string[] = [
	"isthmusblobs.blob.core.windows.net",
	"blobs.isthmus.api.br",
];

const MAX_CODE = 64;
/** Same limit as the product form, so an imported product can be edited. */
const MAX_NAME = 200;
const MAX_LABEL = 120;
const MAX_URL = 2048;
const MAX_INT32 = 2_147_483_647;
const MAX_PRICE = 9_999_999.99;
const MAX_CARDS = 10_000;

/** "24" and the pt-BR "2.000" → integer; anything else → null. */
function parseInteger(digits: string | undefined): number | null {
	if (!digits || !/^(?:\d{1,3}(?:\.\d{3})+|\d+)$/.test(digits)) return null;
	const value = Number(digits.replace(/\./g, ""));
	return value > 0 && value <= MAX_INT32 ? value : null;
}

/**
 * These values are rendered in `<a href>` and `<img src>`: only an absolute
 * https URL without credentials survives.
 */
function safeUrl(
	attribute: string | null,
	hosts?: readonly string[],
): string | null {
	if (!attribute) return null;
	try {
		const url = new URL(decodeEntities(attribute));
		if (url.protocol !== "https:" || url.username || url.password) return null;
		if (hosts && !hosts.includes(url.host)) return null;
		return url.href.length <= MAX_URL ? url.href : null;
	} catch {
		return null;
	}
}

/**
 * "DD/MM/YYYY" at noon UTC, so it shows as the same calendar day in Brazil
 * and in UTC. Impossible dates → null.
 */
function parseDate(text: string | undefined): Date | null {
	const [, day, month, year] =
		/^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text ?? "") ?? [];
	if (!day || !month || !year) return null;
	const date = new Date(
		Date.UTC(Number(year), Number(month) - 1, Number(day), 12),
	);
	return date.getUTCDate() === Number(day) &&
		date.getUTCMonth() === Number(month) - 1
		? date
		: null;
}

/** The last day counts in full, on the Brasília calendar. */
export function isCatalogExpired(validTo: Date | null, now: Date): boolean {
	if (!validTo) return false;
	const today = new Intl.DateTimeFormat("sv-SE", {
		timeZone: "America/Sao_Paulo",
	}).format(now);
	return today > validTo.toISOString().slice(0, 10);
}

function parseCard(
	card: string,
	category: string | null,
): CatalogLinkProduct | string {
	// One character over the limit tells a long code from one that fits.
	const code = plainText(between(card, "Cód.:", "</span>"), MAX_CODE + 1);
	if (!code) return "Produto sem código";
	if (code.length > MAX_CODE) return "Código muito longo";
	const name = plainText(between(card, "<h3>", "</h3>"), MAX_NAME);
	if (!name) return "Produto sem nome";
	const price = parseCellNumber(
		plainText(between(card, 'class="preco-venda">', "</span>"), MAX_LABEL),
	);
	if (!price || price < 0 || price > MAX_PRICE)
		return "Preço ausente ou inválido";

	const packaging = plainText(
		between(card, '<div class="infos">', "</div>"),
		MAX_LABEL,
	);
	const media = between(card, '<div class="img">', "</div>") ?? "";
	const image = between(media, "<img", ">") ?? "";
	const conditions = plainText(
		between(card, '<div class="precos">', "</div>"),
		MAX_LABEL,
	);

	return {
		code,
		name,
		brand: plainText(between(card, "<span><strong>", "</strong>"), MAX_LABEL),
		category,
		packaging,
		packQuantity: parseInteger(
			/^([\d.]+)\s*x\s*\S/i.exec(packaging ?? "")?.[1],
		),
		price,
		promoMinQuantity: parseInteger(
			/A partir de ([\d.]+) ite/i.exec(conditions ?? "")?.[1],
		),
		promoLabel: plainText(
			between(card, 'class="selos-produto', "</div>")?.replace(/^[^>]*>/, "") ??
				null,
			MAX_LABEL,
		),
		sourceUrl: safeUrl(between(media, 'href="', '"')),
		imageUrl: safeUrl(between(image, 'src="', '"'), IMAGE_HOSTS),
	};
}

/**
 * Reads the static HTML of an Isthmus marketing catalog: a "separador" section
 * names the category of the "itens" section after it, which holds the cards.
 */
export function parseIsthmusCatalog(html: string): ParsedCatalog {
	const products: CatalogLinkProduct[] = [];
	const skipped: ParsedCatalog["skipped"] = [];
	let category: string | null = null;
	let index = 0;

	for (const chunk of html.split('<section class="quebra ').slice(1)) {
		const section = chunk.split("</section>", 1)[0] ?? "";
		if (section.startsWith("separador")) {
			category = plainText(between(section, "<h2>", "</h2>"), MAX_LABEL);
			continue;
		}
		if (!section.startsWith("itens")) continue;

		for (const card of section.split('<div class="card">').slice(1)) {
			index++;
			if (index > MAX_CARDS) throw new CatalogLinkError("TOO_LARGE");
			const parsed = parseCard(card, category);
			if (typeof parsed === "string") skipped.push({ index, reason: parsed });
			else products.push(parsed);
		}
	}

	if (index === 0) {
		throw new CatalogLinkError("NOT_RECOGNIZED", "no product cards");
	}

	const validity =
		/Preços válidos de (\d{2}\/\d{2}\/\d{4}) até (\d{2}\/\d{2}\/\d{4})/.exec(
			html,
		);
	return {
		title: plainText(between(html, "<h1>", "</h1>"), MAX_LABEL) ?? "Catálogo",
		validFrom: parseDate(validity?.[1]),
		validTo: parseDate(validity?.[2]),
		products,
		skipped,
	};
}
