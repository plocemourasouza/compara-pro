import { Prisma } from "@/generated/prisma";
import { prisma } from "@/lib/db";
import { calcItemSavings } from "@/lib/savings";
import { preOrderReadScopeWhere } from "@/lib/services/pre-order-scope";

/**
 * Builder único dos insights de dashboard, escopado por área. ADMIN vê tudo;
 * REPRESENTATIVE vê os próprios Pedidos e o portfólio dos fornecedores que
 * representa hoje; CLIENT vê a própria empresa.
 * Os endpoints (/api/{admin,supplier,client}/dashboard/insights) são chamadores
 * finos: resolvem auth + escopo e delegam aqui. Uma só implementação de funil,
 * tendência, GMV, economia, matching, atenção e leaderboards.
 */

const TREND_DAYS = 30;
const LOW_CONFIDENCE = 0.7;
const AGING_DAYS = 7;
const LEADERBOARD_SIZE = 5;
const TOP_SUPPLIERS = 6;

export type InsightsScope =
	| { kind: "admin" }
	| {
			kind: "representative";
			supplierCompanyIds: string[];
			/**
			 * Agência do usuário. Um fornecedor pode ter várias agências e cada
			 * Pedido é de uma só (`PreOrder.representativeId`). Ausente = suporte
			 * do ADMIN, que vê os Pedidos de todas as agências.
			 */
			representativeCompanyId?: string;
	  }
	| { kind: "client"; clientCompanyId: string };

export interface FunnelData {
	requirementUploads: number;
	comparisons: number;
	preOrdersCreated: number;
	/** Confirmados: FINALIZED + PARTIAL, como os cards dos painéis. */
	preOrdersFinalized: number;
}

export interface TrendPoint {
	date: string;
	repUploads: number;
	clientUploads: number;
	preOrders: number;
}

export interface GmvData {
	totalPreOrderValue: number;
	finalizedValue: number;
	openValue: number;
	approvalRatePct: number | null;
}

export interface SavingsData {
	finalizedSavings: number;
	itemsWithBaseline: number;
	/** Economia estimada a partir das comparações (só CLIENT). */
	estimatedSavings?: number;
}

export interface MatchingData {
	totalProducts: number;
	matchedProducts: number;
	matchRatePct: number | null;
	byType: { SKU: number; CODE: number; NAME: number; MANUAL: number };
	lowConfidenceCount: number;
}

export interface AttentionData {
	pendingLinkRequests: number;
	agingLinkRequests: number;
	activePreOrders: number;
	listsBreakdown: {
		representatives: number;
		suppliers: number;
		products: number;
		totalValue: number;
	};
	preOrdersBreakdown: {
		clients: number;
		suppliers: number;
		products: number;
		totalValue: number;
	};
	/** Comparações sem pedido gerado (só CLIENT). */
	comparisonsNotConverted?: number;
}

export interface SupplierBarDatum {
	supplierId: string;
	name: string;
	total: number;
	products: Array<{ name: string; value: number }>;
}

export interface LeaderboardsData {
	topRepresentatives: Array<{
		representativeId: string;
		name: string;
		finalizedValue: number;
	}>;
	topClients: Array<{ companyId: string; name: string; spend: number }>;
	topSuppliers: Array<{
		supplierId: string;
		name: string;
		finalizedValue: number;
	}>;
}

export interface UploadHealthData {
	total: number;
	failed: number;
	failedRatePct: number | null;
	totalErrorRows: number;
}

export interface DashboardInsights {
	funnel: FunnelData;
	trend: TrendPoint[];
	gmv: GmvData;
	savings: SavingsData;
	matching: MatchingData;
	attention: AttentionData;
	leaderboards: LeaderboardsData;
	uploadHealth: UploadHealthData;
	supplierBars: SupplierBarDatum[];
}

/** percent helper que falha seguro para null em denominador zero (UI "—"). */
export function pct(numerator: number, denominator: number): number | null {
	if (denominator <= 0) return null;
	return Math.round((numerator / denominator) * 1000) / 10;
}

/** Chave yyyy-mm-dd em UTC (mesmo tratamento de datas do resto do app). */
export function dayKey(d: Date): string {
	return d.toISOString().slice(0, 10);
}

function trendWindow(now: Date): { windowStart: Date; agingBefore: Date } {
	const windowStart = new Date(now.getTime() - (TREND_DAYS - 1) * 86_400_000);
	windowStart.setHours(0, 0, 0, 0);
	const agingBefore = new Date(now.getTime() - AGING_DAYS * 86_400_000);
	return { windowStart, agingBefore };
}

/** Pré-preenche os 30 dias para o gráfico não ter buracos. */
function emptyTrendMap(windowStart: Date): Map<string, TrendPoint> {
	const map = new Map<string, TrendPoint>();
	for (let i = 0; i < TREND_DAYS; i++) {
		const d = new Date(windowStart.getTime() + i * 86_400_000);
		map.set(dayKey(d), {
			date: dayKey(d),
			repUploads: 0,
			clientUploads: 0,
			preOrders: 0,
		});
	}
	return map;
}

function emptyAttention(): AttentionData {
	return {
		pendingLinkRequests: 0,
		agingLinkRequests: 0,
		activePreOrders: 0,
		listsBreakdown: {
			representatives: 0,
			suppliers: 0,
			products: 0,
			totalValue: 0,
		},
		preOrdersBreakdown: {
			clients: 0,
			suppliers: 0,
			products: 0,
			totalValue: 0,
		},
	};
}

