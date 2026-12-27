/**
 * Puro: monta o filtro `where` de pedidos que o papel pode RESPONDER/alterar
 * (para leitura use `preOrderReadScopeWhere`).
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
 * o fornecedor não o responde (a leitura é `representativeReadsPreOrder`).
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

/**
 * Recorte de LEITURA (histórico): a agência continua lendo os próprios Pedidos
 * depois de deixar de representar o fornecedor. Nunca usar para responder ou
 * alterar Pedido — isso é `preOrderScopeWhere` / `representativeOwnsPreOrder`.
 */
export function preOrderReadScopeWhere(
	scope: PreOrderScope,
	role: PreOrderRole,
) {
	if (role === "REPRESENTATIVE") {
		return { representativeId: scope.representativeId ?? "" };
	}
	return preOrderScopeWhere(scope, role);
}

/** A agência pode ler este Pedido? Basta ser a dona. */
export function representativeReadsPreOrder(
	scope: PreOrderScope,
	order: { representativeId: string },
): boolean {
	return (
		Boolean(scope.representativeId) &&
		order.representativeId === scope.representativeId
	);
}

type AgencySupplier = {
	representativeCompanyId: string;
	supplierCompanyId: string;
};

/**
 * Linhas de carteira que ainda valem para negócio novo: a agência da linha
 * continua representando aquele fornecedor.
 */
export function representedCarteira<T extends AgencySupplier>(
	carteira: readonly T[],
	links: readonly AgencySupplier[],
): T[] {
	const key = (row: AgencySupplier) =>
		JSON.stringify([row.representativeCompanyId, row.supplierCompanyId]);
	const active = new Set(links.map(key));
	return carteira.filter((row) => active.has(key(row)));
}
