"use client";

import { Plus } from "lucide-react";
import { PriceOffer } from "@/components/shared/price-cell";
import { ProductThumb } from "@/components/shared/product-thumb";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@/components/ui/table";
import { formatPackInfo } from "@/lib/catalog-link-display";
import { formatCurrency } from "@/lib/format";
import { cn } from "@/lib/utils";

export interface ComparisonOffer {
	supplierId: string;
	supplierName: string;
	price: number;
	brand?: string | null;
	imageUrl?: string | null;
	packaging?: string | null;
	promoMinQuantity?: number | null;
	promoLabel?: string | null;
}

export interface ComparisonTableRow {
	id: string;
	name: string;
	meta?: string;
	quantity: number;
	included: boolean;
	/** Offers from every supplier enabled in the filter chips, drawn as a column or not. */
	offers: ComparisonOffer[];
	/** Lowest price among the enabled suppliers; may have no column of its own. */
	winnerSupplierId?: string;
	selectedSupplierId?: string;
	/** No supplier at all sells the item (not just the enabled ones). */
	unmatched: boolean;
}

interface ComparisonTableProps {
	rows: ComparisonTableRow[];
	/** Displayed supplier columns, in order. */
	columns: Array<{ id: string; name: string }>;
	/** Suppliers visible in the filter chips (to show the cap hint). */
	totalVisibleSuppliers?: number;
	onToggleIncluded: (id: string, included: boolean) => void;
	onQuantityChange: (id: string, quantity: number) => void;
	onSelectSupplier: (id: string, supplierId: string) => void;
	onManualMatch?: (id: string) => void;
}

const stickyItem = "sticky left-10 z-10 min-w-56 bg-card group-hover:bg-muted";
const stickyCheck = "sticky left-0 z-10 w-10 bg-card group-hover:bg-muted";