function emptyLeaderboards(): LeaderboardsData {
	return { topRepresentatives: [], topClients: [], topSuppliers: [] };
}

type PartialAcceptedRow = {
	totalPrice: number;
	preOrder: { supplierId: string; clientId: string; representativeId: string };
};

/** Itens ATENDIDOS de Pedidos Parciais: só eles contam como valor confirmado. */
function fetchPartialAccepted(
	preOrderWhere: Prisma.PreOrderWhereInput,
): Promise<PartialAcceptedRow[]> {
	return prisma.preOrderItem.findMany({
		where: {
			status: "ACCEPTED",
			deletedAt: null,
			preOrder: { ...preOrderWhere, status: "PARTIAL" },
		},
		select: {
			totalPrice: true,
			preOrder: {
				select: { supplierId: true, clientId: true, representativeId: true },
			},
		},
	});
}

function sumPartial(rows: PartialAcceptedRow[]): number {
	return rows.reduce((sum, r) => sum + (Number(r.totalPrice) || 0), 0);
}

/** Soma o valor atendido dos Parciais ao groupBy de FINALIZED, reordena e limita. */
function mergePartialTotals<
	K extends "supplierId" | "clientId" | "representativeId",
>(
	key: K,
	raw: Array<Record<K, string> & { _sum: { totalAmount: number | null } }>,
	partial: PartialAcceptedRow[],
	limit?: number,
): Array<Record<K, string> & { _sum: { totalAmount: number } }> {
	const totals = new Map<string, number>();
	for (const r of raw) {
		totals.set(
			r[key],
			(totals.get(r[key]) ?? 0) + (Number(r._sum.totalAmount) || 0),
		);
	}
	for (const r of partial) {
		const id = r.preOrder[key];
		totals.set(id, (totals.get(id) ?? 0) + (Number(r.totalPrice) || 0));
	}
	const merged = [...totals.entries()]
		.sort((a, b) => b[1] - a[1])
		.map(
			([id, total]) =>
				({ [key]: id, _sum: { totalAmount: total } }) as Record<K, string> & {
					_sum: { totalAmount: number };
				},
		);
	return limit === undefined ? merged : merged.slice(0, limit);
}

/** Itens confirmados para economia: Confirmados + atendidos de Parciais. */
function confirmedItemsWhere(
	preOrderWhere: Prisma.PreOrderWhereInput,
): Prisma.PreOrderItemWhereInput {
	return {
		baselinePrice: { not: null },
		deletedAt: null,
		OR: [
			{ preOrder: { ...preOrderWhere, status: "FINALIZED" } },
			{
				status: "ACCEPTED",
				preOrder: { ...preOrderWhere, status: "PARTIAL" },
			},
		],
	};
}

/** Reduz itens finalizados (baseline − preço) × qtd via helper único de economia. */
function sumFinalizedSavings(
	items: Array<{
		baselinePrice: number | null;
		price: number;
		quantity: number;
	}>,
): number {
	let total = 0;
	for (const item of items) {
		total += calcItemSavings(item.baselinePrice, item.price, item.quantity);
	}
	return total;
}

/** Barras de fornecedor: top N por valor finalizado, empilhados pelos 10 produtos
 * de maior valor. `orderFilter` recorta os Pedidos (rep). */
async function buildSupplierBars(
	orderFilter?: Prisma.PreOrderWhereInput,
): Promise<SupplierBarDatum[]> {
	const poItems = await prisma.preOrderItem.findMany({
		where: orderFilter ? { preOrder: orderFilter } : undefined,
		select: {
			totalPrice: true,
			matchId: true,
			preOrder: { select: { supplierId: true } },
		},
	});
	const bySupplier = new Map<
		string,
		{ total: number; products: Map<string, number> }
	>();
	for (const it of poItems) {
		const sid = it.preOrder.supplierId;
		const val = Number(it.totalPrice) || 0;
		if (val === 0) continue;
		const entry = bySupplier.get(sid) ?? { total: 0, products: new Map() };
		entry.total += val;
		const key = it.matchId ?? "__none__";
		entry.products.set(key, (entry.products.get(key) ?? 0) + val);
		bySupplier.set(sid, entry);
	}
	const rankedSuppliers = [...bySupplier.entries()]
		.sort((a, b) => b[1].total - a[1].total)
		.slice(0, TOP_SUPPLIERS);
	const supplierTopMatches = new Set<string>();
	const rankedTop10 = rankedSuppliers.map(([id, agg]) => {
		const top10 = [...agg.products.entries()]
			.filter(([k]) => k !== "__none__")
			.sort((a, b) => b[1] - a[1])
			.slice(0, 10);
		for (const [mid] of top10) supplierTopMatches.add(mid);
		return { id, total: agg.total, top10 };
	});
	const [supplierCompanies, supplierMatches] = await Promise.all([
		rankedSuppliers.length
			? prisma.company.findMany({
					where: { id: { in: rankedSuppliers.map(([id]) => id) } },
					select: { id: true, name: true },
				})
			: Promise.resolve([] as { id: string; name: string }[]),
		supplierTopMatches.size
			? prisma.comparisonMatch.findMany({
					where: { id: { in: [...supplierTopMatches] } },
					select: { id: true, clientProduct: { select: { name: true } } },
				})
			: Promise.resolve(
					[] as { id: string; clientProduct: { name: string } }[],
				),
	]);
	const supplierNameById = new Map(
		supplierCompanies.map((c) => [c.id, c.name]),
	);
	const productNameByMatch = new Map(
		supplierMatches.map((m) => [m.id, m.clientProduct.name]),
	);
	return rankedTop10.map((s) => ({
		supplierId: s.id,
		name: supplierNameById.get(s.id) || "Fornecedor",
		total: s.total,
		products: s.top10.map(([mid, value]) => ({
			name: productNameByMatch.get(mid) || "Produto",
			value,
		})),
	}));
}

