import { NextResponse } from "next/server";
import { scopedSupplierIds } from "@/lib/auth-scope";
import { AuthError, requireAuth } from "@/lib/auth-server";
import { prisma } from "@/lib/db";
import { preOrderReadScopeWhere } from "@/lib/services/pre-order-scope";
import { carteiraScopeWhere } from "../clients/carteira-row";

export async function GET() {
	try {
		const user = await requireAuth(["REPRESENTATIVE", "ADMIN"]);
		const companyIds = await scopedSupplierIds(user);

		// Sem fornecedores e sem agência (ou admin sem fornecedores): métricas
		// vazias. A agência sem fornecedores ainda tem o histórico de Pedidos.
		if (companyIds.length === 0 && (user.area === "ADMIN" || !user.company)) {
			return NextResponse.json({
				success: true,
				metrics: {
					products: { active: 0, total: 0 },
					activeCatalog: null,
					preOrders: { pending: 0, approved: 0, rejected: 0, totalValue: 0 },
					uploads: { total: 0, failed: 0 },
					clients: 0,
					suppliers: 0,
					pendingRequests: 0,
					savings: 0,
					recentPreOrders: [],
					catalogs: [],
					waitingOrders: [],
				},
			});
		}

		const companyId = { in: companyIds };
		// Pedidos: o mesmo recorte de leitura da lista de Pedidos (os da própria
		// agência, inclusive histórico); o ADMIN (suporte) vê todas.
		const preOrderWhere =
			user.area === "ADMIN"
				? { supplierId: companyId }
				: preOrderReadScopeWhere(
						{ representativeId: user.company?.id },
						"REPRESENTATIVE",
					);
		const [
			productsActive,
			productsTotal,
			activeCatalog,
			preOrdersByStatus,
			approvedSum,
			partialAcceptedSum,
			uploadsTotal,
			uploadsFailed,
			portfolioLinks,
			recent,
			pendingRequests,
			savingsItems,
			activeCatalogs,
			waiting,
		] = await Promise.all([
			prisma.product.count({
				where: { companyId, isActive: true, deletedAt: null },
			}),
			prisma.product.count({ where: { companyId, deletedAt: null } }),
			prisma.uploadHistory.findFirst({
				where: { companyId, uploadType: "SUPPLIER_PRODUCTS", isActive: true },
				select: {
					fileName: true,
					uploadedAt: true,
					company: { select: { name: true } },
				},
				orderBy: { uploadedAt: "desc" },
			}),
			prisma.preOrder.groupBy({
				by: ["status"],
				where: preOrderWhere,
				_count: { status: true },
			}),
			prisma.preOrder.aggregate({
				where: { ...preOrderWhere, status: "FINALIZED" },
				_sum: { totalAmount: true },
			}),
			// Parcial: só o valor dos itens atendidos entra no confirmado.
			prisma.preOrderItem.aggregate({
				where: {
					status: "ACCEPTED",
					deletedAt: null,
					preOrder: { ...preOrderWhere, status: "PARTIAL" },
				},
				_sum: { totalPrice: true },
			}),
			prisma.uploadHistory.count({ where: { companyId } }),
			prisma.uploadHistory.count({ where: { companyId, status: "FAILED" } }),
			prisma.supplierClient.findMany({
				where: await carteiraScopeWhere(user),
				distinct: ["clientCompanyId"],
				select: { clientCompanyId: true },
			}),
			prisma.preOrder.findMany({
				where: preOrderWhere,
				orderBy: { createdAt: "desc" },
				take: 5,
				select: {
					id: true,
					status: true,
					totalAmount: true,
					createdAt: true,
					client: { select: { name: true } },
					supplier: { select: { name: true } },
				},
			}),
			prisma.supplierLinkRequest.count({
				where: { supplierCompanyId: companyId, status: "PENDING" },
			}),
			prisma.preOrderItem.findMany({
				where: {
					baselinePrice: { not: null },
					deletedAt: null,
					OR: [
						{ preOrder: { ...preOrderWhere, status: "FINALIZED" } },
						{
							status: "ACCEPTED",
							preOrder: { ...preOrderWhere, status: "PARTIAL" },
						},
					],
				},
				select: { baselinePrice: true, price: true, quantity: true },
			}),
			prisma.uploadHistory.findMany({
				where: {
					companyId,
					uploadType: "SUPPLIER_PRODUCTS",
					isActive: true,
				},
				select: {
					fileName: true,
					uploadedAt: true,
					company: { select: { name: true } },
				},
				orderBy: { uploadedAt: "desc" },
			}),
			prisma.preOrder.findMany({
				where: { ...preOrderWhere, status: "ACTIVE" },
				orderBy: { createdAt: "desc" },
				take: 5,
				select: {
					id: true,
					totalAmount: true,
					createdAt: true,
					client: { select: { name: true } },
					supplier: { select: { name: true } },
				},
			}),
		]);

		const count = (s: string) =>
			preOrdersByStatus.find((p) => p.status === s)?._count.status ?? 0;

		let savings = 0;
		for (const item of savingsItems) {
			const delta = (item.baselinePrice ?? 0) - item.price;
			if (delta > 0) savings += delta * item.quantity;
		}

		return NextResponse.json({
			success: true,
			metrics: {
				products: { active: productsActive, total: productsTotal },
				activeCatalog: activeCatalog
					? {
							fileName: activeCatalog.fileName,
							uploadedAt: activeCatalog.uploadedAt,
							supplierName: activeCatalog.company.name,
						}
					: null,
				preOrders: {
					pending: count("ACTIVE"),
					approved: count("FINALIZED") + count("PARTIAL"),
					rejected: count("REJECTED"),
					totalValue:
						(Number(approvedSum._sum?.totalAmount) || 0) +
						(Number(partialAcceptedSum._sum?.totalPrice) || 0),
				},
				uploads: { total: uploadsTotal, failed: uploadsFailed },
				clients: portfolioLinks.length,
				suppliers: companyIds.length,
				pendingRequests,
				savings,
				recentPreOrders: recent.map((p) => ({
					id: p.id,
					clientName: p.client.name,
					supplierName: p.supplier.name,
					status: p.status,
					totalAmount: Number(p.totalAmount) || 0,
					createdAt: p.createdAt.toISOString(),
				})),
				catalogs: activeCatalogs.map((catalog) => ({
					fileName: catalog.fileName,
					uploadedAt: catalog.uploadedAt,
					supplierName: catalog.company.name,
				})),
				waitingOrders: waiting.map((p) => ({
					id: p.id,
					clientName: p.client.name,
					supplierName: p.supplier.name,
					totalAmount: Number(p.totalAmount) || 0,
					createdAt: p.createdAt.toISOString(),
				})),
			},
		});
	} catch (error) {
		if (error instanceof AuthError) {
			return NextResponse.json(
				{ error: error.message },
				{ status: error.status },
			);
		}
		console.error("Supplier dashboard error:", error);
		return NextResponse.json(
			{ error: "Erro interno do servidor" },
			{ status: 500 },
		);
	}
}
