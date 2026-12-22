/**
 * Puro: monta o filtro `where` de pedidos por papel.
 * ADMIN vê todos; CLIENT só os da própria empresa; REPRESENTATIVE só os
 * Pedidos da própria agência (`PreOrder.representativeId`) e de fornecedores
 * que ela ainda representa. Sem I/O — seguro para testar isolado.
 */
export type PreOrderScope = {
	clientId?: string | null;
	supplierIds?: string[];
	/** Agência do usuário REPRESENTATIVE (`user.company.id`). */
	representativeId?: string | null;
};
export type PreOrderRole = "CLIENT" | "REPRESENTATIVE" | "ADMIN";

export function preOrderScopeWhere(scope: PreOrderScope, role: PreOrderRole) {
	if (role === "ADMIN") return {};
	if (role === "CLIENT") return { clientId: scope.clientId ?? "" };
	return {
		representativeId: scope.representativeId ?? "",
		supplierId: { in: scope.supplierIds ?? [] },
	};
}

/** Agência do usuário e os fornecedores que ela representa hoje. */
export type RepresentativeScope = {
	representativeId: string | null | undefined;
	supplierIds: readonly string[];
};

/**
 * Um Pedido pertence a UMA agência. Outra agência que representa o mesmo
 * fornecedor não o lê nem responde; a agência dona que deixou de representar
 * o fornecedor também não.
 */
export function representativeOwnsPreOrder(
	scope: RepresentativeScope,
	order: { representativeId: string; supplierId: string },
): boolean {
	return (
		!!scope.representativeId &&
		order.representativeId === scope.representativeId &&
		scope.supplierIds.includes(order.supplierId)
	);
}
