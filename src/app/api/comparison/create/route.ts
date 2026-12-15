import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { AuthError, requireAuth } from "@/lib/auth-server";
import { OptimizedProductMatcher } from "@/lib/services/optimized-product-matcher";

const createComparisonSchema = z.object({
	uploadId: z.string().min(1, "Upload ID é obrigatório"),
	reuse: z.boolean().optional(),
});

export async function POST(request: NextRequest) {
	try {
		const user = await requireAuth(["CLIENT"]);

		if (!user.company) {
			return NextResponse.json(
				{ error: "Usuário deve estar associado a uma empresa" },
				{ status: 400 },
			);
		}

		const body = await request.json();

		// Validar dados de entrada
		const validationResult = createComparisonSchema.safeParse(body);
		if (!validationResult.success) {
			return NextResponse.json(
				{
					error: "Dados inválidos",
					details: validationResult.error.issues,
				},
				{ status: 400 },
			);
		}

		const { uploadId, reuse } = validationResult.data;

		// `reuse`: devolve a comparação vigente quando nada mudou desde que foi gerada.
		if (reuse) {
			const { comparisonId, reused } =
				await OptimizedProductMatcher.getOrCreateCurrentComparison(
					uploadId,
					user.company.id,
				);
			return NextResponse.json({
				success: true,
				message: reused
					? "Comparação vigente reutilizada"
					: "Comparação criada com sucesso",
				comparisonId,
				reused,
			});
		}

		const { comparisonId } = await OptimizedProductMatcher.createComparison(
			uploadId,
			user.company.id,
		);

		return NextResponse.json({
			success: true,
			message: "Comparação criada com sucesso",
			comparisonId,
		});
	} catch (error) {
		if (error instanceof AuthError) {
			return NextResponse.json(
				{ error: error.message },
				{ status: error.status },
			);
		}
		console.error("Create comparison error:", error);

		if (error instanceof Error) {
			return NextResponse.json({ error: error.message }, { status: 400 });
		}

		return NextResponse.json(
			{ error: "Erro interno do servidor" },
			{ status: 500 },
		);
	}
}
