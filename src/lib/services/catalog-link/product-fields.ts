/** What identifies the product on the shelf: photo, brand and pack. */
export const packFieldsSelect = {
	brand: true,
	imageUrl: true,
	packaging: true,
	packQuantity: true,
} as const;

/** Catalog fields shown next to a supplier's offer. */
export const offerFieldsSelect = {
	...packFieldsSelect,
	promoMinQuantity: true,
	promoLabel: true,
} as const;

/** The same fields plus the product page, for product and list screens. */
export const productFieldsSelect = {
	...offerFieldsSelect,
	sourceUrl: true,
} as const;

/** Where an upload came from and how long its prices hold. */
export const uploadSourceSelect = {
	sourceUrl: true,
	validFrom: true,
	validTo: true,
} as const;

/** Null in every field when the product came from a spreadsheet. */
export interface PackFields {
	brand: string | null;
	imageUrl: string | null;
	packaging: string | null;
	packQuantity: number | null;
}

export interface OfferFields extends PackFields {
	promoMinQuantity: number | null;
	promoLabel: string | null;
}

export function pickPackFields(product: PackFields): PackFields {
	return {
		brand: product.brand,
		imageUrl: product.imageUrl,
		packaging: product.packaging,
		packQuantity: product.packQuantity,
	};
}

export function pickOfferFields(product: OfferFields): OfferFields {
	return {
		...pickPackFields(product),
		promoMinQuantity: product.promoMinQuantity,
		promoLabel: product.promoLabel,
	};
}
