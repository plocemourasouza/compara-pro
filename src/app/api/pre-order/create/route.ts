import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-server";
import { lifecycleErrorResponse } from "@/lib/services/pre-order-http";

// Rota legada, sem chamador: os Pedidos são criados por
// POST /api/pre-order/create-batch. O serviço antigo (createPreOrder) gravava
// itens com productId vazio, então a rota responde 410 sem tocar no banco.
export async function POST() {
	try {
		await requireAuth(["CLIENT"]);
		return NextResponse.json(
			{ error: "Recurso indisponível. Crie o pedido pela tela de comparação." },
			{ status: 410 },
		);
	} catch (error) {
		return lifecycleErrorResponse(error, "Create pre-order");
	}
}
