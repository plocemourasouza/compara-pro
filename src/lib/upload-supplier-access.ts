import { getRepresentedSupplierIds, type ScopeUser } from "@/lib/auth-scope";
import { AuthError } from "@/lib/auth-server";
import { prisma } from "@/lib/db";

/**
 * Who may send a price list for a supplier: the agency that represents it, or
 * an ADMIN for any existing supplier. Returns the authorized company id;
 * otherwise throws a 403 whose message can be shown to the user.
 */
export async function assertCanUploadForSupplier(
	user: ScopeUser,
	supplierCompanyId: string | null,
): Promise<string> {
	if (!supplierCompanyId) throw new AuthError("Selecione um fornecedor", 403);

	if (user.area === "REPRESENTATIVE") {
		const ids = await getRepresentedSupplierIds(user);
		if (!ids.includes(supplierCompanyId)) {
			throw new AuthError("Selecione um fornecedor que você representa", 403);
		}
		return supplierCompanyId;
	}

	if (user.area !== "ADMIN") throw new AuthError("Acesso negado", 403);
	const supplier = await prisma.company.findFirst({
		where: { id: supplierCompanyId, type: "SUPPLIER", deletedAt: null },
		select: { id: true },
	});
	if (!supplier) throw new AuthError("Fornecedor inválido", 403);
	return supplierCompanyId;
}
