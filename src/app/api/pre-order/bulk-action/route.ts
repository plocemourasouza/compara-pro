import { after, type NextRequest, NextResponse } from "next/server";
import { getRepresentedSupplierIds } from "@/lib/auth-scope";
import { requireAuth } from "@/lib/auth-server";
import { lifecycleErrorResponse } from "@/lib/services/pre-order-http";
import {
	assertRespondable,
	failedPreOrderId,
	respondMany,
} from "@/lib/services/pre-order-lifecycle";
import { bulkActionSchema } from "@/lib/validations/pre-order";

// Tudo ou nada: se um Pedido falha, nenhum muda e `failedPreOrderId` diz qual.
// Mantido por compatibilidade: delega ao lifecycle (que valida escopo, aplica
// a transição ACTIVE→… e notifica o comprador). APPROVE exige previsão de entrega.
export async function POST(request: NextRequest) {
	try {
		const user = await requireAuth(["REPRESENTATIVE"]);

		const body: unknown = await request.json().catch(() => null);
		const parsed = bulkActionSchema.safeParse(body);
		if (!parsed.success) {
			return NextResponse.json(
				{
					error: parsed.error.issues[0]?.message ?? "Dados inválidos",
					details: parsed.error.issues,
				},
				{ status: 400 },
			);
		}
		const { preOrderIds, action, notes, deliveryForecast } = parsed.data;

		const scope = {
			representativeId: user.company?.id ?? null,
			supplierIds: await getRepresentedSupplierIds(user),
		};

		const uniqueIds = [...new Set(preOrderIds)];
		await assertRespondable(uniqueIds, scope);

		await respondMany(
			uniqueIds,
			scope,
			action === "APPROVE"
				? {
						action: "CONFIRM",
						deliveryForecast: deliveryForecast as string,
					}
				: { action: "REJECT", reason: (notes as string).trim() },
			// Os e-mails saem depois da resposta.
			after,
		);
		const updatedCount = uniqueIds.length;

		const verb = action === "APPROVE" ? "confirmado" : "recusado";
		return NextResponse.json({
			message: `${updatedCount} pedido${updatedCount > 1 ? "s" : ""} ${verb}${updatedCount > 1 ? "s" : ""} com sucesso`,
			updatedCount,
		});
	} catch (error) {
		const response = lifecycleErrorResponse(error, "Bulk action");
		const failedId = failedPreOrderId(error);
		if (!failedId) return response;
		const body: { error: string } = await response.json();
		return NextResponse.json(
			{ ...body, failedPreOrderId: failedId },
			{ status: response.status },
		);
	}
}
