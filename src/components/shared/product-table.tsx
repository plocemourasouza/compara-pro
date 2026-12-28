"use client";

import type { ColumnDef } from "@tanstack/react-table";
import { Trash2, TrendingDown, TrendingUp } from "lucide-react";
import { CatalogSourceLink } from "@/components/shared/catalog-source-link";
import type { DetailSection } from "@/components/shared/entity-detail-modal";
import { HintTooltip } from "@/components/shared/hint-tooltip";
import {
	ProductIdentity,
	PromoCondition,
} from "@/components/shared/product-identity";
import { ProductThumb } from "@/components/shared/product-thumb";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatPromoCondition } from "@/lib/catalog-link-display";
import { formatters } from "@/lib/utils/masks";

export interface Product {
	id: string;
	name: string;
	sku?: string;
	code?: string;
	price?: number;
	description?: string;
	category?: string;
	unit?: string;
	brand?: string | null;
	imageUrl?: string | null;
	packaging?: string | null;
	packQuantity?: number | null;
	promoMinQuantity?: number | null;
	promoLabel?: string | null;
	sourceUrl?: string | null;
	company: { id: string; name: string; type: string };
	/** Faz parte da lista vigente do fornecedor. */
	isActive?: boolean;
	/** Date+time of the price list this product's current price came from. */
	lastListDate?: string | null;
	/** % variation of current price vs the previous list (negative = cheaper). */
	priceVariation?: number | null;
	createdAt: string;
	updatedAt: string;
}

function companyBadgeColor(type: string): string {
	return type === "SUPPLIER"
		? "bg-primary/10 text-primary"
		: "bg-success/10 text-success";
}

interface ColumnOptions {
	onDelete: (id: string) => void;
	showCompany?: boolean;
}

export function getProductColumns({
	onDelete,
	showCompany = false,
}: ColumnOptions): ColumnDef<Product>[] {
	const listDateColumn: ColumnDef<Product> = {
		accessorKey: "lastListDate",
		header: "Dt. Lista",
		cell: ({ row }) =>
			row.original.lastListDate
				? formatters.datetime(row.original.lastListDate)
				: "-",
	};

	const variationColumn: ColumnDef<Product> = {
		accessorKey: "priceVariation",
		header: "% Var.",
		cell: ({ row }) => {
			const v = row.original.priceVariation;
			if (v == null) return "-";
			if (v === 0) return <span className="text-muted-foreground">0%</span>;
			const cheaper = v < 0;
			const Icon = cheaper ? TrendingDown : TrendingUp;
			const cls = cheaper ? "text-success" : "text-destructive";
			return (
				<span className={`inline-flex items-center gap-1 ${cls}`}>
					{Math.abs(v).toLocaleString("pt-BR", {
						minimumFractionDigits: 1,
						maximumFractionDigits: 1,
					})}
					%
					<Icon className="h-3.5 w-3.5" />
				</span>
			);
		},
	};

	const columns: ColumnDef<Product>[] = [
		{
			accessorKey: "name",
			header: "Nome",
			filterFn: (row, _id, value) => {
				const p = row.original;
				const q = String(value).toLowerCase();
				return [p.name, p.sku, p.code].some((f) =>
					f?.toLowerCase().includes(q),
				);
			},
			cell: ({ row }) => (
				<ProductIdentity
					name={row.original.name}
					brand={row.original.brand}
					packaging={row.original.packaging}
					imageUrl={row.original.imageUrl}
				/>
			),
		},
		{
			id: "skuCode",
			header: "SKU/Código",
			enableSorting: false,
			cell: ({ row }) => (
				<div className="space-y-1">
					{row.original.sku && (
						<div className="text-xs text-muted-foreground">
							SKU: {row.original.sku}
						</div>
					)}
					{row.original.code && (
						<div className="text-xs text-muted-foreground">
							Código: {row.original.code}
						</div>
					)}
					{!row.original.sku && !row.original.code && "-"}
				</div>
			),
		},
		...(showCompany ? [listDateColumn] : []),
		{
			accessorKey: "price",
			header: "Preço",
			cell: ({ row }) =>
				row.original.price ? (
					<>
						{formatters.currency(row.original.price)}
						<PromoCondition
							minQuantity={row.original.promoMinQuantity}
							label={row.original.promoLabel}
						/>
					</>
				) : (
					"-"
				),
		},
		...(showCompany ? [variationColumn] : []),
		{
			accessorKey: "category",
			header: "Categoria",
			cell: ({ row }) => row.original.category || "-",
		},
	];

	if (showCompany) {
		columns.push({
			id: "company",
			header: "Empresa",
			enableSorting: false,
			cell: ({ row }) => (
				<Badge className={companyBadgeColor(row.original.company.type)}>
					{row.original.company.name}
				</Badge>
			),
		});
	}

	columns.push(
		{
			accessorKey: "createdAt",
			header: "Criado em",
			cell: ({ row }) => formatters.date(row.original.createdAt),
		},
		{
			id: "actions",
			header: "",
			enableSorting: false,
			cell: ({ row }) => (
				// biome-ignore lint/a11y/noStaticElementInteractions: click-isolation wrapper so the delete button doesn't open the detail modal
				<div
					className="flex justify-end"
					onClick={(e) => e.stopPropagation()}
					onKeyDown={(e) => e.stopPropagation()}
				>
					<HintTooltip
						label="Excluir produto"
						description="Remove o produto do catálogo. Itens já usados em pedidos não podem ser excluídos."
						side="left"
					>
						<Button
							variant="outline"
							size="sm"
							onClick={() => onDelete(row.original.id)}
							aria-label="Excluir produto"
						>
							<Trash2 className="h-4 w-4" />
						</Button>
					</HintTooltip>
				</div>
			),
		},
	);

	return columns;
}

export const productDetailSections: DetailSection<Product>[] = [
	{
		title: "Dados do Produto",
		fields: [
			{
				label: "Imagem",
				full: true,
				value: (p) =>
					p.imageUrl ? (
						<ProductThumb src={p.imageUrl} name={p.name} size="lg" />
					) : null,
			},
			{ label: "Nome", value: (p) => p.name },
			{ label: "SKU", value: (p) => p.sku },
			{ label: "Código", value: (p) => p.code },
			{
				label: "Preço",
				value: (p) => (p.price ? formatters.currency(p.price) : ""),
			},
			{
				label: "Condição do preço",
				value: (p) =>
					formatPromoCondition(p.promoMinQuantity, p.promoLabel) ?? "",
			},
			{ label: "Unidade", value: (p) => p.unit },
			{ label: "Marca", value: (p) => p.brand },
			{ label: "Embalagem", value: (p) => p.packaging },
			{ label: "Unidades por caixa", value: (p) => p.packQuantity },
			{
				label: "Origem",
				value: (p) =>
					p.sourceUrl ? (
						<CatalogSourceLink url={p.sourceUrl} label="Ver no catálogo" />
					) : null,
			},
			{ label: "Categoria", value: (p) => p.category },
			{ label: "Descrição", value: (p) => p.description, full: true },
		],
	},
	{
		title: "Empresa",
		fields: [
			{ label: "Empresa", value: (p) => p.company.name },
			{
				label: "Tipo",
				value: (p) =>
					p.company.type === "SUPPLIER" ? "Fornecedor" : "Cliente",
			},
			{
				label: "Criado em",
				hideWhenEmpty: false,
				value: (p) => formatters.date(p.createdAt),
			},
		],
	},
];
