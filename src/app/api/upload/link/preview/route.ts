import { type NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-server";
import { isCatalogExpired } from "@/lib/services/catalog-link/isthmus-parser";
import {
	catalogLinkErrorResponse,
	readCatalogFromRequest,
} from "../catalog-link-request";

export const maxDuration = 60;

const SAMPLE_SIZE = 12;

const countDistinct = (values: (string | null)[]) =>
	new Set(values.filter((value) => value !== null)).size;

// POST /api/upload/link/preview — lê o catálogo e resume, sem gravar nada
export async function POST(request: NextRequest) {
	try {
		const user = await requireAuth(["REPRESENTATIVE", "ADMIN"]);
		const { catalog } = await readCatalogFromRequest(request, user);
		const { title, validFrom, validTo, products } = catalog;
		const skipped = catalog.skipped.length;
		const expired = isCatalogExpired(validTo, new Date());

		const warnings: string[] = [];
		if (expired && validTo) {
			const lastDay = validTo.toLocaleDateString("pt-BR", { timeZone: "UTC" });
			warnings.push(`A validade destes preços terminou em ${lastDay}.`);
		}
		if (skipped > 0) {
			warnings.push(
				skipped === 1
					? "1 produto sem código, nome ou preço legível não será importado."
					: `${skipped} produtos sem código, nome ou preço legível não serão importados.`,
			);
		}

		return NextResponse.json({
			success: true,
			data: {
				title,
				validFrom,
				validTo,
				expired,
				totalProducts: products.length,
				categories: countDistinct(products.map((p) => p.category)),
				brands: countDistinct(products.map((p) => p.brand)),
				withImage: products.filter((p) => p.imageUrl).length,
				withPromo: products.filter((p) => p.promoLabel || p.promoMinQuantity)
					.length,
				skipped,
				sample: products.slice(0, SAMPLE_SIZE),
				warnings,
			},
		});
	} catch (error) {
		return catalogLinkErrorResponse(error, "Catalog link preview error:");
	}
}
