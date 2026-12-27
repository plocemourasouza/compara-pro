import type { NotificationType } from "@/generated/prisma";
import { prisma } from "@/lib/db";
import { sendNotificationEmail } from "@/lib/email/mailer";
import { PreOrderCreateError } from "@/lib/services/pre-order-rules";
import {
	type PreOrderScope,
	preOrderReadScopeWhere,
	representedCarteira,
} from "@/lib/services/pre-order-scope";
import type { CreatePreOrderBatchData } from "@/lib/validations/pre-order";

export type PreOrderBatchSummary = {
	id: string;
	supplierId: string;
	supplierName: string;
	itemCount: number;
	totalAmount: number;
};

// biome-ignore lint/complexity/noStaticOnlyClass: intentional static utility namespace
export class PreOrderService {
	/**
	 * Create one pre-order per supplier group, atomically (single transaction).
	 * Returns a per-supplier summary. Representative-agency notifications are
	 * best-effort (fired after commit, never block the order).
	 */
	static async createPreOrdersBatch(
		data: CreatePreOrderBatchData,
		clientId: string,
	): Promise<PreOrderBatchSummary[]> {
		const comparison = await prisma.comparison.findUnique({
			where: { id: data.comparisonId },
			select: { clientId: true },
		});
		if (!comparison || comparison.clientId !== clientId) {
			throw new PreOrderCreateError(
				"Comparação não encontrada ou não autorizada",
			);
		}

		await PreOrderService.assertSuppliersRepresented(
			data.groups.map((group) => group.supplierId),
			clientId,
		);

		// Outside the transaction: one connection cannot load two relations at a
		// time (pg deprecation), and nothing here is locked anyway.
		type Group = CreatePreOrderBatchData["groups"][number];
		const readMatches = (group: Group) =>
			prisma.comparisonMatch.findMany({
				where: {
					id: { in: group.selectedMatches },
					comparisonId: data.comparisonId,
				},
				include: {
					supplierMatches: {
						where: { supplierCompanyId: group.supplierId },
					},
					clientProduct: { select: { targetPrice: true } },
				},
			});
		const groups: Array<{
			group: Group;
			matches: Awaited<ReturnType<typeof readMatches>>;
		}> = [];
		for (const group of data.groups) {
			groups.push({ group, matches: await readMatches(group) });
		}

		const created = await prisma.$transaction(async (tx) => {
			const results: Array<
				PreOrderBatchSummary & {
					clientName: string;
					representativeId: string;
				}
			> = [];

			const buyer = await tx.company.findUnique({
				where: { id: clientId },
				select: { name: true },
			});

			// Representante herdado da carteira (fornecedor, cliente).
			// Só a agência dona do Pedido o responde, e só enquanto representa o
			// fornecedor: sem esse vínculo o Pedido nasceria sem ninguém para
			// responder. FOR SHARE conflita com o FOR UPDATE do desvínculo: ou o
			// Pedido é gravado antes (e barra o desvínculo) ou o vínculo já não
			// existe quando é lido adiante.
			// Travas em ordem de supplierId (a mesma do PUT do admin), qualquer que
			// seja a ordem dos grupos: em ordens opostas haveria deadlock.
			const carteiras = new Map<string, string>();
			const supplierIds = data.groups.map((group) => group.supplierId);
			for (const supplierId of [...new Set(supplierIds)].sort()) {
				const carteira = await tx.supplierClient.findUnique({
					where: {
						supplierCompanyId_clientCompanyId: {
							supplierCompanyId: supplierId,
							clientCompanyId: clientId,
						},
					},
					select: { representativeCompanyId: true },
				});
				if (!carteira) continue;
				carteiras.set(supplierId, carteira.representativeCompanyId);
				await tx.$queryRaw`SELECT "id" FROM "representative_suppliers" WHERE "representativeCompanyId" = ${carteira.representativeCompanyId} AND "supplierCompanyId" = ${supplierId} FOR SHARE`;
			}

			for (const { group, matches } of groups) {
				let totalAmount = 0;
				const items: Array<{
					matchId: string;
					productId: string;
					quantity: number;
					price: number;
					totalPrice: number;
					baselinePrice: number | null;
				}> = [];

				for (const match of matches) {
					const supplierMatch = match.supplierMatches.find(
						(sm) => sm.supplierCompanyId === group.supplierId,
					);
					if (!supplierMatch) continue;

					const quantity = group.quantities?.[match.id] ?? 1;
					const price = supplierMatch.price;
					items.push({
						matchId: match.id,
						productId: supplierMatch.supplierProductId,
						quantity,
						price,
						totalPrice: price * quantity,
						baselinePrice: match.clientProduct?.targetPrice ?? null,
					});
					totalAmount += price * quantity;
				}

				if (items.length === 0) continue;

				const representativeId = carteiras.get(group.supplierId);
				if (!representativeId) {
					throw new PreOrderCreateError(
						"Fornecedor sem vínculo de carteira com o cliente — pedido exige representante",
					);
				}

				const representation = await tx.representativeSupplier.findUnique({
					where: {
						representativeCompanyId_supplierCompanyId: {
							representativeCompanyId: representativeId,
							supplierCompanyId: group.supplierId,
						},
					},
					select: { id: true },
				});
				if (!representation) {
					throw new PreOrderCreateError(
						"Fornecedor sem representante ativo para este cliente — o pedido não pode ser enviado",
					);
				}

				const preOrder = await tx.preOrder.create({
					data: {
						comparisonId: data.comparisonId,
						clientId,
						supplierId: group.supplierId,
						representativeId,
						status: "ACTIVE",
						totalAmount,
						notes: data.notes,
						items: { create: items },
					},
					// Uma relação só: duas seriam lidas em paralelo nesta conexão.
					include: { supplier: { select: { name: true } } },
				});

				results.push({
					id: preOrder.id,
					supplierId: group.supplierId,
					supplierName: preOrder.supplier.name,
					itemCount: items.length,
					totalAmount: Math.round(totalAmount * 100) / 100,
					clientName: buyer?.name ?? "",
					representativeId,
				});
			}

			if (results.length === 0) {
				throw new PreOrderCreateError(
					"Nenhum produto válido para criar pedido",
				);
			}
			return results;
		});

		for (const r of created) {
			await PreOrderService.notifyCompany(
				r.representativeId,
				"PRE_ORDER_CREATED",
				"Novo pedido recebido",
				`${r.clientName} enviou um pedido para ${r.supplierName} — em análise`,
				{ preOrderId: r.id },
			);
		}

		return created.map(
			({ clientName: _c, representativeId: _r, ...summary }) => summary,
		);
	}

