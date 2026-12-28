"use client";

import {
	AlertCircle,
	BarChart3,
	CheckCircle,
	Filter,
	PiggyBank,
	Search,
	ShoppingCart,
	TrendingUp,
	XCircle,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import ParecerPanel from "@/components/compare/parecer-panel";
import {
	ComparisonTable,
	type ComparisonTableRow,
} from "@/components/shared/comparison-table";
import { ErrorBoundary } from "@/components/shared/error-boundary";
import ManualMatchDialog from "@/components/shared/manual-match-dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
	bestOfferTotal,
	bestVisibleOffer,
	chooseOffer,
	initialSelection,
	markAll,
	mergeSelection,
	offerSummary,
	type RowSelection,
	reconcileHidden,
	type SelectionMap,
	type SelectionRow,
	selectedCount,
	sortNoOfferLast,
	toggleRow,
	unmarkAll,
	visibleColumns,
} from "@/lib/compare-selection";
import { formatCurrency } from "@/lib/format";
import { calcTotalSavings } from "@/lib/savings";
import { MAX_NOTES } from "@/lib/validations/pre-order";
import { ImportErrorsBanner } from "./import-errors-banner";
import { SupplierFilterChips } from "./supplier-filter-chips";

type User = {
	id: string;
	name: string;
	email: string;
	area: string;
	company: { id: string; name: string; type: string } | null;
};

interface Upload {
	id: string;
	fileName: string;
	uploadedAt: string;
	totalRows: number;
	status: string;
}

interface Comparison {
	id: string;
	totalProducts: number;
	matchedProducts: number;
	unmatchedProducts: number;
	bestPriceTotal?: number;
	createdAt: string;
	matches: Match[];
}

interface ClientProduct {
	id: string;
	name: string;
	sku?: string;
	code?: string;
	unit?: string | null;
	quantity?: number | null;
	targetPrice?: number | null;
}

interface SupplierProduct {
	id: string;
	name: string;
	sku?: string;
	code?: string;
	brand?: string | null;
	imageUrl?: string | null;
	packaging?: string | null;
	promoMinQuantity?: number | null;
	promoLabel?: string | null;
}

interface SupplierInfo {
	id: string;
	name: string;
}

interface Match {
	id: string;
	clientProduct: ClientProduct;
	matchType: "SKU" | "CODE" | "NAME" | "NONE";
	confidence: number;
	bestPrice?: number;
	supplierMatches: SupplierMatch[];
}

interface SupplierMatch {
	id: string;
	price: number;
	product: SupplierProduct;
	supplier: SupplierInfo;
}

type Selection = RowSelection;

interface GroupSummary {
	supplierId: string;
	name: string;
	itens: number;
	total: number;
}

interface CompareClientProps {
	user: User;
	initialUploadId?: string;
}

function toSelectionRow(match: Match): SelectionRow {
	return {
		id: match.id,
		quantity: match.clientProduct.quantity,
		offers: match.supplierMatches.map((offer) => ({
			supplierId: offer.supplier.id,
			supplierName: offer.supplier.name,
			price: offer.price,
		})),
	};
}

type SubmittedPreOrder = {
	id: string;
	supplierId: string;
	supplierName: string;
	itemCount: number;
	totalAmount: number;
};

