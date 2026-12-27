"use server";

import { revalidatePath } from "next/cache";
import { getCarteiraSupplierIds } from "@/lib/auth-scope";
import { requireAuth } from "@/lib/auth-server";
import { prisma } from "@/lib/db";
import { computeBestPriceTotal } from "@/lib/services/comparison-totals";
import { OptimizedProductMatcher } from "@/lib/services/optimized-product-matcher";
import { invalidateParecer } from "@/lib/services/parecer-service";

export async function createManualMatchAction(
	comparisonId: string,
	supplierProductId: string,
	clientProductId: string,
) {
	try {
		const user = await requireAuth(["CLIENT"]);
		if (user.area !== "CLIENT" || !user.company?.id) {
			return { error: "Acesso negado" };
		}
		const clientCompanyId = user.company.id;

		const comparison = await prisma.comparison.findFirst({
			where: {
				id: comparisonId,
				clientId: clientCompanyId,
			},
			select: { id: true, clientUploadId: true, totalProducts: true },
		});

		if (!comparison) {
			return { error: "Comparação não encontrada ou não autorizada" };
		}

		// Produto do fornecedor vem do catálogo `products` (FK de SupplierMatch
		// aponta para Product.id), não do staging `uploadedProduct`.
		const supplierProduct = await prisma.product.findUnique({
			where: { id: supplierProductId },
			include: { company: true },
		});

		if (supplierProduct?.company.type !== "SUPPLIER") {
			return { error: "Produto do fornecedor não encontrado" };
		}

		const clientItem = await prisma.uploadedProduct.findFirst({
			where: {
				id: clientProductId,
				uploadId: comparison.clientUploadId,
			},
			select: { id: true },
		});
		if (!clientItem) {
			return { error: "Item da comparação não encontrado" };
		}

		// Na carteira e com a agência da linha ainda representando o fornecedor.
		const carteiraSupplierIds = await getCarteiraSupplierIds(clientCompanyId);
		if (!carteiraSupplierIds.includes(supplierProduct.companyId)) {
			return { error: "Produto fora da sua carteira" };
		}

		// Match e totais mudam juntos. O lock na comparação serializa pareamentos
		// concorrentes, para o recálculo nunca sobrescrever o de outro.
		await prisma.$transaction(async (tx) => {
			await tx.$queryRaw`SELECT "id" FROM "comparisons" WHERE "id" = ${comparisonId} FOR UPDATE`;

			// Verificar se já existe um match para este produto
			const existingMatch = await tx.comparisonMatch.findFirst({
				where: {
					comparisonId,
					clientProductId,
				},
			});

			let matchId: string;
			if (existingMatch) {
				matchId = existingMatch.id;
				// Atualizar match existente
				await tx.comparisonMatch.update({
					where: { id: existingMatch.id },
					data: {
						matchType: "MANUAL",
						confidence: 1.0,
					},
				});

				// Criar/atualizar supplier match
				// Buscar supplier match existente
				const existingSupplierMatch = await tx.supplierMatch.findFirst({
					where: {
						comparisonMatchId: existingMatch.id,
						supplierCompanyId: supplierProduct.companyId,
					},
				});

				if (existingSupplierMatch) {
					// Atualizar supplier match existente
					await tx.supplierMatch.update({
						where: { id: existingSupplierMatch.id },
						data: {
							supplierProductId,
							price: supplierProduct.price ?? 0,
							availableQuantity: supplierProduct.quantity || 0,
							isActive: true,
						},
					});
				} else {
					// Criar novo supplier match
					await tx.supplierMatch.create({
						data: {
							comparisonMatchId: existingMatch.id,
							supplierProductId,
							supplierCompanyId: supplierProduct.companyId,
							price: supplierProduct.price ?? 0,
							availableQuantity: supplierProduct.quantity || 0,
							isActive: true,
						},
					});
				}
			} else {
				// Criar novo match
				const newMatch = await tx.comparisonMatch.create({
					data: {
						comparisonId,
						clientProductId,
						productName: supplierProduct.name,
						matchType: "MANUAL",
						confidence: 1.0,
						supplierMatches: {
							create: [
								{
									supplierCompanyId: supplierProduct.companyId,
									supplierProductId,
									price: supplierProduct.price ?? 0,
									availableQuantity: supplierProduct.quantity || 0,
									isActive: true,
								},
							],
						},
					},
				});
				matchId = newMatch.id;
			}

			// Best price of a match, as the automatic matcher defines it: the lowest
			// positive price among its supplier offers.
			const lowest = await tx.supplierMatch.aggregate({
				where: { comparisonMatchId: matchId, isActive: true, price: { gt: 0 } },
				_min: { price: true },
			});
			await tx.comparisonMatch.update({
				where: { id: matchId },
				data: { bestPrice: lowest._min.price },
			});

			const matches = await tx.comparisonMatch.findMany({
				where: { comparisonId },
				select: {
					bestPrice: true,
					clientProduct: { select: { quantity: true } },
				},
			});
			await tx.comparison.update({
				where: { id: comparisonId },
				data: {
					bestPriceTotal: computeBestPriceTotal(
						matches.map((match) => ({
							bestPrice: match.bestPrice,
							quantity: match.clientProduct.quantity,
						})),
					),
					matchedProducts: matches.length,
					unmatchedProducts: comparison.totalProducts - matches.length,
				},
			});
		});

		// Só depois do commit: antes disso, uma leitura recolocaria o total antigo.
		invalidateParecer(comparisonId);
		OptimizedProductMatcher.invalidateComparison(comparisonId);

		// Criar notificação
		await prisma.notification.create({
			data: {
				userId: user.id,
				type: "MATCH_CREATED",
				title: "Match manual criado",
				message: `Match manual criado para o produto "${supplierProduct.name}"`,
				metadata: {
					comparisonId,
					productId: supplierProductId,
				},
			},
		});

		revalidatePath("/client/compare");
		return { success: true, message: "Match manual criado com sucesso" };
	} catch (error) {
		console.error("Error creating manual match:", error);
		return { error: "Erro ao criar match manual" };
	}
}
