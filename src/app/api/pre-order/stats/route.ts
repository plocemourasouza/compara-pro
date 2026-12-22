import { NextResponse } from "next/server";
import { getRepresentedSupplierIds } from "@/lib/auth-scope";
import { AuthError, requireAuth } from "@/lib/auth-server";
import { prisma } from "@/lib/db";
import { preOrderScopeWhere } from "@/lib/services/pre-order-scope";

type Bucket = { count: number; value: number };

// Indicadores da lista de pedidos: total + por status (pendente/aprovado/
// rejeitado/parcial/cancelado), cada um com contagem e valor somado, no escopo do usuário.
export async function GET() {
	try {
		const user = await requireAuth(["CLIENT", "REPRESENTATIVE", "ADMIN"]);
		if (user.area !== "ADMIN" && !user.company) {
			return NextResponse.json({ error: "Sem empresa" }, { status: 403 });
		}

		const supplierIds =
			user.area === "REPRESENTATIVE"
				? await getRepresentedSupplierIds(user)
				: undefined;
		const where = preOrderScopeWhere(
			{
				clientId: user.company?.id ?? null,
				supplierIds,
				representativeId:
					user.area === "REPRESENTATIVE" ? (user.company?.id ?? null) : null,
			},
			user.area as "CLIENT" | "REPRESENTATIVE" | "ADMIN",
		);

		const groups = await prisma.preOrder.groupBy({
			by: ["status"],
			where,
			_count: { _all: true },
			_sum: { totalAmount: true },
		});

		// Parcial entra no valor confirmado só com os itens atendidos (plano, item 1).
		const accepted = await prisma.preOrderItem.aggregate({
			where: {
				status: "ACCEPTED",
				deletedAt: null,
				preOrder: { ...where, status: "PARTIAL" },
			},
			_sum: { totalPrice: true },
		});

		const empty = (): Bucket => ({ count: 0, value: 0 });
		const stats = {
			total: empty(),
			pending: empty(), // ACTIVE
			approved: empty(), // FINALIZED
			rejected: empty(), // REJECTED
			partial: empty(), // PARTIAL — value = accepted items only
			cancelled: empty(), // CANCELLED
		};
		for (const g of groups) {
			const bucket: Bucket = {
				count: g._count._all,
				value: Number(g._sum.totalAmount) || 0,
			};
			stats.total.count += bucket.count;
			stats.total.value += bucket.value;
			if (g.status === "ACTIVE") stats.pending = bucket;
			else if (g.status === "FINALIZED") stats.approved = bucket;
			else if (g.status === "REJECTED") stats.rejected = bucket;
			else if (g.status === "PARTIAL") {
				stats.partial = {
					count: bucket.count,
					value: Number(accepted._sum.totalPrice) || 0,
				};
			} else if (g.status === "CANCELLED") stats.cancelled = bucket;
		}

		return NextResponse.json(stats);
	} catch (error) {
		if (error instanceof AuthError) {
			return NextResponse.json(
				{ error: error.message },
				{ status: error.status },
			);
		}
		console.error("Pre-order stats error:", error);
		return NextResponse.json(
			{ error: "Erro interno do servidor" },
			{ status: 500 },
		);
	}
}
