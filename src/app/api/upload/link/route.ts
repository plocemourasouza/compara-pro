import { type NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-server";
import { CatalogLinkError } from "@/lib/services/catalog-link/errors";
import { FileProcessor } from "@/lib/services/file-processor";
import {
	catalogLinkErrorResponse,
	readCatalogFromRequest,
} from "./catalog-link-request";

export const maxDuration = 300;

// POST /api/upload/link — importa a lista de preços de um link de catálogo
export async function POST(request: NextRequest) {
	try {
		const user = await requireAuth(["REPRESENTATIVE", "ADMIN"]);
		const { catalog, supplierCompanyId, source, expectedProducts } =
			await readCatalogFromRequest(request, user);
		if (
			expectedProducts !== undefined &&
			expectedProducts !== catalog.products.length
		) {
			throw new CatalogLinkError("CATALOG_CHANGED");
		}
		const result = await FileProcessor.processCatalogLink(
			catalog,
			source,
			supplierCompanyId,
			user.id,
		);
		return NextResponse.json({
			success: true,
			message: "Catálogo importado com sucesso",
			data: result,
		});
	} catch (error) {
		return catalogLinkErrorResponse(error, "Catalog link import error:");
	}
}
