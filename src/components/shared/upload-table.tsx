"use client";

import type { ColumnDef } from "@tanstack/react-table";
import { CatalogSourceLink } from "@/components/shared/catalog-source-link";
import { Badge } from "@/components/ui/badge";
import { formatValidity } from "@/lib/catalog-link-display";
import { formatters } from "@/lib/utils/masks";

export interface Upload {
	id: string;
	fileName: string;
	fileSize: number;
	uploadType: "SUPPLIER_PRODUCTS" | "CLIENT_REQUIREMENTS";
	status: "PROCESSING" | "COMPLETED" | "FAILED";
	isActive: boolean;
	priceChangeIndicator?: "UP" | "DOWN" | "SAME" | "FIRST_UPLOAD";
	totalRows: number;
	processedRows: number;
	errorRows: number;
	uploadedAt: string;
	processedAt?: string;
	company?: { id: string; name: string };
	uploadedBy?: { name: string } | null;
	/** Set only on lists imported from a catalog link. */
	sourceUrl?: string | null;
	validFrom?: string | null;
	validTo?: string | null;
}

export interface UploadDetail extends Upload {
	products: Array<{
		id: string;
		sku?: string;
		code?: string;
		name: string;
		price?: number;
		category?: string;
		unit?: string;
		brand?: string | null;
		imageUrl?: string | null;
		packaging?: string | null;
		promoMinQuantity?: number | null;
		promoLabel?: string | null;
	}>;
	errors?: Array<{
		row: number;
		field?: string;
		error: string;
		value?: string;
	}>;
}

export function getStatusLabel(status: string): string {
	switch (status) {
		case "COMPLETED":
			return "Concluído";
		case "PROCESSING":
			return "Processando";
		case "FAILED":
			return "Falhou";
		case "CANCELLED":
			return "Cancelado";
		default:
			return status;
	}
}

export function getStatusVariant(
	status: string,
): "default" | "secondary" | "destructive" {
	switch (status) {
		case "COMPLETED":
			return "default";
		case "FAILED":
			return "destructive";
		default:
			return "secondary";
	}
}

export function getUploadTypeLabel(type: string): string {
	return type === "SUPPLIER_PRODUCTS"
		? "Produtos do Fornecedor"
		: "Requisitos do Cliente";
}

export function getPriceChangeLabel(indicator?: string): string {
	switch (indicator) {
		case "UP":
			return "📈 Preços subiram";
		case "DOWN":
			return "📉 Preços baixaram";
		case "SAME":
			return "➡️ Preços mantidos";
		case "FIRST_UPLOAD":
			return "🆕 Primeiro upload";
		default:
			return "";
	}
}

export function formatFileSize(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes <= 0) return "—";
	const k = 1024;
	const sizes = ["Bytes", "KB", "MB", "GB"];
	const i = Math.floor(Math.log(bytes) / Math.log(k));
	return `${Number.parseFloat((bytes / k ** i).toFixed(2))} ${sizes[i]}`;
}

interface ColumnOptions {
	showPriceIndicator?: boolean;
	showCompany?: boolean;
	// Price-list view: status shows Ativo/Inativo, hides Preço, adds Usuário.
	priceListMode?: boolean;
}

export function getUploadColumns({
	showPriceIndicator = false,
	showCompany = false,
	priceListMode = false,
}: ColumnOptions = {}): ColumnDef<Upload>[] {
	const columns: ColumnDef<Upload>[] = [
		{
			accessorKey: "fileName",
			header: "Arquivo",
			cell: ({ row }) => {
				const { sourceUrl, validFrom, validTo } = row.original;
				const validity = sourceUrl ? formatValidity(validFrom, validTo) : null;
				return (
					<div className="space-y-1">
						<div className="flex items-center gap-2">
							<span className="font-medium">{row.original.fileName}</span>
							{sourceUrl && (
								<Badge variant="secondary" className="text-xs">
									Link
								</Badge>
							)}
							{!priceListMode && row.original.isActive && (
								<Badge variant="outline" className="text-xs">
									Ativo
								</Badge>
							)}
						</div>
						{validity && (
							<p className="text-[11px] text-muted-foreground">{validity}</p>
						)}
						<CatalogSourceLink url={sourceUrl} />
					</div>
				);
			},
		},
	];

	if (showCompany) {
		columns.push({
			id: "company",
			header: "Fornecedor",
			enableSorting: false,
			cell: ({ row }) =>
				row.original.company ? (
					<Badge className="bg-primary/10 text-primary">
						{row.original.company.name}
					</Badge>
				) : (
					"-"
				),
		});
	}

	columns.push({
		accessorKey: "uploadType",
		header: "Tipo",
		enableSorting: false,
		cell: ({ row }) => getUploadTypeLabel(row.original.uploadType),
	});

	// Non-price-list views keep Status before Linhas. In price-list mode,
	// Status (and Usuário) move to after "Upload em" (see below).
	if (!priceListMode) {
		columns.push({
			accessorKey: "status",
			header: "Status",
			cell: ({ row }) => (
				<Badge variant={getStatusVariant(row.original.status)}>
					{getStatusLabel(row.original.status)}
				</Badge>
			),
		});
	}

	columns.push({
		id: "rows",
		header: "Linhas",
		enableSorting: false,
		cell: ({ row }) => (
			<div className="text-sm">
				<span>{row.original.totalRows} total</span>
				<span className="text-success"> · {row.original.processedRows} ok</span>
				{row.original.errorRows > 0 && (
					<span className="text-destructive">
						{" "}
						· {row.original.errorRows} erro
					</span>
				)}
			</div>
		),
	});

	if (showPriceIndicator && !priceListMode) {
		columns.push({
			id: "priceIndicator",
			header: "Preço",
			enableSorting: false,
			cell: ({ row }) =>
				row.original.priceChangeIndicator ? (
					<Badge variant="outline" className="text-xs">
						{getPriceChangeLabel(row.original.priceChangeIndicator)}
					</Badge>
				) : (
					"-"
				),
		});
	}

	columns.push({
		accessorKey: "uploadedAt",
		header: "Upload em",
		cell: ({ row }) => formatters.datetime(row.original.uploadedAt),
	});

	if (priceListMode) {
		columns.push(
			{
				accessorKey: "status",
				header: "Status",
				cell: ({ row }) =>
					row.original.isActive ? (
						<Badge className="bg-success/10 text-success">Ativo</Badge>
					) : (
						<Badge variant="secondary">Inativo</Badge>
					),
			},
			{
				id: "uploadedBy",
				header: "Usuário",
				enableSorting: false,
				cell: ({ row }) => row.original.uploadedBy?.name ?? "-",
			},
		);
	}

	return columns;
}
