import { type NextRequest, NextResponse } from "next/server";
import { getRepresentedSupplierIds } from "@/lib/auth-scope";
import { requireAuth } from "@/lib/auth-server";
import { lifecycleErrorResponse } from "@/lib/services/pre-order-http";
import { respond } from "@/lib/services/pre-order-lifecycle";
import { respondPreOrderSchema } from "@/lib/validations/pre-order";

type RouteParams = { params: Promise<{ id: string }> };

// POST /api/pre-order/[id]/respond — representante confirma, confirma
// parcialmente ou recusa um Pedido em análise.
export async function POST(request: NextRequest, { params }: RouteParams) {
	try {
		const user = await requireAuth(["REPRESENTATIVE"]);
		const { id } = await params;

		const body: unknown = await request.json().catch(() => null);
		const parsed = respondPreOrderSchema.safeParse(body);
		if (!parsed.success) {
			return NextResponse.json(
				{
					error: parsed.error.issues[0]?.message ?? "Dados inválidos",
					details: parsed.error.issues,
				},
				{ status: 400 },
			);
		}

		const result = await respond(
			id,
			{
				representativeId: user.company?.id ?? null,
				supplierIds: await getRepresentedSupplierIds(user),
			},
			parsed.data,
		);
		return NextResponse.json({ success: true, status: result.status });
	} catch (error) {
		return lifecycleErrorResponse(error, "Respond pre-order");
	}
}