/**
 * Comparação mais recente de cada lista do cliente. Rodadas antigas da mesma
 * demanda não entram de novo em taxa, funil nem economia estimada.
 */
function fetchLatestComparisons(clientCompanyId: string) {
	return prisma.comparison.findMany({
		where: { clientId: clientCompanyId },
		distinct: ["clientUploadId"],
		orderBy: [{ clientUploadId: "asc" }, { createdAt: "desc" }],
		select: { id: true, totalProducts: true },
	});
}

/**
 * Economia estimada: (preço-alvo − melhor preço) × quantidade, somada sobre os
 * itens com preço-alvo dessas comparações. Item sem quantidade conta 1 unidade,
 * como na criação do Pedido. Mesma conta de `calcItemSavings`, agregada no
 * banco: o painel consulta isso a cada poucos segundos e a soma devolve uma
 * linha, em vez de carregar todos os itens de todas as listas.
 */
async function sumEstimatedSavings(comparisonIds: string[]): Promise<number> {
	if (comparisonIds.length === 0) return 0;
	const rows = await prisma.$queryRaw<{ total: number | null }[]>`
		SELECT COALESCE(
			SUM(
				GREATEST(up."targetPrice" - cm."bestPrice", 0) * COALESCE(up."quantity", 1)
			),
			0
		) AS total
		FROM "comparison_matches" cm
		JOIN "uploaded_products" up ON up."id" = cm."clientProductId"
		WHERE cm."comparisonId" IN (${Prisma.join(comparisonIds)})
			AND up."targetPrice" IS NOT NULL
			AND cm."bestPrice" IS NOT NULL
	`;
	return Number(rows[0]?.total) || 0;
}

/**
 * Números do comprador na base por lista, a mesma dos insights: comparações
 * (uma por lista, a mais recente) e a economia estimada delas.
 */
export async function summarizeClientComparisons(
	clientCompanyId: string,
): Promise<{ comparisons: number; estimatedSavings: number }> {
	if (!clientCompanyId) return { comparisons: 0, estimatedSavings: 0 };
	const latest = await fetchLatestComparisons(clientCompanyId);
	return {
		comparisons: latest.length,
		estimatedSavings: await sumEstimatedSavings(latest.map((row) => row.id)),
	};
}

export async function buildDashboardInsights(
	scope: InsightsScope,
): Promise<DashboardInsights> {
	if (scope.kind === "admin") return buildAdminInsights();
	if (scope.kind === "representative") {
		return buildRepresentativeInsights(
			scope.supplierCompanyIds,
			scope.representativeCompanyId,
		);
	}
	return buildClientInsights(scope.clientCompanyId);
}

// ───────────────────────────── ADMIN (paridade) ────────────────────────────