	/**
	 * Falha antes da transação, nomeando os fornecedores sem agência ativa, para
	 * o comprador tirar esses itens e reenviar o restante.
	 */
	private static async assertSuppliersRepresented(
		supplierIds: string[],
		clientId: string,
	) {
		const [carteira, links] = await Promise.all([
			prisma.supplierClient.findMany({
				where: {
					clientCompanyId: clientId,
					supplierCompanyId: { in: supplierIds },
				},
				select: { supplierCompanyId: true, representativeCompanyId: true },
			}),
			prisma.representativeSupplier.findMany({
				where: { supplierCompanyId: { in: supplierIds } },
				select: { supplierCompanyId: true, representativeCompanyId: true },
			}),
		]);
		const represented = new Set(
			representedCarteira(carteira, links).map((r) => r.supplierCompanyId),
		);
		const missing = supplierIds.filter((id) => !represented.has(id));
		if (missing.length === 0) return;

		const suppliers = await prisma.company.findMany({
			where: { id: { in: missing }, type: "SUPPLIER" },
			select: { name: true },
		});
		const names = suppliers.map((s) => s.name).join(", ");
		throw new PreOrderCreateError(
			`Sem representante ativo na sua carteira para: ${names || "fornecedor não identificado"}. Remova os itens desse fornecedor e envie o pedido novamente.`,
		);
	}

	static async respondToPreOrder(
		preOrderId: string,
		supplierId: string,
		action: "APPROVE" | "REJECT",
		notes?: string,
	): Promise<void> {
		try {
			// Find pre-order
			const preOrder = await prisma.preOrder.findUnique({
				where: { id: preOrderId },
				include: { client: true, supplier: true },
			});

			if (!preOrder || preOrder.supplierId !== supplierId) {
				throw new Error("Pedido não encontrado ou não autorizado");
			}

			if (preOrder.status !== "ACTIVE") {
				throw new Error("Pedido já foi respondido");
			}

			// Update pre-order status
			const newStatus = action === "APPROVE" ? "FINALIZED" : "REJECTED";

			await prisma.preOrder.update({
				where: { id: preOrderId },
				data: {
					status: newStatus,
					notes: notes
						? `${preOrder.notes || ""}\n\nResposta: ${notes}`.trim()
						: preOrder.notes,
					respondedAt: new Date(),
				},
			});

			// Create notification for client
			const notificationType =
				action === "APPROVE" ? "PRE_ORDER_APPROVED" : "PRE_ORDER_REJECTED";
			const title =
				action === "APPROVE" ? "Pedido aprovado!" : "Pedido rejeitado";
			const message =
				action === "APPROVE"
					? `Seu pedido foi aprovado por ${preOrder.supplier.name}`
					: `Seu pedido foi rejeitado por ${preOrder.supplier.name}`;

			await PreOrderService.notifyCompany(
				preOrder.clientId,
				notificationType,
				title,
				message,
				{ preOrderId },
			);
		} catch (error) {
			console.error("Respond to pre-order error:", error);
			throw error instanceof Error
				? error
				: new Error("Erro ao responder pedido");
		}
	}

