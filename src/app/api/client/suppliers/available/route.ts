import { NextResponse } from "next/server";
import { getCarteiraSupplierIds } from "@/lib/auth-scope";
import { AuthError, requireAuth } from "@/lib/auth-server";
import { prisma } from "@/lib/db";
import { formatters } from "@/lib/utils/masks";

// Fornecedores que o cliente pode solicitar: sem vínculo ativo (inclui os que
// ficaram sem representante) e sem solicitação pendente.
export async function GET() {
	try {
		const user = await requireAuth(["CLIENT", "ADMIN"]);
		const companyId = user.company?.id;
		if (!companyId) {
			return NextResponse.json({ suppliers: [] });
		}

		const [activeIds, pending] = await Promise.all([
			getCarteiraSupplierIds(companyId),
			prisma.supplierLinkRequest.findMany({
				where: { clientCompanyId: companyId, status: "PENDING" },
				select: { supplierCompanyId: true },
			}),
		]);
		const exclude = new Set([
			...activeIds,
			...pending.map((p) => p.supplierCompanyId),
		]);

		const suppliers = await prisma.company.findMany({
			where: { type: "SUPPLIER", deletedAt: null, id: { notIn: [...exclude] } },
			orderBy: { name: "asc" },
			select: { id: true, name: true, cnpj: true, city: true, state: true },
		});

		return NextResponse.json({
			suppliers: suppliers.map((s) => ({
				...s,
				cnpj: formatters.redactCnpj(s.cnpj),
			})),
		});
	} catch (error) {
		if (error instanceof AuthError) {
			return NextResponse.json(
				{ error: error.message },
				{ status: error.status },
			);
		}
		console.error("Available suppliers error:", error);
		return NextResponse.json(
			{ error: "Erro interno do servidor" },
			{ status: 500 },
		);
	}
}
