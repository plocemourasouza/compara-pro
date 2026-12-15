"use client";

import { Plus } from "lucide-react";
import { PriceOffer } from "@/components/shared/price-cell";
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
import { formatCurrency } from "@/lib/format";
import { cn } from "@/lib/utils";

export interface ComparisonOffer {
	supplierId: string;
	supplierName: string;
	price: number;
}

const RANKS = ["1º", "2º", "3º"] as const;

export interface ComparisonTableRow {
	id: string;
	name: string;
	meta?: string;
	quantity: number;
	included: boolean;
	/** Cheapest visible offers, cheapest first (at most three). */
	top: ComparisonOffer[];
	selectedSupplierId?: string;
	unmatched: boolean;
}

interface ComparisonTableProps {
	rows: ComparisonTableRow[];
	onToggleIncluded: (id: string, included: boolean) => void;
	onQuantityChange: (id: string, quantity: number) => void;
	onSelectSupplier: (id: string, supplierId: string) => void;
	onManualMatch?: (id: string) => void;
}

const stickyItem = "sticky left-10 z-10 min-w-56 bg-card group-hover:bg-muted";
const stickyCheck = "sticky left-0 z-10 w-10 bg-card group-hover:bg-muted";

export function ComparisonTable({
	rows,
	onToggleIncluded,
	onQuantityChange,
	onSelectSupplier,
	onManualMatch,
}: ComparisonTableProps) {
	return (
		<div className="space-y-3">
			<Table>
				<caption className="sr-only">
					Os três menores preços unitários de cada item entre os fornecedores
					visíveis, nas colunas 1º, 2º e 3º. O menor preço aparece em verde.
				</caption>
				<TableHeader>
					<TableRow>
						<TableHead className={stickyCheck}>
							<span className="sr-only">Incluir</span>
						</TableHead>
						<TableHead className={stickyItem}>Item da lista</TableHead>
						<TableHead>Quantidade</TableHead>
						{RANKS.map((rank) => (
							<TableHead key={rank}>
								{rank}
								<span className="mt-0.5 block text-xs font-normal text-muted-foreground">
									Preço unitário
								</span>
							</TableHead>
						))}
					</TableRow>
				</TableHeader>
				<TableBody>
					{rows.map((row) => {
						const bestPrice = row.top[0]?.price;
						const chosen = row.top.find(
							(offer) => offer.supplierId === row.selectedSupplierId,
						);
						const above =
							chosen && bestPrice != null ? chosen.price - bestPrice : 0;
						return (
							<TableRow key={row.id} className="group">
								<TableCell className={stickyCheck}>
									<Checkbox
										checked={row.included}
										disabled={row.unmatched}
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
										<p className="mt-1 text-sm text-muted-foreground">
											Sem oferta
										</p>
									)}
									{above > 0 && (
										<p className="mt-1 text-xs text-destructive">
											+{formatCurrency(above)} acima do melhor preço
										</p>
									)}
								</TableCell>
								<TableCell>
									{row.unmatched ? (
										<span className="text-muted-foreground">—</span>
									) : (
										<Input
											type="number"
											min={1}
											aria-label={`Quantidade de ${row.name}`}
											className="w-20"
											value={row.quantity}
											onChange={(event) =>
												onQuantityChange(
													row.id,
													Math.max(1, Number(event.target.value) || 1),
												)
											}
										/>
									)}
								</TableCell>
								{RANKS.map((rank, index) => {
									const offer = row.top[index];
									if (offer) {
										return (
											<TableCell key={rank}>
												<PriceOffer
													price={offer.price}
													supplierName={offer.supplierName}
													showSupplier
													best={index === 0}
													selected={row.selectedSupplierId === offer.supplierId}
													onSelect={() =>
														onSelectSupplier(row.id, offer.supplierId)
													}
												/>
											</TableCell>
										);
									}
									return (
										<TableCell key={rank}>
											{row.unmatched && index === 0 ? (
												<Button
													variant="outline"
													size="sm"
													onClick={() => onManualMatch?.(row.id)}
												>
													<Plus className="h-4 w-4" />
													Buscar manualmente
												</Button>
											) : (
												<span className="text-muted-foreground">
													—<span className="sr-only">Sem oferta no {rank}</span>
												</span>
											)}
										</TableCell>
									);
								})}
							</TableRow>
						);
					})}
				</TableBody>
			</Table>
			<p className="flex items-center gap-2 text-sm text-muted-foreground">
				<span
					className="inline-block size-3 rounded-sm bg-success/10 ring-1 ring-success/30"
					aria-hidden
				/>
				Verde = menor preço da linha (1º). Clique em qualquer preço para
				escolher o fornecedor.
			</p>
		</div>
	);
}
