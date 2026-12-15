import { type NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-server";
import { lifecycleErrorResponse } from "@/lib/services/pre-order-http";
import { cancel } from "@/lib/services/pre-order-lifecycle";
import { cancelPreOrderSchema } from "@/lib/validations/pre-order";

type RouteParams = { params: Promise<{ id: string }> };

// POST /api/pre-order/[id]/cancel — comprador cancela o próprio Pedido
// enquanto ele está em análise.
export async function POST(request: NextRequest, { params }: RouteParams) {
	try {
		const user = await requireAuth(["CLIENT"]);
		const { id } = await params;

		// Corpo opcional: ausente/vazio equivale a "sem motivo".
		const text = await request.text();
		let body: unknown = {};
		if (text.trim()) {
			try {
				body = JSON.parse(text);
			} catch {
				return NextResponse.json({ error: "Dados inválidos" }, { status: 400 });
			}
		}

		const parsed = cancelPreOrderSchema.safeParse(body);
		if (!parsed.success) {
			return NextResponse.json(
				{
					error: parsed.error.issues[0]?.message ?? "Dados inválidos",
					details: parsed.error.issues,
				},
				{ status: 400 },
			);
		}

		const companyId = user.company?.id;
		if (!companyId) {
			return NextResponse.json({ error: "Acesso negado" }, { status: 403 });
		}

		const result = await cancel(id, companyId, parsed.data.reason);
		return NextResponse.json({ success: true, status: result.status });
	} catch (error) {
		return lifecycleErrorResponse(error, "Cancel pre-order");
	}
}