export default function CompareClient({
	user: _user,
	initialUploadId,
}: CompareClientProps) {
	const [uploads, setUploads] = useState<Upload[]>([]);
	const [selectedUpload, setSelectedUpload] = useState<string>(
		initialUploadId ?? "",
	);
	/** Lista que está (ou está sendo) comparada: é dela o banner de erros. */
	const [comparedUpload, setComparedUpload] = useState<string>(
		initialUploadId ?? "",
	);
	const [comparison, setComparison] = useState<Comparison | null>(null);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [searchTerm, setSearchTerm] = useState("");
	const [filterType, setFilterType] = useState<"ALL" | "MATCHED" | "UNMATCHED">(
		"ALL",
	);
	const [selections, setSelections] = useState<SelectionMap>({});
	const [hidden, setHidden] = useState<Set<string>>(new Set());
	const [notes, setNotes] = useState("");
	const [confirming, setConfirming] = useState(false);
	const [submitted, setSubmitted] = useState<SubmittedPreOrder[]>([]);
	const [manualMatchDialog, setManualMatchDialog] = useState<{
		open: boolean;
		clientProduct?: ClientProduct;
	}>({ open: false });

	// biome-ignore lint/correctness/useExhaustiveDependencies: mount-only fetch
	useEffect(() => {
		fetchUploads();
	}, []);

	const autoLoaded = useRef(false);
	// biome-ignore lint/correctness/useExhaustiveDependencies: mount-only auto-load
	useEffect(() => {
		if (!initialUploadId || autoLoaded.current) return;
		autoLoaded.current = true;
		void createComparison(initialUploadId, true);
	}, []);

	async function fetchUploads() {
		try {
			const pageSize = 100;
			const collected: Upload[] = [];
			let page = 1;
			let total = 0;
			do {
				const response = await fetch(
					`/api/upload/history?page=${page}&limit=${pageSize}&type=CLIENT_REQUIREMENTS`,
				);
				if (!response.ok) throw new Error("Erro ao carregar uploads");
				const data = await response.json();
				const batch: Upload[] = data.uploads ?? [];
				total = data.pagination?.total ?? collected.length + batch.length;
				collected.push(...batch);
				if (batch.length === 0) break;
				page += 1;
			} while (collected.length < total && page <= 100);
			setUploads(collected.filter((u) => u.status === "COMPLETED"));
		} catch (err) {
			setError(err instanceof Error ? err.message : "Erro desconhecido");
		}
	}

	function initSelections(matches: Match[]) {
		setSelections(initialSelection(matches.map(toSelectionRow)));
	}

	const createComparison = async (uploadId = selectedUpload, reuse = false) => {
		if (!uploadId) return;
		setLoading(true);
		setError(null);
		setComparison(null);
		setHidden(new Set());
		setNotes("");
		setSubmitted([]);
		setComparedUpload(uploadId);
		try {
			const createResponse = await fetch("/api/comparison/create", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(reuse ? { uploadId, reuse: true } : { uploadId }),
			});
			if (!createResponse.ok) {
				const errorData = await createResponse.json();
				throw new Error(errorData.error);
			}
			const createResult = await createResponse.json();

			const comparisonResponse = await fetch(
				`/api/comparison/${createResult.comparisonId}`,
			);
			if (!comparisonResponse.ok) {
				throw new Error("Erro ao carregar comparação");
			}
			const comparisonData: Comparison = await comparisonResponse.json();
			setComparison(comparisonData);
			initSelections(comparisonData.matches);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Erro desconhecido");
		} finally {
			setLoading(false);
		}
	};

	const updateSel = (matchId: string, patch: Partial<Selection>) => {
		setSelections((prev) => {
			const cur = prev[matchId];
			if (!cur) return prev;
			return { ...prev, [matchId]: { ...cur, ...patch } };
		});
	};

	const selectionRows: Array<SelectionRow & { match: Match }> = (
		comparison?.matches ?? []
	).map((match) => ({ ...toSelectionRow(match), match }));

	/**
	 * O teto de colunas só decide quais preços são desenhados. Vencedor, "tem
	 * oferta", resumo, ordenação e marcações valem para todos os fornecedores que
	 * o comprador deixou ligados nos filtros (`hidden`).
	 */
	const columns = visibleColumns(selectionRows, hidden);
	const shownIds = new Set(columns.map((column) => column.id));
	const totalVisible = visibleColumns(
		selectionRows,
		hidden,
		Number.POSITIVE_INFINITY,
	).length;

	const changeHidden = (next: Set<string>) => {
		setHidden(next);
		const nextShown = new Set(
			visibleColumns(selectionRows, next).map((column) => column.id),
		);
		setSelections((prev) =>
			reconcileHidden(prev, selectionRows, next, nextShown),
		);
	};

	const getMatchTypeLabel = (type: string) => {
		switch (type) {
			case "SKU":
				return "SKU";
			case "CODE":
				return "Código";
			case "NAME":
				return "Nome";
			default:
				return "Não encontrado";
		}
	};

	const filteredMatches =
		comparison?.matches.filter((match) => {
			if (searchTerm) {
				const searchLower = searchTerm.toLowerCase();
				const matchesSearch =
					match.clientProduct.name.toLowerCase().includes(searchLower) ||
					match.clientProduct.sku?.toLowerCase().includes(searchLower) ||
					match.clientProduct.code?.toLowerCase().includes(searchLower);
				if (!matchesSearch) return false;
			}
			const hasOffer =
				bestVisibleOffer(toSelectionRow(match).offers, hidden) !== null;
			if (filterType === "MATCHED" && !hasOffer) return false;
			if (filterType === "UNMATCHED" && hasOffer) return false;
			return true;
		}) || [];
	const orderedMatches = sortNoOfferLast(
		filteredMatches.map((match) => ({ ...toSelectionRow(match), match })),
		hidden,
	).map((row) => row.match);
	const summary = offerSummary(selectionRows, hidden);
	const tickedCount = selectedCount(selections);

	const handleManualMatch = (clientProduct: ClientProduct) => {
		setManualMatchDialog({ open: true, clientProduct });
	};

	const handleMatchProduct = async (supplierProductId: string) => {
		const clientProduct = manualMatchDialog.clientProduct;
		if (!comparison || !clientProduct) return;
		setLoading(true);
		try {
			const { createManualMatchAction } = await import(
				"@/lib/actions/matching"
			);
			// clientProduct.id é o UploadedProduct.id (não o id da comparação).
			const result = await createManualMatchAction(
				comparison.id,
				supplierProductId,
				clientProduct.id,
			);
			if (result.success) {
				setManualMatchDialog({ open: false });
				// Recarrega a comparação p/ refletir o novo match na UI. As marcações,
				// quantidades e fornecedores já escolhidos são preservados; só o
				// produto recém-associado ganha uma seleção nova (desmarcada).
				const res = await fetch(`/api/comparison/${comparison.id}`, {
					credentials: "include",
				});
				if (res.ok) {
					const data: Comparison = await res.json();
					const rows = data.matches.map(toSelectionRow);
					const shown = new Set(
						visibleColumns(rows, hidden).map((column) => column.id),
					);
					setComparison(data);
					setSelections((prev) =>
						reconcileHidden(mergeSelection(prev, rows), rows, hidden, shown),
					);
				}
			} else {
				console.error("Manual match error:", result.error);
			}
		} catch (err) {
			console.error("Manual match error:", err);
		} finally {
			setLoading(false);
		}
	};

	const allSuppliers: SupplierInfo[] = comparison
		? [...comparison.matches]
				.flatMap((match) =>
					match.supplierMatches.map((offer) => offer.supplier),
				)
				.filter(
					(supplier, index, all) =>
						all.findIndex((item) => item.id === supplier.id) === index,
				)
				.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"))
		: [];

	const comparisonRows: ComparisonTableRow[] = orderedMatches.map((match) => {
		const selection = selections[match.id];
		const product = match.clientProduct;
		const meta = [
			product.sku && `SKU ${product.sku}`,
			product.code && `Código ${product.code}`,
			product.unit,
			getMatchTypeLabel(match.matchType),
		]
			.filter(Boolean)
			.join(" · ");
		const offers = toSelectionRow(match).offers.filter(
			(o) => !hidden.has(o.supplierId),
		);
		const winner = bestVisibleOffer(offers, new Set(), shownIds);
		const catalogOffers = offers.map((offer) => {
			const found = match.supplierMatches.find(
				(item) =>
					item.supplier.id === offer.supplierId && item.price === offer.price,
			)?.product;
			return {
				...offer,
				brand: found?.brand,
				imageUrl: found?.imageUrl,
				packaging: found?.packaging,
				promoMinQuantity: found?.promoMinQuantity,
				promoLabel: found?.promoLabel,
			};
		});
		return {
			id: match.id,
			name: product.name,
			meta: meta || undefined,
			quantity:
				selection?.quantity ??
				(product.quantity && product.quantity > 0 ? product.quantity : 1),
			included: selection?.included ?? false,
			offers: catalogOffers,
			winnerSupplierId: winner?.supplierId,
			selectedSupplierId: selection?.supplierId,
			unmatched: match.supplierMatches.length === 0,
		};
	});

	const groupSummary = (): GroupSummary[] => {
		if (!comparison) return [];
		const map = new Map<string, GroupSummary>();
		for (const m of comparison.matches) {
			const sel = selections[m.id];
			if (!sel?.included) continue;
			const sm = m.supplierMatches.find(
				(s) => s.supplier.id === sel.supplierId,
			);
			if (!sm) continue;
			const cur = map.get(sel.supplierId) ?? {
				supplierId: sel.supplierId,
				name: sm.supplier.name,
				itens: 0,
				total: 0,
			};
			cur.itens += 1;
			cur.total += sm.price * sel.quantity;
			map.set(sel.supplierId, cur);
		}
		return Array.from(map.values());
	};

	const confirmPreOrders = async () => {
		if (!comparison) return;
		const groupsMap = new Map<
			string,
			{
				supplierId: string;
				selectedMatches: string[];
				quantities: Record<string, number>;
			}
		>();
		for (const m of comparison.matches) {
			const sel = selections[m.id];
			if (!sel?.included) continue;
			const sm = m.supplierMatches.find(
				(s) => s.supplier.id === sel.supplierId,
			);
			if (!sm) continue;
			const g = groupsMap.get(sel.supplierId) ?? {
				supplierId: sel.supplierId,
				selectedMatches: [],
				quantities: {},
			};
			g.selectedMatches.push(m.id);
			g.quantities[m.id] = sel.quantity;
			groupsMap.set(sel.supplierId, g);
		}
		const groups = Array.from(groupsMap.values());
		if (groups.length === 0) {
			toast.error("Selecione ao menos um produto");
			return;
		}
		setConfirming(true);
		try {
			const res = await fetch("/api/pre-order/create-batch", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					comparisonId: comparison.id,
					groups,
					notes: notes || undefined,
				}),
			});
			const data = (await res.json()) as {
				preOrders?: SubmittedPreOrder[];
				error?: string;
			};
			if (!res.ok) throw new Error(data.error ?? "Erro ao solicitar pedido");
			setSubmitted(data.preOrders ?? []);
			setSelections(unmarkAll);
			setNotes("");
		} catch (err) {
			toast.error(
				err instanceof Error ? err.message : "Erro ao solicitar pedido",
			);
		} finally {
			setConfirming(false);
		}
	};

	const groups = groupSummary();
	const grandTotal = groups.reduce((sum, g) => sum + g.total, 0);
	const totalItens = groups.reduce((sum, g) => sum + g.itens, 0);
	const totalSavings = comparison
		? calcTotalSavings(comparison.matches, selections)
		: 0;
	/** Menor preço × quantidade de cada item, pelos fornecedores ligados. */
	const bestTotal = bestOfferTotal(selectionRows, hidden, selections);

	return (
		<div className="space-y-6">
			<div>
				<h1 className="text-2xl font-bold tracking-tight">
					Comparação de Preços
				</h1>
				<p className="text-muted-foreground">
					Compare os preços dos seus produtos com diferentes fornecedores
				</p>
			</div>

			{/* Upload Selection */}
			<Card>
				<CardHeader>
					<CardTitle className="flex items-center gap-2">
						<BarChart3 className="h-5 w-5" />
						Selecionar Lista para Comparação
					</CardTitle>
				</CardHeader>
				<CardContent>
					<div className="flex gap-4 items-end">
						<div className="flex-1">
							<p className="text-sm font-medium mb-2">Lista de Produtos</p>
							<Select value={selectedUpload} onValueChange={setSelectedUpload}>
								<SelectTrigger>
									<SelectValue placeholder="Selecione uma lista..." />
								</SelectTrigger>
								<SelectContent>
									{uploads.map((upload) => (
										<SelectItem key={upload.id} value={upload.id}>
											{upload.fileName} ({upload.totalRows} produtos)
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</div>
						<Button
							onClick={() => createComparison()}
							disabled={!selectedUpload || loading}
							className="min-w-[140px]"
						>
							{loading ? "Comparando..." : "Comparar Preços"}
						</Button>
					</div>
				</CardContent>
			</Card>

			{comparedUpload && <ImportErrorsBanner uploadId={comparedUpload} />}

			{error && (
				<Alert variant="destructive">
					<AlertCircle className="h-4 w-4" />
					<AlertDescription>{error}</AlertDescription>
				</Alert>
			)}

			{comparison && (
				<>
					{/* Stats Summary */}
					<div
						className={`grid grid-cols-1 gap-4 ${
							totalSavings > 0 ? "md:grid-cols-5" : "md:grid-cols-4"
						}`}
					>
						<Card>
							<CardContent className="p-6">
								<div className="flex items-center">
									<div className="p-2 bg-primary/10 rounded-lg">
										<BarChart3 className="h-6 w-6 text-primary" />
									</div>
									<div className="ml-4">
										<p className="text-sm font-medium text-muted-foreground">
											Total
										</p>
										<p className="text-2xl font-bold">
											{comparison.totalProducts}
										</p>
									</div>
								</div>
							</CardContent>
						</Card>
						<Card>
							<CardContent className="p-6">
								<div className="flex items-center">
									<div className="p-2 bg-success/10 rounded-lg">
										<CheckCircle className="h-6 w-6 text-success" />
									</div>
									<div className="ml-4">
										<p className="text-sm font-medium text-muted-foreground">
											Encontrados
										</p>
										<p className="text-2xl font-bold text-success">
											{comparison.matchedProducts}
										</p>
									</div>
								</div>
							</CardContent>
						</Card>
						<Card>
							<CardContent className="p-6">
								<div className="flex items-center">
									<div className="p-2 bg-destructive/10 rounded-lg">
										<XCircle className="h-6 w-6 text-destructive" />
									</div>
									<div className="ml-4">
										<p className="text-sm font-medium text-muted-foreground">
											Não Encontrados
										</p>
										<p className="text-2xl font-bold text-destructive">
											{comparison.unmatchedProducts}
										</p>
									</div>
								</div>
							</CardContent>
						</Card>
						<Card>
							<CardContent className="p-6">
								<div className="flex items-center">
									<div className="p-2 bg-primary/10 rounded-lg">
										<TrendingUp className="h-6 w-6 text-primary" />
									</div>
									<div className="ml-4">
										<p className="text-sm font-medium text-muted-foreground">
											Valor Total
										</p>
										<p className="text-2xl font-bold text-primary">
											{bestTotal > 0 ? formatCurrency(bestTotal) : "-"}
										</p>
									</div>
								</div>
							</CardContent>
						</Card>
						{totalSavings > 0 && (
							<Card>
								<CardContent className="p-6">
									<div className="flex items-center">
										<div className="p-2 bg-green-100 rounded-lg">
											<PiggyBank className="h-6 w-6 text-green-600" />
										</div>
										<div className="ml-4">
											<p className="text-sm font-medium text-muted-foreground">
												Economia
											</p>
											<p className="text-2xl font-bold text-green-600">
												{formatCurrency(totalSavings)}
											</p>
										</div>
									</div>
								</CardContent>
							</Card>
						)}
					</div>

					{comparison.matchedProducts === 0 && (
						<Alert>
							<AlertCircle className="h-4 w-4" />
							<AlertDescription>
								Nenhum item casou com a sua carteira de fornecedores.{" "}
								<Link
									href="/client/suppliers"
									className="font-medium underline"
								>
									Adicione fornecedores
								</Link>{" "}
								para comparar preços.
							</AlertDescription>
						</Alert>
					)}

					{/* AI parecer */}
					<ErrorBoundary
						resetKey={comparison.id}
						fallback={
							<Card>
								<CardContent className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
									<AlertCircle className="h-4 w-4 shrink-0" />
									Não foi possível gerar o parecer de IA para esta comparação.
								</CardContent>
							</Card>
						}
					>
						<ParecerPanel comparisonId={comparison.id} />
					</ErrorBoundary>

					{/* Filters */}
					<Card>
						<CardContent className="p-4">
							<div className="flex gap-4 items-center">
								<div className="flex-1">
									<div className="relative">
										<Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground h-4 w-4" />
										<Input
											placeholder="Buscar produto..."
											value={searchTerm}
											onChange={(e) => setSearchTerm(e.target.value)}
											className="pl-10"
										/>
									</div>
								</div>
								<Select
									value={filterType}
									onValueChange={(value: "ALL" | "MATCHED" | "UNMATCHED") =>
										setFilterType(value)
									}
								>
									<SelectTrigger className="w-[200px]">
										<Filter className="h-4 w-4 mr-2" />
										<SelectValue />
									</SelectTrigger>
									<SelectContent>
										<SelectItem value="ALL">Todos</SelectItem>
										<SelectItem value="MATCHED">Com oferta</SelectItem>
										<SelectItem value="UNMATCHED">Sem oferta</SelectItem>
									</SelectContent>
								</Select>
							</div>
						</CardContent>
					</Card>

					<Card>
						<CardHeader>
							<CardTitle>Resultados da Comparação</CardTitle>
							<p className="text-sm text-muted-foreground">
								Marque os produtos que deseja pedir. Clique em um dos três
								menores preços para escolher o fornecedor e ajuste a quantidade
								antes de confirmar.
							</p>
							<div className="flex flex-wrap items-center gap-2 pt-2">
								<p className="mr-auto text-sm text-muted-foreground">
									{summary.withOffer} com oferta · {summary.withoutOffer} sem
									oferta
									{tickedCount > 0 && ` · ${tickedCount} marcado(s)`}
								</p>
								<Button
									variant="outline"
									size="sm"
									onClick={() =>
										setSelections((prev) =>
											markAll(
												orderedMatches.map(toSelectionRow),
												hidden,
												prev,
												shownIds,
											),
										)
									}
								>
									Marcar todos
								</Button>
								<Button
									variant="outline"
									size="sm"
									onClick={() => setSelections((prev) => unmarkAll(prev))}
								>
									Desmarcar todos
								</Button>
							</div>
							<SupplierFilterChips
								suppliers={allSuppliers}
								hidden={hidden}
								onChange={changeHidden}
							/>
						</CardHeader>
						<CardContent>
							{orderedMatches.length === 0 ? (
								<div className="text-center py-8 text-muted-foreground">
									<Search className="h-16 w-16 mx-auto mb-4 text-muted-foreground" />
									<h3 className="text-lg font-semibold mb-2">
										Nenhum resultado encontrado
									</h3>
									<p>Tente ajustar os filtros ou o termo de busca.</p>
								</div>
							) : (
								<ComparisonTable
									rows={comparisonRows}
									columns={columns}
									totalVisibleSuppliers={totalVisible}
									onToggleIncluded={(id, included) => {
										const row = selectionRows.find((r) => r.id === id);
										if (row)
											setSelections((prev) =>
												toggleRow(prev, row, included, hidden, shownIds),
											);
									}}
									onQuantityChange={(id, quantity) =>
										updateSel(id, { quantity })
									}
									onSelectSupplier={(id, supplierId) =>
										setSelections((prev) => chooseOffer(prev, id, supplierId))
									}
									onManualMatch={(id) => {
										const match = orderedMatches.find((item) => item.id === id);
										if (match) handleManualMatch(match.clientProduct);
									}}
								/>
							)}
						</CardContent>
					</Card>

					{/* Request Pedido(s) */}
					{submitted.length > 0 && (
						<Alert role="status">
							<CheckCircle className="h-4 w-4" />
							<AlertDescription className="space-y-2">
								<p className="font-medium">
									{submitted.length} pedido(s) enviado(s) — em análise
								</p>
								<ul className="space-y-1 text-sm">
									{submitted.map((p) => (
										<li key={p.id}>
											{p.supplierName} · {p.itemCount}{" "}
											{p.itemCount === 1 ? "item" : "itens"} ·{" "}
											{formatCurrency(p.totalAmount)}
										</li>
									))}
								</ul>
								<Link
									href="/client/pre-orders"
									className="text-sm font-medium text-primary underline"
								>
									Ver meus pedidos
								</Link>
							</AlertDescription>
						</Alert>
					)}
					<Card className="border-primary">
						<CardHeader>
							<CardTitle className="flex items-center gap-2">
								<ShoppingCart className="h-5 w-5 text-primary" />
								Solicitar pedido
							</CardTitle>
							<p className="text-sm text-muted-foreground">
								{groups.length > 0
									? `Serão criados ${groups.length} pedido(s), um por fornecedor.`
									: "Será criado um pedido por fornecedor."}{" "}
								Cada pedido fica em análise até a resposta do representante.
							</p>
						</CardHeader>
						<CardContent className="space-y-4">
							<div className="space-y-2">
								{groups.map((g) => (
									<div
										key={g.supplierId}
										className="flex items-center justify-between rounded border border-border px-3 py-2 text-sm"
									>
										<span className="font-medium">{g.name}</span>
										<span className="text-muted-foreground">
											{g.itens} item(ns) · {formatCurrency(g.total)}
										</span>
									</div>
								))}
							</div>
							<Textarea
								placeholder="Observações (opcional)"
								maxLength={MAX_NOTES}
								value={notes}
								onChange={(e) => setNotes(e.target.value)}
							/>
							<div className="flex items-center justify-between">
								<div>
									<p className="text-sm text-muted-foreground">
										Total ({totalItens} {totalItens === 1 ? "item" : "itens"})
									</p>
									<p className="text-2xl font-bold">
										{formatCurrency(grandTotal)}
									</p>
								</div>
								<Button
									size="lg"
									onClick={confirmPreOrders}
									disabled={confirming || totalItens === 0}
								>
									{confirming
										? "Enviando..."
										: `Solicitar pedido (${totalItens} ${totalItens === 1 ? "item" : "itens"})`}
								</Button>
							</div>
						</CardContent>
					</Card>
				</>
			)}

			{/* Manual Match Dialog */}
			{manualMatchDialog.clientProduct && (
				<ManualMatchDialog
					open={manualMatchDialog.open}
					onOpenChange={(open) => setManualMatchDialog({ open })}
					clientProduct={manualMatchDialog.clientProduct}
					onMatch={handleMatchProduct}
				/>
			)}
		</div>
	);
}