async function buildAdminInsights(): Promise<DashboardInsights> {
	const now = new Date();
	const { windowStart, agingBefore } = trendWindow(now);

	const [
		requirementUploads,
		comparisons,
		preOrdersCreated,
		preOrdersByStatus,
		gmvTotal,
		gmvFinalized,
		gmvOpen,
		savingsItems,
		comparisonTotals,
		matchesByType,
		lowConfidenceCount,
		pendingLinkRequests,
		agingLinkRequests,
		finalizedByRepresentativeBase,
		repLinks,
		topClientsBase,
		uploadsTotal,
		uploadsFailed,
		errorRowsAgg,
		uploadRows,
		preOrderRows,
		activeListSuppliers,
		activeCatalogCount,
		activeCatalogValue,
		activePoClients,
		activePoSuppliers,
		activePoItems,
		partialAccepted,
	] = await Promise.all([
		prisma.uploadHistory.count({
			where: { uploadType: "CLIENT_REQUIREMENTS" },
		}),
		prisma.comparison.count(),
		prisma.preOrder.count(),
		prisma.preOrder.groupBy({ by: ["status"], _count: { status: true } }),
		prisma.preOrder.aggregate({ _sum: { totalAmount: true } }),
		prisma.preOrder.aggregate({
			_sum: { totalAmount: true },
			where: { status: "FINALIZED" },
		}),
		prisma.preOrder.aggregate({
			_sum: { totalAmount: true },
			where: { status: "ACTIVE" },
		}),
		prisma.preOrderItem.findMany({
			where: confirmedItemsWhere({}),
			select: { baselinePrice: true, price: true, quantity: true },
		}),
		prisma.comparison.aggregate({
			_sum: { totalProducts: true, matchedProducts: true },
		}),
		prisma.comparisonMatch.groupBy({
			by: ["matchType"],
			_count: { matchType: true },
		}),
		prisma.comparisonMatch.count({
			where: { confidence: { lt: LOW_CONFIDENCE } },
		}),
		prisma.supplierLinkRequest.count({ where: { status: "PENDING" } }),
		prisma.supplierLinkRequest.count({
			where: { status: "PENDING", createdAt: { lt: agingBefore } },
		}),
		// Cada Pedido pertence a uma única agência (PreOrder.representativeId).
		prisma.preOrder.groupBy({
			by: ["representativeId"],
			_sum: { totalAmount: true },
			where: { status: "FINALIZED" },
		}),
		prisma.representativeSupplier.findMany({
			select: { representativeCompanyId: true, supplierCompanyId: true },
		}),
		prisma.preOrder.groupBy({
			by: ["clientId"],
			_sum: { totalAmount: true },
			where: { status: "FINALIZED" },
		}),
		prisma.uploadHistory.count(),
		prisma.uploadHistory.count({ where: { status: "FAILED" } }),
		prisma.uploadHistory.aggregate({ _sum: { errorRows: true } }),
		prisma.uploadHistory.findMany({
			where: { uploadedAt: { gte: windowStart } },
			select: { uploadedAt: true, uploadType: true },
		}),
		prisma.preOrder.findMany({
			where: { createdAt: { gte: windowStart } },
			select: { createdAt: true },
		}),
		prisma.uploadHistory.groupBy({
			by: ["companyId"],
			where: { isActive: true, uploadType: "SUPPLIER_PRODUCTS" },
		}),
		prisma.product.count({ where: { isActive: true, deletedAt: null } }),
		prisma.product.aggregate({
			_sum: { price: true },
			where: { isActive: true, deletedAt: null },
		}),
		prisma.preOrder.groupBy({ by: ["clientId"], where: { status: "ACTIVE" } }),
		prisma.preOrder.groupBy({
			by: ["supplierId"],
			where: { status: "ACTIVE" },
		}),
		prisma.preOrderItem.count({ where: { preOrder: { status: "ACTIVE" } } }),
		fetchPartialAccepted({}),
	]);

	const topRepresentativesRaw = mergePartialTotals(
		"representativeId",
		finalizedByRepresentativeBase,
		partialAccepted,
		LEADERBOARD_SIZE,
	);
	const topClientsRaw = mergePartialTotals(
		"clientId",
		topClientsBase,
		partialAccepted,
		LEADERBOARD_SIZE,
	);

	const statusCount = (s: "ACTIVE" | "FINALIZED" | "PARTIAL" | "REJECTED") =>
		preOrdersByStatus.find((p) => p.status === s)?._count.status || 0;
	const finalized = statusCount("FINALIZED");
	const partial = statusCount("PARTIAL");
	const rejected = statusCount("REJECTED");
	const active = statusCount("ACTIVE");

	const activeListSupplierIds = new Set(
		activeListSuppliers.map((r) => r.companyId),
	);
	const activeListReps = new Set(
		repLinks
			.filter((l) => activeListSupplierIds.has(l.supplierCompanyId))
			.map((l) => l.representativeCompanyId),
	).size;

	// Nomes (batch) para os rankings de representantes + clientes.
	const rankedCompanyIds = [
		...new Set([
			...topRepresentativesRaw.map((r) => r.representativeId),
			...topClientsRaw.map((r) => r.clientId),
		]),
	];
	const rankedCompanies = rankedCompanyIds.length
		? await prisma.company.findMany({
				where: { id: { in: rankedCompanyIds } },
				select: { id: true, name: true },
			})
		: [];
	const companyNameById = new Map(rankedCompanies.map((c) => [c.id, c.name]));
	const topRepresentatives = topRepresentativesRaw
		.filter((r) => r._sum.totalAmount > 0)
		.map((r) => ({
			representativeId: r.representativeId,
			name: companyNameById.get(r.representativeId) || "Representante",
			finalizedValue: r._sum.totalAmount,
		}));
	const topClients = topClientsRaw.map((r) => ({
		companyId: r.clientId,
		name: companyNameById.get(r.clientId) || "Empresa não encontrada",
		spend: Number(r._sum.totalAmount) || 0,
	}));

	const typeCount = (t: "SKU" | "CODE" | "NAME" | "MANUAL") =>
		matchesByType.find((m) => m.matchType === t)?._count.matchType || 0;

	const trendMap = emptyTrendMap(windowStart);
	for (const row of uploadRows) {
		const b = trendMap.get(dayKey(row.uploadedAt));
		if (!b) continue;
		if (row.uploadType === "SUPPLIER_PRODUCTS") b.repUploads += 1;
		else if (row.uploadType === "CLIENT_REQUIREMENTS") b.clientUploads += 1;
	}
	for (const row of preOrderRows) {
		const b = trendMap.get(dayKey(row.createdAt));
		if (b) b.preOrders += 1;
	}
	const trend = [...trendMap.values()];

	const totalProducts = comparisonTotals._sum.totalProducts || 0;
	const matchedProducts = comparisonTotals._sum.matchedProducts || 0;
	const finalizedSavings = sumFinalizedSavings(savingsItems);

	return {
		funnel: {
			requirementUploads,
			comparisons,
			preOrdersCreated,
			preOrdersFinalized: finalized + partial,
		},
		trend,
		gmv: {
			totalPreOrderValue: Number(gmvTotal._sum.totalAmount) || 0,
			finalizedValue:
				(Number(gmvFinalized._sum.totalAmount) || 0) +
				sumPartial(partialAccepted),
			openValue: Number(gmvOpen._sum.totalAmount) || 0,
			approvalRatePct: pct(finalized + partial, finalized + partial + rejected),
		},
		savings: { finalizedSavings, itemsWithBaseline: savingsItems.length },
		matching: {
			totalProducts,
			matchedProducts,
			matchRatePct: pct(matchedProducts, totalProducts),
			byType: {
				SKU: typeCount("SKU"),
				CODE: typeCount("CODE"),
				NAME: typeCount("NAME"),
				MANUAL: typeCount("MANUAL"),
			},
			lowConfidenceCount,
		},
		attention: {
			pendingLinkRequests,
			agingLinkRequests,
			activePreOrders: active,
			listsBreakdown: {
				representatives: activeListReps,
				suppliers: activeListSuppliers.length,
				products: activeCatalogCount,
				totalValue: Number(activeCatalogValue._sum.price) || 0,
			},
			preOrdersBreakdown: {
				clients: activePoClients.length,
				suppliers: activePoSuppliers.length,
				products: activePoItems,
				totalValue: Number(gmvOpen._sum.totalAmount) || 0,
			},
		},
		leaderboards: { topRepresentatives, topClients, topSuppliers: [] },
		uploadHealth: {
			total: uploadsTotal,
			failed: uploadsFailed,
			failedRatePct: pct(uploadsFailed, uploadsTotal),
			totalErrorRows: errorRowsAgg._sum.errorRows || 0,
		},
		supplierBars: [],
	};
}

