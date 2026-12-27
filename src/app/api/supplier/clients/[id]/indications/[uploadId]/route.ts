import { NextResponse } from "next/server";
import { AuthError, requireAuth } from "@/lib/auth-server";
import { prisma } from "@/lib/db";
import { OptimizedProductMatcher } from "@/lib/services/optimized-product-matcher";
import { carteiraScopeWhere } from "../../../carteira-row";

export async function GET(
	request: Request,
	{ params }: { params: Promise<{ id: string; uploadId: string }> },
) {
	try {
		const { id, uploadId } = await params;
		const user = await requireAuth(["REPRESENTATIVE", "ADMIN"]);
		const requested = new URL(request.url).searchParams.get(
			"supplierCompanyId",
		);

		// As indicações são por fornecedor (preço varia). Resolve qual fornecedor:
		// o solicitado ou o primeiro que carrega o cliente. Para a agência, só
		// valem as linhas de carteira que ela possui.
		let supplierCompanyId: string | null = null;
		if (user.area === "ADMIN") {
			// Admin pode informar o fornecedor; sem param, usa o primeiro da carteira do cliente.
			supplierCompanyId =
				requested ??
				(
					await prisma.supplierClient.findFirst({
						where: { clientCompanyId: id },
						select: { supplierCompanyId: true },
					})
				)?.supplierCompanyId ??
				null;
		} else {
			const scope = await carteiraScopeWhere(user);
			// Fornecedor pedido fora do escopo cai no primeiro da carteira.
			const wanted =
				requested && scope.supplierCompanyId.in.includes(requested)
					? { supplierCompanyId: requested }
					: {};
			const link = await prisma.supplierClient.findFirst({
				where: { ...scope, ...wanted, clientCompanyId: id },
				select: { supplierCompanyId: true },
			});
			supplierCompanyId = link?.supplierCompanyId ?? null;
		}
		if (!supplierCompanyId) {
			return NextResponse.json(
				{ error: "Cliente não está na sua carteira" },
				{ status: 404 },
			);
		}

		// A demanda precisa pertencer ao cliente informado.
		const upload = await prisma.uploadHistory.findFirst({
			where: { id: uploadId, companyId: id, uploadType: "CLIENT_REQUIREMENTS" },
			select: { id: true, fileName: true, status: true },
		});
		if (!upload) {
			return NextResponse.json(
				{ error: "Demanda não encontrada" },
				{ status: 404 },
			);
		}
		if (upload.status !== "COMPLETED") {
			return NextResponse.json(
				{ error: "Demanda ainda não processada" },
				{ status: 409 },
			);
		}

		const indications = await OptimizedProductMatcher.getSupplierIndications(
			uploadId,
			supplierCompanyId,
		);

		return NextResponse.json({
			fileName: upload.fileName,
			supplierCompanyId,
			...indications,
		});
	} catch (error) {
		if (error instanceof AuthError) {
			return NextResponse.json(
				{ error: error.message },
				{ status: error.status },
			);
		}
		console.error("Supplier indications error:", error);
		return NextResponse.json(
			{ error: "Erro ao gerar indicações" },
			{ status: 500 },
		);
	}
}
