import { type NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-server";
import { lifecycleErrorResponse } from "@/lib/services/pre-order-http";
import { PreOrderService } from "@/lib/services/pre-order-service";
import {
	createPreOrderBatchSchema,
	NOTES_TOO_LONG,
} from "@/lib/validations/pre-order";

export async function POST(request: NextRequest) {
	try {
		const user = await requireAuth(["CLIENT"]);
		if (!user.company) {
			return NextResponse.json(
				{ error: "Empresa não encontrada" },
				{ status: 400 },
			);
		}

		const body: unknown = await request.json().catch(() => null);
		const parsed = createPreOrderBatchSchema.safeParse(body);
		if (!parsed.success) {
			// A observação é o único campo digitado pelo comprador: o limite dela
			// vai na mensagem, o resto continua genérico.
			const notesTooLong = parsed.error.issues.some(
				(issue) => issue.message === NOTES_TOO_LONG,
			);
			return NextResponse.json(
				{
					error: notesTooLong ? NOTES_TOO_LONG : "Dados inválidos",
					details: parsed.error.issues,
				},
				{ status: 400 },
			);
		}

		const preOrders = await PreOrderService.createPreOrdersBatch(
			parsed.data,
			user.company.id,
		);
		return NextResponse.json({
			success: true,
			preOrderIds: preOrders.map((p) => p.id),
			preOrders,
		});
	} catch (error) {
		// Erro de negócio mantém a mensagem; o resto vai para o log e vira 500 genérico.
		return lifecycleErrorResponse(error, "Create pre-orders batch");
	}
}