// ───────────────────────────── REPRESENTANTE ────────────────────────────────

async function buildRepresentativeInsights(
	ids: string[],
	representativeCompanyId?: string,
): Promise<DashboardInsights> {
	// Sem fornecedores hoje, a agência ainda tem o histórico dos próprios Pedidos.
	if (ids.length === 0 && !representativeCompanyId) return zeroedInsights();

	const now = new Date();
	const { windowStart, agingBefore } = trendWindow(now);
	// Pedidos seguem o recorte de leitura (preOrderReadScopeWhere): os da própria
	// agência. Sem agência (suporte do ADMIN), os dos fornecedores do escopo.
	// Carteira, catálogo, envios e solicitações seguem os vínculos atuais (`ids`).
	const orderWhere: Prisma.PreOrderWhereInput = representativeCompanyId
		? preOrderReadScopeWhere(
				{ representativeId: representativeCompanyId },
				"REPRESENTATIVE",
			)
		: { supplierId: { in: ids } };
	const portfolio = await prisma.supplierClient.findMany({
		where: {
			supplierCompanyId: { in: ids },
			// Outra agência do mesmo fornecedor tem a própria carteira.
			...(representativeCompanyId ? { representativeCompanyId } : {}),
		},
		select: { supplierCompanyId: true, clientCompanyId: true },
	});
	const clientsBySupplier = new Map<string, string[]>();
	for (const row of portfolio) {
		const clients = clientsBySupplier.get(row.supplierCompanyId) ?? [];
		clients.push(row.clientCompanyId);
		clientsBySupplier.set(row.supplierCompanyId, clients);
	}
	const portfolioClientIds = [
		...new Set(portfolio.map((row) => row.clientCompanyId)),
	];
	const demandWhere: Prisma.UploadedProductWhereInput = {
		upload: {
			uploadType: "CLIENT_REQUIREMENTS",
			companyId: { in: portfolioClientIds },
		},
	};
	// Para a agência vale o par fornecedor×cliente da própria carteira: o mesmo
	// comprador pode ser dela por um fornecedor e de outra agência por outro.
	// Sem carteira, o OR vazio não casa com nenhum match.
	const matchReach: Prisma.ComparisonMatchWhereInput = representativeCompanyId
		? {
				OR: [...clientsBySupplier].map(([supplierCompanyId, clientIds]) => ({
					supplierMatches: { some: { supplierCompanyId, isActive: true } },
					comparison: { clientId: { in: clientIds } },
				})),
			}
		: {
				supplierMatches: {
					some: { supplierCompanyId: { in: ids }, isActive: true },
				},
			};

	const [
		clientLists,
		comparisons,
		preOrdersCreated,
		preOrdersByStatus,
		gmvTotal,
		gmvFinalized,
		gmvOpen,
		savingsItems,
		matchesByType,
		lowConfidenceCount,
		pendingLinkRequests,
		agingLinkRequests,
		topSuppliersBase,
		topClientsBase,
		uploadsTotal,
		uploadsFailed,
		errorRowsAgg,
		uploadRows,
		preOrderRows,
		activeListSuppliers,
		activeCatalogCount,
		activeCatalogValue,
		activePoClients,
		activePoSuppliers,
		activePoItems,
		supplierBars,
		demandItems,
		coveredDemandItems,
		partialAccepted,
	] = await Promise.all([
		prisma.uploadHistory.count({
			where: {
				companyId: { in: portfolioClientIds },
				uploadType: "CLIENT_REQUIREMENTS",
			},
		}),
		prisma.comparison.count({
			where: { matches: { some: matchReach } },
		}),
		prisma.preOrder.count({ where: orderWhere }),
		prisma.preOrder.groupBy({
			by: ["status"],
			_count: { status: true },
			where: orderWhere,
		}),
		prisma.preOrder.aggregate({
			_sum: { totalAmount: true },
			where: orderWhere,
		}),
		prisma.preOrder.aggregate({
			_sum: { totalAmount: true },
			where: { ...orderWhere, status: "FINALIZED" },
		}),
		prisma.preOrder.aggregate({
			_sum: { totalAmount: true },
			where: { ...orderWhere, status: "ACTIVE" },
		}),
		prisma.preOrderItem.findMany({
			where: confirmedItemsWhere(orderWhere),
			select: { baselinePrice: true, price: true, quantity: true },
		}),
		prisma.comparisonMatch.groupBy({
			by: ["matchType"],
			_count: { matchType: true },
			where: matchReach,
		}),
		prisma.comparisonMatch.count({
			where: { ...matchReach, confidence: { lt: LOW_CONFIDENCE } },
		}),
		prisma.supplierLinkRequest.count({
			where: { supplierCompanyId: { in: ids }, status: "PENDING" },
		}),
		prisma.supplierLinkRequest.count({
			where: {
				supplierCompanyId: { in: ids },
				status: "PENDING",
				createdAt: { lt: agingBefore },
			},
		}),
		prisma.preOrder.groupBy({
			by: ["supplierId"],
			_sum: { totalAmount: true },
			where: { ...orderWhere, status: "FINALIZED" },
		}),
		prisma.preOrder.groupBy({
			by: ["clientId"],
			_sum: { totalAmount: true },
			where: { ...orderWhere, status: "FINALIZED" },
		}),
		prisma.uploadHistory.count({ where: { companyId: { in: ids } } }),
		prisma.uploadHistory.count({
			where: { companyId: { in: ids }, status: "FAILED" },
		}),
		prisma.uploadHistory.aggregate({
			_sum: { errorRows: true },
			where: { companyId: { in: ids } },
		}),
		prisma.uploadHistory.findMany({
			where: { companyId: { in: ids }, uploadedAt: { gte: windowStart } },
			select: { uploadedAt: true, uploadType: true },
		}),
		prisma.preOrder.findMany({
			where: { ...orderWhere, createdAt: { gte: windowStart } },
			select: { createdAt: true },
		}),
		prisma.uploadHistory.groupBy({
			by: ["companyId"],
			where: {
				companyId: { in: ids },
				isActive: true,
				uploadType: "SUPPLIER_PRODUCTS",
			},
		}),
		prisma.product.count({
			where: { companyId: { in: ids }, isActive: true, deletedAt: null },
		}),
		prisma.product.aggregate({
			_sum: { price: true },
			where: { companyId: { in: ids }, isActive: true, deletedAt: null },
		}),
		prisma.preOrder.groupBy({
			by: ["clientId"],
			where: { ...orderWhere, status: "ACTIVE" },
		}),
		prisma.preOrder.groupBy({
			by: ["supplierId"],
			where: { ...orderWhere, status: "ACTIVE" },
		}),
		prisma.preOrderItem.count({
			where: { preOrder: { ...orderWhere, status: "ACTIVE" } },
		}),
		buildSupplierBars(orderWhere),
		prisma.uploadedProduct.count({ where: demandWhere }),
		prisma.uploadedProduct.count({
			where: {
				...demandWhere,
				clientMatches: {
					some: {
						supplierMatches: {
							some: { supplierCompanyId: { in: ids }, isActive: true },
						},
					},
				},
			},
		}),
		fetchPartialAccepted(orderWhere),
	]);

	const topSuppliersRaw = mergePartialTotals(
		"supplierId",
		topSuppliersBase,
		partialAccepted,
		LEADERBOARD_SIZE,
	);
	const topClientsRaw = mergePartialTotals(
		"clientId",
		topClientsBase,
		partialAccepted,
		LEADERBOARD_SIZE,
	);

	const statusCount = (s: "ACTIVE" | "FINALIZED" | "PARTIAL" | "REJECTED") =>
		preOrdersByStatus.find((p) => p.status === s)?._count.status || 0;
	const finalized = statusCount("FINALIZED");
	const partial = statusCount("PARTIAL");
	const rejected = statusCount("REJECTED");
	const active = statusCount("ACTIVE");

	const typeCount = (t: "SKU" | "CODE" | "NAME" | "MANUAL") =>
		matchesByType.find((m) => m.matchType === t)?._count.matchType || 0;

	const trendMap = emptyTrendMap(windowStart);
	for (const row of uploadRows) {
		const b = trendMap.get(dayKey(row.uploadedAt));
		if (b && row.uploadType === "SUPPLIER_PRODUCTS") b.repUploads += 1;
	}
	for (const row of preOrderRows) {
		const b = trendMap.get(dayKey(row.createdAt));
		if (b) b.preOrders += 1;
	}

	const finalizedSavings = sumFinalizedSavings(savingsItems);

	// Nomes (batch) para leaderboards de fornecedores + clientes.
	const supplierIds = topSuppliersRaw.map((r) => r.supplierId);
	const clientIds = topClientsRaw.map((r) => r.clientId);
	const allIds = [...new Set([...supplierIds, ...clientIds])];
	const companies = allIds.length
		? await prisma.company.findMany({
				where: { id: { in: allIds } },
				select: { id: true, name: true },
			})
		: [];
	const nameById = new Map(companies.map((c) => [c.id, c.name]));

	return {
		funnel: {
			requirementUploads: clientLists,
			comparisons,
			preOrdersCreated,
			preOrdersFinalized: finalized + partial,
		},
		trend: [...trendMap.values()],
		gmv: {
			totalPreOrderValue: Number(gmvTotal._sum.totalAmount) || 0,
			finalizedValue:
				(Number(gmvFinalized._sum.totalAmount) || 0) +
				sumPartial(partialAccepted),
			openValue: Number(gmvOpen._sum.totalAmount) || 0,
			approvalRatePct: pct(finalized + partial, finalized + partial + rejected),
		},
		savings: { finalizedSavings, itemsWithBaseline: savingsItems.length },
		matching: {
			// Cobertura das demandas da carteira pelo catálogo representado.
			// Não usa o total de matches de outros fornecedores.
			totalProducts: demandItems,
			matchedProducts: coveredDemandItems,
			matchRatePct: pct(coveredDemandItems, demandItems),
			byType: {
				SKU: typeCount("SKU"),
				CODE: typeCount("CODE"),
				NAME: typeCount("NAME"),
				MANUAL: typeCount("MANUAL"),
			},
			lowConfidenceCount,
		},
		attention: {
			pendingLinkRequests,
			agingLinkRequests,
			activePreOrders: active,
			listsBreakdown: {
				representatives: 0,
				suppliers: activeListSuppliers.length,
				products: activeCatalogCount,
				totalValue: Number(activeCatalogValue._sum.price) || 0,
			},
			preOrdersBreakdown: {
				clients: activePoClients.length,
				suppliers: activePoSuppliers.length,
				products: activePoItems,
				totalValue: Number(gmvOpen._sum.totalAmount) || 0,
			},
		},
		leaderboards: {
			topRepresentatives: [],
			topClients: topClientsRaw.map((r) => ({
				companyId: r.clientId,
				name: nameById.get(r.clientId) || "Empresa não encontrada",
				spend: Number(r._sum.totalAmount) || 0,
			})),
			topSuppliers: topSuppliersRaw.map((r) => ({
				supplierId: r.supplierId,
				name: nameById.get(r.supplierId) || "Fornecedor",
				finalizedValue: Number(r._sum.totalAmount) || 0,
			})),
		},
		uploadHealth: {
			total: uploadsTotal,
			failed: uploadsFailed,
			failedRatePct: pct(uploadsFailed, uploadsTotal),
			totalErrorRows: errorRowsAgg._sum.errorRows || 0,
		},
		supplierBars,
	};
}

