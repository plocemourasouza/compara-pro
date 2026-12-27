import type { Prisma } from "@/generated/prisma";
import { type ScopeUser, scopedSupplierIds } from "@/lib/auth-scope";

type Db = Pick<
	Prisma.TransactionClient,
	"representativeSupplier" | "supplierClient"
>;

export type CarteiraRow = { id: string; representativeCompanyId: string };

/**
 * Linhas de carteira que o usuário pode ler e alterar. ADMIN: as de todos os
 * fornecedores. Agência: só as que ela possui, de fornecedor que representa
 * hoje; várias agências podem representar o mesmo fornecedor.
 */
export async function carteiraScopeWhere(user: ScopeUser) {
	const supplierCompanyId = { in: await scopedSupplierIds(user) };
	if (user.area === "ADMIN") return { supplierCompanyId };
	// Sem agência, "" não casa com nenhuma linha (undefined removeria o filtro).
	return {
		supplierCompanyId,
		representativeCompanyId: user.company?.id ?? "",
	};
}

/** A linha nomeia uma agência que não representa mais o fornecedor? */
export async function isStaleCarteiraRow(
	db: Db,
	row: CarteiraRow,
	supplierCompanyId: string,
): Promise<boolean> {
	const stillRepresents = await db.representativeSupplier.findUnique({
		where: {
			representativeCompanyId_supplierCompanyId: {
				representativeCompanyId: row.representativeCompanyId,
				supplierCompanyId,
			},
		},
		select: { id: true },
	});
	return !stillRepresents;
}

/**
 * Passa a linha parada para outra agência. "Parada" é reavaliado no próprio
 * UPDATE: `false` se a linha mudou de dono ou se a agência dela voltou a
 * representar o fornecedor desde a leitura. O `createdAt` novo invalida a comparação guardada do comprador.
 */
export async function reassignCarteiraRow(
	db: Db,
	row: CarteiraRow,
	supplierCompanyId: string,
	representativeCompanyId: string,
): Promise<boolean> {
	const { count } = await db.supplierClient.updateMany({
		where: {
			id: row.id,
			representativeCompanyId: row.representativeCompanyId,
			representativeCompany: {
				representedSuppliers: { none: { supplierCompanyId } },
			},
		},
		data: { representativeCompanyId, createdAt: new Date() },
	});
	return count > 0;
}
