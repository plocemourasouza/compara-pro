import { NextResponse } from "next/server";
import { z } from "zod";
import { AuthError, requireAuth } from "@/lib/auth-server";
import { prisma } from "@/lib/db";

type RouteParams = { params: Promise<{ userId: string }> };

const putSchema = z.object({ supplierCompanyIds: z.array(z.string()) });

// Resolve a AGÊNCIA (Company type REPRESENTATIVE) do usuário. A representação é
// por agência: editar pelos usuários afeta toda a agência (todos compartilham).
async function resolveAgencyId(userId: string) {
	const target = await prisma.user.findUnique({
		where: { id: userId },
		select: { companyId: true, company: { select: { type: true } } },
	});
	return target?.company?.type === "REPRESENTATIVE"
		? (target.companyId ?? null)
		: null;
}

// Lista todas as empresas fornecedoras + quais estão vinculadas ao representante.
export async function GET(_request: Request, { params }: RouteParams) {
	try {
		await requireAuth(["ADMIN"]);
		const { userId } = await params;
		const agencyId = await resolveAgencyId(userId);
		if (!agencyId) {
			return NextResponse.json(
				{ error: "Representante não encontrado" },
				{ status: 404 },
			);
		}

		const [all, links] = await Promise.all([
			prisma.company.findMany({
				where: { type: "SUPPLIER", deletedAt: null },
				select: { id: true, name: true },
				orderBy: { name: "asc" },
			}),
			prisma.representativeSupplier.findMany({
				where: { representativeCompanyId: agencyId },
				select: { supplierCompanyId: true },
			}),
		]);

		return NextResponse.json({
			all,
			linked: links.map((l) => l.supplierCompanyId),
		});
	} catch (error) {
		if (error instanceof AuthError) {
			return NextResponse.json(
				{ error: error.message },
				{ status: error.status },
			);
		}
		console.error("Get representative suppliers error:", error);
		return NextResponse.json(
			{ error: "Erro interno do servidor" },
			{ status: 500 },
		);
	}
}

// Define o conjunto completo de fornecedores que o representante representa.
export async function PUT(request: Request, { params }: RouteParams) {
	try {
		await requireAuth(["ADMIN"]);
		const { userId } = await params;
		const agencyId = await resolveAgencyId(userId);
		if (!agencyId) {
			return NextResponse.json(
				{ error: "Representante não encontrado" },
				{ status: 404 },
			);
		}

		const parsed = putSchema.safeParse(await request.json());
		if (!parsed.success) {
			return NextResponse.json({ error: "Dados inválidos" }, { status: 400 });
		}
		const desired = [...new Set(parsed.data.supplierCompanyIds)];

		// Garante que todos os ids são empresas fornecedoras válidas.
		const valid = await prisma.company.findMany({
			where: { id: { in: desired }, type: "SUPPLIER", deletedAt: null },
			select: { id: true },
		});
		const validIds = valid.map((c) => c.id);
		const keep = validIds.length ? validIds : ["__none__"];

		// Só a agência dona responde um Pedido, e só enquanto representa o
		// fornecedor: tirá-lo dela com Pedido em análise o deixaria sem resposta.
		// Contagem e exclusão na mesma transação, com os vínculos da agência
		// travados: a criação de Pedido lê o vínculo com FOR SHARE, na mesma ordem
		// de supplierId (COLLATE "C" = ordenação do JavaScript).
		const blocked = await prisma.$transaction(async (tx) => {
			await tx.$queryRaw`SELECT "id" FROM "representative_suppliers" WHERE "representativeCompanyId" = ${agencyId} ORDER BY "supplierCompanyId" COLLATE "C" FOR UPDATE`;
			const removed = await tx.representativeSupplier.findMany({
				where: {
					representativeCompanyId: agencyId,
					supplierCompanyId: { notIn: keep },
				},
				select: { supplierCompanyId: true },
			});
			if (removed.length > 0) {
				const removedIds = removed.map((link) => link.supplierCompanyId);
				const openOrders = await tx.preOrder.count({
					where: {
						representativeId: agencyId,
						supplierId: { in: removedIds },
						status: "ACTIVE",
						deletedAt: null,
					},
				});
				if (openOrders > 0) return true;
				// Apaga só o que foi contado.
				await tx.representativeSupplier.deleteMany({
					where: {
						representativeCompanyId: agencyId,
						supplierCompanyId: { in: removedIds },
					},
				});
			}
			await tx.representativeSupplier.createMany({
				data: validIds.map((supplierCompanyId) => ({
					representativeCompanyId: agencyId,
					supplierCompanyId,
				})),
				skipDuplicates: true,
			});
			return false;
		});
		if (blocked) {
			return NextResponse.json(
				{
					error:
						"Há pedidos em análise de fornecedores que seriam desvinculados. Eles precisam ser respondidos antes.",
				},
				{ status: 409 },
			);
		}

		return NextResponse.json({ success: true, linked: validIds });
	} catch (error) {
		if (error instanceof AuthError) {
			return NextResponse.json(
				{ error: error.message },
				{ status: error.status },
			);
		}
		console.error("Set representative suppliers error:", error);
		return NextResponse.json(
			{ error: "Erro interno do servidor" },
			{ status: 500 },
		);
	}
}
