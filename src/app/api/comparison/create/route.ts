import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { AuthError, requireAuth } from "@/lib/auth-server";
import { AppError } from "@/lib/errors";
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

		// Corpo vazio ou JSON truncado é erro do cliente: cai no 400 do schema.
		const body: unknown = await request.json().catch(() => null);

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

		// Só erro de negócio (AppError) tem mensagem escrita para o usuário.
		// Qualquer outro (Prisma, runtime) fica no log e vira 500 genérico.
		if (error instanceof AppError && error.statusCode < 500) {
			return NextResponse.json(
				{ error: error.message },
				{ status: error.statusCode },
			);
		}

		return NextResponse.json(
			{ error: "Erro interno do servidor" },
			{ status: 500 },
		);
	}
}