export function ComparisonTable({
	rows,
	columns,
	totalVisibleSuppliers = columns.length,
	onToggleIncluded,
	onQuantityChange,
	onSelectSupplier,
	onManualMatch,
}: ComparisonTableProps) {
	// Spreadsheet-only comparisons have no photo at all: no placeholders there.
	// With any photo, every offer gets the slot so the cells line up.
	const showThumbs = rows.some((row) =>
		row.offers.some((offer) => offer.imageUrl),
	);
	return (
		<div className="space-y-3">
			{totalVisibleSuppliers > columns.length && (
				<p className="text-sm text-muted-foreground">
					Mostrando {columns.length} de {totalVisibleSuppliers} fornecedores —
					use os filtros para trocar. O menor preço considera todos os
					fornecedores selecionados e aparece na coluna Melhor oferta.
				</p>
			)}
			<Table>
				<caption className="sr-only">
					Preço unitário de cada item por fornecedor. O menor preço da linha
					aparece em verde com o selo Melhor, e o fornecedor vencedor é nomeado
					na coluna Melhor oferta.
				</caption>
				<TableHeader>
					<TableRow>
						<TableHead className={stickyCheck}>
							<span className="sr-only">Incluir</span>
						</TableHead>
						<TableHead className={stickyItem}>Item da lista</TableHead>
						<TableHead>Quantidade</TableHead>
						{columns.map((column) => (
							<TableHead key={column.id}>
								<span
									className="block max-w-40 truncate text-sm font-semibold text-foreground"
									title={column.name}
								>
									{column.name}
								</span>
								<span className="mt-0.5 block text-xs font-normal text-muted-foreground">
									Preço unitário
								</span>
							</TableHead>
						))}
						<TableHead>Melhor oferta</TableHead>
					</TableRow>
				</TableHeader>
				<TableBody>
					{rows.map((row) => {
						const winner = row.offers.find(
							(offer) => offer.supplierId === row.winnerSupplierId,
						);
						const chosen = row.offers.find(
							(offer) => offer.supplierId === row.selectedSupplierId,
						);
						const above =
							row.included && chosen && winner
								? chosen.price - winner.price
								: 0;
						const noOffer = row.offers.length === 0;
						const winnerHasColumn = columns.some(
							(column) => column.id === winner?.supplierId,
						);
						return (
							<TableRow key={row.id} className="group">
								<TableCell className={stickyCheck}>
									<Checkbox
										checked={row.included}
										disabled={noOffer}
										aria-label={`Incluir ${row.name}`}
										onCheckedChange={(checked) =>
											onToggleIncluded(row.id, checked === true)
										}
									/>
								</TableCell>
								<TableCell className={cn(stickyItem, "whitespace-normal")}>
									<p className="font-medium text-foreground">{row.name}</p>
									{row.meta && (
										<p className="text-xs text-muted-foreground">{row.meta}</p>
									)}
									{row.unmatched && (
										<div className="mt-1 flex flex-wrap items-center gap-2">
											<p className="text-sm text-muted-foreground">
												Sem oferta
											</p>
											<Button
												variant="outline"
												size="sm"
												onClick={() => onManualMatch?.(row.id)}
											>
												<Plus className="h-4 w-4" />
												Buscar manualmente
											</Button>
										</div>
									)}
									{noOffer && !row.unmatched && (
										<p className="mt-1 text-sm text-muted-foreground">
											Sem oferta dos fornecedores selecionados
										</p>
									)}
									{above > 0 && (
										<p className="mt-1 text-xs text-destructive">
											+{formatCurrency(above)} acima do melhor preço
										</p>
									)}
								</TableCell>
								<TableCell>
									{noOffer ? (
										<span className="text-muted-foreground">—</span>
									) : (
										<Input
											type="number"
											min={1}
											step={1}
											aria-label={`Quantidade de ${row.name}`}
											className="w-20"
											value={row.quantity}
											onChange={(event) =>
												onQuantityChange(
													row.id,
													Math.max(
														1,
														Math.trunc(Number(event.target.value)) || 1,
													),
												)
											}
										/>
									)}
								</TableCell>
								{columns.map((column) => {
									const offer = row.offers.find(
										(o) => o.supplierId === column.id,
									);
									return (
										<TableCell key={column.id}>
											{offer ? (
												<div className="flex items-start gap-2">
													{showThumbs && (
														<ProductThumb
															src={offer.imageUrl}
															name={row.name}
														/>
													)}
													<div className="flex flex-col items-start">
														<PriceOffer
															price={offer.price}
															supplierName={offer.supplierName}
															promoMinQuantity={offer.promoMinQuantity}
															promoLabel={offer.promoLabel}
															best={offer.supplierId === row.winnerSupplierId}
															selected={
																row.included &&
																row.selectedSupplierId === offer.supplierId
															}
															onSelect={() =>
																onSelectSupplier(row.id, offer.supplierId)
															}
														/>
														<span className="max-w-40 truncate px-2 text-[11px] text-muted-foreground">
															{formatPackInfo(offer.brand, offer.packaging)}
														</span>
													</div>
												</div>
											) : (
												<span className="text-muted-foreground">
													—
													<span className="sr-only">
														Sem preço de {column.name}
													</span>
												</span>
											)}
										</TableCell>
									);
								})}
								<TableCell>
									{winner ? (
										<div className="flex flex-col items-start gap-1">
											<span
												className="block max-w-40 truncate font-medium text-foreground"
												title={winner.supplierName}
											>
												{winner.supplierName}
											</span>
											{!winnerHasColumn && (
												<PriceOffer
													price={winner.price}
													supplierName={winner.supplierName}
													promoMinQuantity={winner.promoMinQuantity}
													promoLabel={winner.promoLabel}
													best
													selected={
														row.included &&
														row.selectedSupplierId === winner.supplierId
													}
													onSelect={() =>
														onSelectSupplier(row.id, winner.supplierId)
													}
												/>
											)}
										</div>
									) : (
										<span className="text-muted-foreground">—</span>
									)}
								</TableCell>
							</TableRow>
						);
					})}
				</TableBody>
			</Table>
			<p className="flex items-center gap-2 text-xs text-muted-foreground">
				<span
					className="inline-block size-3 rounded-sm bg-success/10 ring-1 ring-success/30"
					aria-hidden
				/>
				Verde = menor preço da linha. Clique em qualquer preço para escolher o
				fornecedor.
			</p>
		</div>
	);
}
