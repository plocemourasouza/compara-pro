import { type NextRequest, NextResponse } from "next/server";
import { getRepresentedSupplierIds } from "@/lib/auth-scope";
import { requireAuth } from "@/lib/auth-server";
import { lifecycleErrorResponse } from "@/lib/services/pre-order-http";
import { assertRespondable, respond } from "@/lib/services/pre-order-lifecycle";
import { bulkActionSchema } from "@/lib/validations/pre-order";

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

		let updatedCount = 0;
		for (const id of uniqueIds) {
			await respond(
				id,
				scope,
				action === "APPROVE"
					? {
							action: "CONFIRM",
							deliveryForecast: deliveryForecast as string,
						}
					: { action: "REJECT", reason: (notes as string).trim() },
			);
			updatedCount += 1;
		}

		const verb = action === "APPROVE" ? "confirmado" : "recusado";
		return NextResponse.json({
			message: `${updatedCount} pedido${updatedCount > 1 ? "s" : ""} ${verb}${updatedCount > 1 ? "s" : ""} com sucesso`,
			updatedCount,
		});
	} catch (error) {
		return lifecycleErrorResponse(error, "Bulk action");
	}
}
