import { type NextRequest, NextResponse } from "next/server";
import { AuthError, requireAuth } from "@/lib/auth-server";
import { prisma } from "@/lib/db";
import { pickOfferFields } from "@/lib/services/catalog-link/product-fields";

export async function GET(
	_request: NextRequest,
	{ params }: { params: Promise<{ id: string }> },
) {
	const resolvedParams = await params;
	try {
		const user = await requireAuth(["CLIENT"]);

		if (!user.company) {
			return NextResponse.json(
				{ error: "Usuário deve estar associado a uma empresa" },
				{ status: 400 },
			);
		}

		const comparisonId = resolvedParams.id;

		// Buscar comparação
		const comparison = await prisma.comparison.findFirst({
			where: {
				id: comparisonId,
				clientId: user.company.id,
			},
			include: {
				matches: {
					include: {
						clientProduct: true,
						supplierMatches: {
							include: {
								supplierProduct: true,
								supplierCompany: true,
							},
						},
					},
				},
			},
		});

		if (!comparison) {
			return NextResponse.json(
				{ error: "Comparação não encontrada" },
				{ status: 404 },
			);
		}

		// Produtos do cliente SEM correspondência (sem ComparisonMatch) — expostos
		// como entradas sintéticas "NONE" p/ permitir match manual pela UI (F6 AC-07).
		const matchedClientProductIds = comparison.matches.map(
			(m) => m.clientProductId,
		);
		const unmatched = await prisma.uploadedProduct.findMany({
			where: {
				uploadId: comparison.clientUploadId,
				id: { notIn: matchedClientProductIds },
			},
		});
		const unmatchedEntries = unmatched.map((up) => ({
			id: `unmatched-${up.id}`,
			clientProduct: {
				id: up.id,
				sku: up.sku,
				code: up.code,
				name: up.name,
				description: up.description,
				category: up.category,
				unit: up.unit,
				quantity: up.quantity,
				targetPrice: up.targetPrice,
			},
			matchType: "NONE" as const,
			confidence: 0,
			bestPrice: null as number | null,
			supplierMatches: [] as never[],
		}));

		// Format response
		const formattedComparison = {
			id: comparison.id,
			totalProducts: comparison.totalProducts,
			matchedProducts: comparison.matchedProducts,
			unmatchedProducts: comparison.unmatchedProducts,
			bestPriceTotal: comparison.bestPriceTotal,
			createdAt: comparison.createdAt,
			matches: [
				...comparison.matches.map((match) => ({
					id: match.id,
					clientProduct: {
						id: match.clientProduct.id,
						sku: match.clientProduct.sku,
						code: match.clientProduct.code,
						name: match.clientProduct.name,
						description: match.clientProduct.description,
						category: match.clientProduct.category,
						unit: match.clientProduct.unit,
						quantity: match.clientProduct.quantity,
						targetPrice: match.clientProduct.targetPrice,
					},
					matchType: match.matchType,
					confidence: match.confidence,
					bestPrice: match.bestPrice,
					supplierMatches: match.supplierMatches.map((supplierMatch) => ({
						id: supplierMatch.id,
						price: supplierMatch.price,
						product: {
							id: supplierMatch.supplierProduct.id,
							sku: supplierMatch.supplierProduct.sku,
							code: supplierMatch.supplierProduct.code,
							name: supplierMatch.supplierProduct.name,
							description: supplierMatch.supplierProduct.description,
							price: supplierMatch.supplierProduct.price,
							...pickOfferFields(supplierMatch.supplierProduct),
						},
						supplier: {
							id: supplierMatch.supplierCompany.id,
							name: supplierMatch.supplierCompany.name,
							type: supplierMatch.supplierCompany.type,
						},
					})),
				})),
				...unmatchedEntries,
			],
		};

		return NextResponse.json(formattedComparison);
	} catch (error) {
		if (error instanceof AuthError) {
			return NextResponse.json(
				{ error: error.message },
				{ status: error.status },
			);
		}
		console.error("Get comparison error:", error);

		if (error instanceof Error) {
			return NextResponse.json({ error: error.message }, { status: 400 });
		}

		return NextResponse.json(
			{ error: "Erro interno do servidor" },
			{ status: 500 },
		);
	}
}
