import { type NextRequest, NextResponse } from "next/server";
import { getRepresentedSupplierIds } from "@/lib/auth-scope";
import { requireAuth } from "@/lib/auth-server";
import { lifecycleErrorResponse } from "@/lib/services/pre-order-http";
import { PreOrderService } from "@/lib/services/pre-order-service";

export async function GET(request: NextRequest) {
	try {
		const user = await requireAuth(["CLIENT", "REPRESENTATIVE", "ADMIN"]);

		// Não-admin precisa de empresa; admin enxerga todos os pedidos.
		if (user.area !== "ADMIN" && !user.company) {
			return NextResponse.json(
				{ error: "Usuário deve estar associado a uma empresa" },
				{ status: 400 },
			);
		}

		const { searchParams } = new URL(request.url);
		const page = parseInt(searchParams.get("page") || "1", 10);
		const limit = parseInt(searchParams.get("limit") || "10", 10);

		const supplierIds =
			user.area === "REPRESENTATIVE"
				? await getRepresentedSupplierIds(user)
				: [];
		const result = await PreOrderService.listPreOrders(
			{
				clientId: user.company?.id ?? null,
				supplierIds,
				representativeId:
					user.area === "REPRESENTATIVE" ? (user.company?.id ?? null) : null,
			},
			user.area as "CLIENT" | "REPRESENTATIVE" | "ADMIN",
			page,
			Math.min(limit, 50), // Max 50 per page
		);

		return NextResponse.json(result);
	} catch (error) {
		return lifecycleErrorResponse(error, "List pre-orders");
	}
}
