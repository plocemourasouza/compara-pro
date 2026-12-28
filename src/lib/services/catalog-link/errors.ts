const FAILURES = {
	UNSUPPORTED_LINK: {
		status: 400,
		message:
			"Link não suportado. Por enquanto aceitamos catálogos Isthmus (blobs.isthmus.api.br).",
	},
	DOWNLOAD_FAILED: {
		status: 502,
		message: "Não foi possível baixar o catálogo agora. Tente novamente.",
	},
	NOT_RECOGNIZED: {
		status: 422,
		message: "Não encontramos produtos neste link.",
	},
	TOO_LARGE: {
		status: 422,
		message: "Este catálogo é grande demais para importar por link.",
	},
	CATALOG_CHANGED: {
		status: 409,
		message:
			"O catálogo mudou desde a pré-visualização. Pré-visualize novamente antes de importar.",
	},
} as const;

export type CatalogLinkErrorCode = keyof typeof FAILURES;

/**
 * A catalog link that cannot be imported. `message` is safe to show to the
 * user; the technical reason goes in `cause`, for the server log only.
 */
export class CatalogLinkError extends Error {
	readonly code: CatalogLinkErrorCode;
	readonly status: number;

	constructor(code: CatalogLinkErrorCode, cause?: unknown) {
		super(FAILURES[code].message, { cause });
		this.name = "CatalogLinkError";
		this.code = code;
		this.status = FAILURES[code].status;
	}
}
