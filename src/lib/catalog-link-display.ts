/** How catalog-link data (images, pack, validity, promo) reads on screen. */

export function safeHttpsUrl(value: string | null | undefined): string | null {
	if (!value) return null;
	try {
		return new URL(value).protocol === "https:" ? value : null;
	} catch {
		return null;
	}
}

// Validity is a calendar date stored at UTC midnight: a local time zone would
// show the day before.
function formatDateOnly(value: string): string {
	return new Date(value).toLocaleDateString("pt-BR", { timeZone: "UTC" });
}

export function formatValidity(
	validFrom: string | null | undefined,
	validTo: string | null | undefined,
): string | null {
	if (validFrom && validTo) {
		return `Preços válidos de ${formatDateOnly(validFrom)} até ${formatDateOnly(validTo)}`;
	}
	if (validTo) return `Preços válidos até ${formatDateOnly(validTo)}`;
	if (validFrom)
		return `Preços válidos a partir de ${formatDateOnly(validFrom)}`;
	return null;
}

export function formatPackInfo(
	brand: string | null | undefined,
	packaging: string | null | undefined,
): string | null {
	return [brand, packaging].filter(Boolean).join(" · ") || null;
}

export function formatPromoCondition(
	minQuantity: number | null | undefined,
	label: string | null | undefined,
): string | null {
	if (!minQuantity) return null;
	const condition = `A partir de ${minQuantity} ${minQuantity === 1 ? "item" : "itens"}`;
	return label ? `${condition} · ${label}` : condition;
}
