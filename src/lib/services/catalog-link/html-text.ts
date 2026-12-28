const NAMED: Record<string, string> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
	ndash: "–",
	mdash: "—",
	lsquo: "‘",
	rsquo: "’",
	ldquo: "“",
	rdquo: "”",
	bull: "•",
	hellip: "…",
	trade: "™",
	euro: "€",
};

// HTML names of U+00A0 to U+00FF, in code point order.
const LATIN1 =
	"nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml";
for (const [index, name] of LATIN1.split(" ").entries()) {
	NAMED[name] = String.fromCodePoint(0xa0 + index);
}

function fromCodePoint(code: number): string {
	const isSurrogate = code >= 0xd800 && code <= 0xdfff;
	return code <= 0x10ffff && !isSurrogate ? String.fromCodePoint(code) : "";
}

export function decodeEntities(text: string): string {
	return text.replace(
		/&(?:#x([\da-f]{1,8})|#(\d{1,8})|([a-z][a-z\d]{1,9}));/gi,
		(whole, hex?: string, decimal?: string, name?: string) => {
			if (hex) return fromCodePoint(Number.parseInt(hex, 16));
			if (decimal) return fromCodePoint(Number(decimal));
			// Own keys only: "&toString;" must not reach Object.prototype.
			return name && Object.hasOwn(NAMED, name)
				? (NAMED[name] ?? whole)
				: whole;
		},
	);
}

/**
 * Plain text of an HTML fragment: tags removed, entities decoded once, spaces
 * collapsed, control characters dropped (PostgreSQL refuses NUL), capped at
 * `max` characters. Null when nothing is left.
 */
export function plainText(fragment: string | null, max: number): string | null {
	if (fragment === null) return null;
	const text = decodeEntities(fragment.replace(/<[^<>]*>/g, " "))
		.replace(/\s+/g, " ")
		.replace(/\p{Cc}/gu, "")
		.trim();
	return text === "" ? null : [...text].slice(0, max).join("");
}

/** What lies between the first `start` and the next `end`, or null. */
export function between(
	source: string,
	start: string,
	end: string,
): string | null {
	const from = source.indexOf(start);
	if (from === -1) return null;
	const to = source.indexOf(end, from + start.length);
	return to === -1 ? null : source.slice(from + start.length, to);
}
