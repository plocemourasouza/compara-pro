import { NextResponse } from "next/server";
import type { ScopeUser } from "@/lib/auth-scope";
import { AuthError } from "@/lib/auth-server";
import { CatalogLinkError } from "@/lib/services/catalog-link/errors";
import {
	assertCompleteDocument,
	assertSupportedCatalogUrl,
	fetchCatalogHtml,
} from "@/lib/services/catalog-link/fetch-catalog";
import { parseIsthmusCatalog } from "@/lib/services/catalog-link/isthmus-parser";
import { ImportInProgressError } from "@/lib/services/supplier-import-guard";
import { assertCanUploadForSupplier } from "@/lib/upload-supplier-access";
import { catalogLinkRequestSchema } from "@/lib/validations/upload";

class InvalidRequestError extends Error {}

/**
 * Shared by the preview and the import: validates the body, authorizes the
 * supplier and only then downloads and reads the catalog.
 */
export async function readCatalogFromRequest(
	request: Request,
	user: ScopeUser,
) {
	const body: unknown = await request.json().catch(() => null);
	const parsed = catalogLinkRequestSchema.safeParse(body);
	if (!parsed.success) {
		throw new InvalidRequestError(
			"Informe o link do catálogo e o fornecedor da lista.",
		);
	}
	const supplierCompanyId = await assertCanUploadForSupplier(
		user,
		parsed.data.supplierCompanyId,
	);

	const url = assertSupportedCatalogUrl(parsed.data.url);
	const { html, byteLength } = await fetchCatalogHtml(url);
	assertCompleteDocument(html);
	const catalog = parseIsthmusCatalog(html);
	if (catalog.products.length === 0) {
		throw new CatalogLinkError("NOT_RECOGNIZED", "every card was skipped");
	}
	return {
		catalog,
		supplierCompanyId,
		source: { url: url.href, byteLength },
		expectedProducts: parsed.data.expectedProducts,
	};
}

export function catalogLinkErrorResponse(error: unknown, label: string) {
	if (error instanceof InvalidRequestError) {
		return NextResponse.json({ error: error.message }, { status: 400 });
	}
	if (error instanceof ImportInProgressError) {
		return NextResponse.json(
			{ error: error.message },
			{ status: error.status },
		);
	}
	if (error instanceof AuthError) {
		return NextResponse.json(
			{ error: error.message },
			{ status: error.status },
		);
	}
	console.error(label, error);
	if (error instanceof CatalogLinkError) {
		return NextResponse.json(
			{ error: error.message },
			{ status: error.status },
		);
	}
	return NextResponse.json(
		{ error: "Erro interno do servidor" },
		{ status: 500 },
	);
}
