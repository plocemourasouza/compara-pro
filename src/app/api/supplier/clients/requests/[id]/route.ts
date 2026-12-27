import { NextResponse } from "next/server";
import { z } from "zod";
import { getRepresentedSupplierIds } from "@/lib/auth-scope";
import { AuthError, requireAuth } from "@/lib/auth-server";
import { prisma } from "@/lib/db";
import { isStaleCarteiraRow, reassignCarteiraRow } from "../../carteira-row";

const schema = z.object({ action: z.enum(["APPROVE", "REJECT"]) });

export async function PATCH(
	request: Request,
	{ params }: { params: Promise<{ id: string }> },
) {
	try {
		const { id } = await params;
		const user = await requireAuth(["REPRESENTATIVE"]);
		const supplierIds = await getRepresentedSupplierIds(user);
		// Agência que aprova o pedido — dona do vínculo de carteira.
		const representativeCompanyId = user.company?.id;
		if (!representativeCompanyId) {
			return NextResponse.json(
				{ error: "Representante sem empresa vinculada" },
				{ status: 403 },
			);
		}

		const parsed = schema.safeParse(await request.json());
		if (!parsed.success) {
			return NextResponse.json({ error: "Ação inválida" }, { status: 400 });
		}

		const req = await prisma.supplierLinkRequest.findUnique({
			where: { id },
			include: { supplier: { select: { name: true } } },
		});
		// A solicitação pertence a um dos fornecedores representados.
		if (!req || !supplierIds.includes(req.supplierCompanyId)) {
			return NextResponse.json(
				{ error: "Solicitação não encontrada" },
				{ status: 404 },
			);
		}
		const supplierCompanyId = req.supplierCompanyId;
		if (req.status !== "PENDING") {
			return NextResponse.json(
				{ error: "Solicitação já respondida" },
				{ status: 409 },
			);
		}

		const approve = parsed.data.action === "APPROVE";

		const answered = await prisma.$transaction(async (tx) => {
			// A condição vai no próprio UPDATE: de duas respostas simultâneas, só a
			// primeira grava.
			const { count } = await tx.supplierLinkRequest.updateMany({
				where: { id, status: "PENDING" },
				data: {
					status: approve ? "APPROVED" : "REJECTED",
					respondedAt: new Date(),
				},
			});
			if (count === 0) return false;
			if (approve) {
				// Vínculo idempotente.
				const existing = await tx.supplierClient.findUnique({
					where: {
						supplierCompanyId_clientCompanyId: {
							supplierCompanyId,
							clientCompanyId: req.clientCompanyId,
						},
					},
				});
				if (
					existing &&
					(await isStaleCarteiraRow(tx, existing, supplierCompanyId))
				) {
					// A agência da linha saiu: a carteira passa para quem aprovou. O
					// pedido do comprador é o consentimento. Se ela voltou a representar
					// o fornecedor nesse meio-tempo, a linha fica como está.
					await reassignCarteiraRow(
						tx,
						existing,
						supplierCompanyId,
						representativeCompanyId,
					);
				} else if (!existing) {
					await tx.supplierClient.create({
						data: {
							supplierCompanyId,
							clientCompanyId: req.clientCompanyId,
							representativeCompanyId,
						},
					});
				}
			}
			return true;
		});
		if (!answered) {
			return NextResponse.json(
				{ error: "Solicitação já respondida" },
				{ status: 409 },
			);
		}

		// Notifica os usuários do cliente.
		const clientUsers = await prisma.user.findMany({
			where: { companyId: req.clientCompanyId, deletedAt: null },
			select: { id: true },
		});
		if (clientUsers.length) {
			await prisma.notification.createMany({
				data: clientUsers.map((u) => ({
					userId: u.id,
					type: "SYSTEM_UPDATE" as const,
					title: approve
						? "Fornecedor aprovou seu vínculo"
						: "Fornecedor recusou seu vínculo",
					message: approve
						? `${req.supplier?.name ?? "O fornecedor"} aceitou você na carteira.`
						: `${req.supplier?.name ?? "O fornecedor"} recusou a solicitação.`,
					metadata: JSON.stringify({ supplierCompanyId }),
				})),
			});
		}

		return NextResponse.json({ success: true });
	} catch (error) {
		if (error instanceof AuthError) {
			return NextResponse.json(
				{ error: error.message },
				{ status: error.status },
			);
		}
		console.error("Respond supplier request error:", error);
		return NextResponse.json(
			{ error: "Erro interno do servidor" },
			{ status: 500 },
		);
	}
}