	static async getPreOrder(preOrderId: string, companyId: string) {
		try {
			const preOrder = await prisma.preOrder.findUnique({
				where: { id: preOrderId },
				include: {
					client: true,
					supplier: true,
					comparison: {
						include: {
							clientUpload: {
								select: { fileName: true, uploadedAt: true },
							},
						},
					},
					items: {
						include: {
							match: {
								include: {
									clientProduct: true,
									supplierMatches: {
										where: { supplierCompanyId: companyId },
										include: {
											supplierProduct: true,
										},
									},
								},
							},
						},
					},
				},
			});

			if (!preOrder) {
				throw new Error("Pedido não encontrado");
			}

			// Check authorization
			if (
				preOrder.clientId !== companyId &&
				preOrder.supplierId !== companyId
			) {
				throw new Error("Acesso negado");
			}

			return preOrder;
		} catch (error) {
			console.error("Get pre-order error:", error);
			throw error instanceof Error ? error : new Error("Erro ao buscar pedido");
		}
	}

	static async listPreOrders(
		scope: PreOrderScope,
		role: "CLIENT" | "REPRESENTATIVE" | "ADMIN",
		page: number = 1,
		limit: number = 10,
	) {
		try {
			const where = preOrderReadScopeWhere(scope, role);

			const [preOrders, total] = await Promise.all([
				prisma.preOrder.findMany({
					where,
					orderBy: { createdAt: "desc" },
					skip: (page - 1) * limit,
					take: limit,
					include: {
						client: { select: { id: true, name: true } },
						supplier: { select: { id: true, name: true } },
						representative: { select: { id: true, name: true } },
						items: { select: { id: true, quantity: true, totalPrice: true } },
					},
				}),
				prisma.preOrder.count({ where }),
			]);

			return {
				preOrders: preOrders.map((po) => ({
					id: po.id,
					status: po.status,
					totalAmount: po.totalAmount,
					itemCount: po.items.length,
					totalQuantity: po.items.reduce((sum, item) => sum + item.quantity, 0),
					createdAt: po.createdAt,
					respondedAt: po.respondedAt,
					client: po.client,
					supplier: po.supplier,
					// Representante único vinculado ao pedido (regra de negócio).
					representative: po.representative,
				})),
				pagination: {
					page,
					limit,
					total,
					pages: Math.ceil(total / limit),
				},
			};
		} catch (error) {
			console.error("List pre-orders error:", error);
			throw new Error("Erro ao buscar pedidos");
		}
	}

	static async notifyCompany(
		companyId: string,
		type: NotificationType,
		title: string,
		message: string,
		data?: Record<string, unknown>,
	) {
		try {
			// Get users from company (soft-deleted users are not notified)
			const users = await prisma.user.findMany({
				where: { companyId, deletedAt: null },
				select: { id: true, email: true },
			});

			// Create notifications for all users in company
			await prisma.notification.createMany({
				data: users.map((user) => ({
					userId: user.id,
					type,
					title,
					message,
					metadata: data ? JSON.stringify(data) : undefined,
				})),
			});

			// Best-effort email for pre-order events (no-op when email is disabled)
			if (
				type === "PRE_ORDER_CREATED" ||
				type === "PRE_ORDER_APPROVED" ||
				type === "PRE_ORDER_REJECTED" ||
				type === "PRE_ORDER_PARTIAL" ||
				type === "PRE_ORDER_CANCELLED"
			) {
				await sendNotificationEmail({
					to: users.map((u) => u.email),
					subject: title,
					message,
				});
			}
		} catch (error) {
			console.error("Create notification error:", error);
			// Don't throw error to avoid breaking main flow
		}
	}
}