// ───────────────────────────────── CLIENTE ──────────────────────────────────

async function buildClientInsights(cid: string): Promise<DashboardInsights> {
	if (!cid) return zeroedInsights();

	const now = new Date();
	const { windowStart } = trendWindow(now);
	const clientWhere: Prisma.PreOrderWhereInput = { clientId: cid };
	// A taxa usa a comparação mais recente de cada lista. Rodadas antigas
	// da mesma demanda não entram de novo no numerador nem no denominador.
	const latestComparisons = await fetchLatestComparisons(cid);
	const latestComparisonIds = latestComparisons.map((row) => row.id);
	const latestMatchWhere: Prisma.ComparisonMatchWhereInput = {
		comparisonId: { in: latestComparisonIds },
	};

	const [
		requirementUploads,
		preOrdersCreated,
		preOrdersByStatus,
		gmvTotal,
		gmvFinalized,
		gmvOpen,
		savingsItems,
		estimatedSavings,
		matchesByType,
		lowConfidenceCount,
		pendingLinkRequests,
		comparisonsNotConverted,
		topSuppliersBase,
		uploadsTotal,
		uploadsFailed,
		errorRowsAgg,
		uploadRows,
		preOrderRows,
		partialAccepted,
	] = await Promise.all([
		prisma.uploadHistory.count({
			where: { companyId: cid, uploadType: "CLIENT_REQUIREMENTS" },
		}),
		prisma.preOrder.count({ where: clientWhere }),
		prisma.preOrder.groupBy({
			by: ["status"],
			_count: { status: true },
			where: clientWhere,
		}),
		prisma.preOrder.aggregate({
			_sum: { totalAmount: true },
			where: clientWhere,
		}),
		prisma.preOrder.aggregate({
			_sum: { totalAmount: true },
			where: { ...clientWhere, status: "FINALIZED" },
		}),
		prisma.preOrder.aggregate({
			_sum: { totalAmount: true },
			where: { ...clientWhere, status: "ACTIVE" },
		}),
		prisma.preOrderItem.findMany({
			where: confirmedItemsWhere(clientWhere),
			select: { baselinePrice: true, price: true, quantity: true },
		}),
		sumEstimatedSavings(latestComparisonIds),
		prisma.comparisonMatch.groupBy({
			by: ["matchType"],
			_count: { matchType: true },
			where: latestMatchWhere,
		}),
		prisma.comparisonMatch.count({
			where: {
				...latestMatchWhere,
				confidence: { lt: LOW_CONFIDENCE },
			},
		}),
		prisma.supplierLinkRequest.count({
			where: { clientCompanyId: cid, status: "PENDING" },
		}),
		// Listas comparadas em que nenhuma rodada virou Pedido. Contar rodadas
		// marcaria como "sem pedido" cada recálculo de uma lista já pedida.
		prisma.uploadHistory.count({
			where: {
				companyId: cid,
				uploadType: "CLIENT_REQUIREMENTS",
				comparisons: { some: {}, every: { preOrders: { none: {} } } },
			},
		}),
		prisma.preOrder.groupBy({
			by: ["supplierId"],
			_sum: { totalAmount: true },
			where: { ...clientWhere, status: "FINALIZED" },
		}),
		prisma.uploadHistory.count({ where: { companyId: cid } }),
		prisma.uploadHistory.count({ where: { companyId: cid, status: "FAILED" } }),
		prisma.uploadHistory.aggregate({
			_sum: { errorRows: true },
			where: { companyId: cid },
		}),
		prisma.uploadHistory.findMany({
			where: { companyId: cid, uploadedAt: { gte: windowStart } },
			select: { uploadedAt: true, uploadType: true },
		}),
		prisma.preOrder.findMany({
			where: { ...clientWhere, createdAt: { gte: windowStart } },
			select: { createdAt: true },
		}),
		fetchPartialAccepted(clientWhere),
	]);

	const topSuppliersRaw = mergePartialTotals(
		"supplierId",
		topSuppliersBase,
		partialAccepted,
		LEADERBOARD_SIZE,
	);

	const statusCount = (s: "ACTIVE" | "FINALIZED" | "PARTIAL" | "REJECTED") =>
		preOrdersByStatus.find((p) => p.status === s)?._count.status || 0;
	const finalized = statusCount("FINALIZED");
	const partial = statusCount("PARTIAL");
	const rejected = statusCount("REJECTED");
	const active = statusCount("ACTIVE");

	const typeCount = (t: "SKU" | "CODE" | "NAME" | "MANUAL") =>
		matchesByType.find((m) => m.matchType === t)?._count.matchType || 0;

	const trendMap = emptyTrendMap(windowStart);
	for (const row of uploadRows) {
		const b = trendMap.get(dayKey(row.uploadedAt));
		if (b && row.uploadType === "CLIENT_REQUIREMENTS") b.clientUploads += 1;
	}
	for (const row of preOrderRows) {
		const b = trendMap.get(dayKey(row.createdAt));
		if (b) b.preOrders += 1;
	}

	const finalizedSavings = sumFinalizedSavings(savingsItems);

	const totalProducts = latestComparisons.reduce(
		(sum, row) => sum + row.totalProducts,
		0,
	);
	const matchedProducts =
		typeCount("SKU") +
		typeCount("CODE") +
		typeCount("NAME") +
		typeCount("MANUAL");

	const supplierIds = topSuppliersRaw.map((r) => r.supplierId);
	const companies = supplierIds.length
		? await prisma.company.findMany({
				where: { id: { in: supplierIds } },
				select: { id: true, name: true },
			})
		: [];
	const nameById = new Map(companies.map((c) => [c.id, c.name]));

	const attention = emptyAttention();
	attention.pendingLinkRequests = pendingLinkRequests;
	attention.activePreOrders = active;
	attention.comparisonsNotConverted = comparisonsNotConverted;

	return {
		funnel: {
			requirementUploads,
			// Uma comparação por lista: recalcular a mesma lista não infla o funil.
			comparisons: latestComparisons.length,
			preOrdersCreated,
			preOrdersFinalized: finalized + partial,
		},
		trend: [...trendMap.values()],
		gmv: {
			totalPreOrderValue: Number(gmvTotal._sum.totalAmount) || 0,
			finalizedValue:
				(Number(gmvFinalized._sum.totalAmount) || 0) +
				sumPartial(partialAccepted),
			openValue: Number(gmvOpen._sum.totalAmount) || 0,
			approvalRatePct: pct(finalized + partial, finalized + partial + rejected),
		},
		savings: {
			finalizedSavings,
			itemsWithBaseline: savingsItems.length,
			estimatedSavings,
		},
		matching: {
			totalProducts,
			matchedProducts,
			matchRatePct: pct(matchedProducts, totalProducts),
			byType: {
				SKU: typeCount("SKU"),
				CODE: typeCount("CODE"),
				NAME: typeCount("NAME"),
				MANUAL: typeCount("MANUAL"),
			},
			lowConfidenceCount,
		},
		attention,
		leaderboards: {
			topRepresentatives: [],
			topClients: [],
			topSuppliers: topSuppliersRaw.map((r) => ({
				supplierId: r.supplierId,
				name: nameById.get(r.supplierId) || "Fornecedor",
				finalizedValue: Number(r._sum.totalAmount) || 0,
			})),
		},
		uploadHealth: {
			total: uploadsTotal,
			failed: uploadsFailed,
			failedRatePct: pct(uploadsFailed, uploadsTotal),
			totalErrorRows: errorRowsAgg._sum.errorRows || 0,
		},
		supplierBars: [],
	};
}

/** Insights zerados para escopo vazio (rep sem carteira / cliente sem empresa). */
function zeroedInsights(): DashboardInsights {
	const { windowStart } = trendWindow(new Date());
	return {
		funnel: {
			requirementUploads: 0,
			comparisons: 0,
			preOrdersCreated: 0,
			preOrdersFinalized: 0,
		},
		trend: [...emptyTrendMap(windowStart).values()],
		gmv: {
			totalPreOrderValue: 0,
			finalizedValue: 0,
			openValue: 0,
			approvalRatePct: null,
		},
		savings: { finalizedSavings: 0, itemsWithBaseline: 0, estimatedSavings: 0 },
		matching: {
			totalProducts: 0,
			matchedProducts: 0,
			matchRatePct: null,
			byType: { SKU: 0, CODE: 0, NAME: 0, MANUAL: 0 },
			lowConfidenceCount: 0,
		},
		attention: emptyAttention(),
		leaderboards: emptyLeaderboards(),
		uploadHealth: {
			total: 0,
			failed: 0,
			failedRatePct: null,
			totalErrorRows: 0,
		},
		supplierBars: [],
	};
}
