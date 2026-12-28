"use client";

import { AlertCircle, AlertTriangle, Clock } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { PromoCondition } from "@/components/shared/product-identity";
import { ProductThumb } from "@/components/shared/product-thumb";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatPackInfo, formatValidity } from "@/lib/catalog-link-display";
import { formatCurrency } from "@/lib/format";

interface SampleProduct {
	code: string;
	name: string;
	brand: string | null;
	packaging: string | null;
	price: number;
	promoMinQuantity: number | null;
	promoLabel: string | null;
	imageUrl: string | null;
}

interface CatalogPreview {
	title: string;
	validFrom: string | null;
	validTo: string | null;
	expired: boolean;
	totalProducts: number;
	categories: number;
	brands: number;
	withImage: number;
	withPromo: number;
	sample: SampleProduct[];
	warnings: string[];
}

export interface CatalogImportSummary {
	uploadId: string;
	processedRows: number;
	errorRows: number;
}

interface CatalogLinkImportProps {
	supplierCompanyId: string;
	onImported: (summary: CatalogImportSummary) => void;
	/** True while the catalog is being read or saved. */
	onBusyChange: (busy: boolean) => void;
	onPreviewChange: (hasPreview: boolean) => void;
}

const PREVIEW_FAILED = "Não foi possível ler o link. Tente novamente.";
const IMPORT_UNCONFIRMED =
	"A resposta do servidor não chegou. A importação pode ter continuado. Confira o histórico antes de tentar de novo.";

async function postLink<T>(
	endpoint: string,
	body: { url: string; supplierCompanyId: string; expectedProducts?: number },
	fallback: string,
): Promise<{ data: T } | { error: string }> {
	try {
		const response = await fetch(endpoint, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(body),
		});
		const result = (await response.json().catch(() => null)) as {
			data?: T;
			error?: string;
		} | null;
		if (response.ok && result?.data) return { data: result.data };
		return { error: result?.error ?? fallback };
	} catch {
		return { error: fallback };
	}
}

export function CatalogLinkImport({
	supplierCompanyId,
	onImported,
	onBusyChange,
	onPreviewChange,
}: CatalogLinkImportProps) {
	const [url, setUrl] = useState("");
	const [preview, setPreview] = useState<CatalogPreview | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [pending, setPending] = useState<"preview" | "import" | null>(null);
	// State updates are not immediate: the ref is what stops a double submit.
	const inFlight = useRef(false);

	// A preview belongs to one supplier.
	const [previewSupplier, setPreviewSupplier] = useState(supplierCompanyId);
	if (previewSupplier !== supplierCompanyId) {
		setPreviewSupplier(supplierCompanyId);
		setPreview(null);
		setError(null);
	}

	const busy = pending !== null;
	const hasPreview = preview !== null;

	useEffect(() => {
		onBusyChange(busy);
		// A successful import unmounts this form in the same render: the cleanup
		// is what releases the dialog.
		return () => onBusyChange(false);
	}, [busy, onBusyChange]);

	useEffect(() => {
		onPreviewChange(hasPreview);
		return () => onPreviewChange(false);
	}, [hasPreview, onPreviewChange]);

	const handlePreview = async (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		const link = url.trim();
		if (!link || !supplierCompanyId || inFlight.current) return;
		inFlight.current = true;
		setPending("preview");
		setPreview(null);
		setError(null);
		const result = await postLink<CatalogPreview>(
			"/api/upload/link/preview",
			{ url: link, supplierCompanyId },
			PREVIEW_FAILED,
		);
		if ("data" in result) setPreview(result.data);
		else setError(result.error);
		inFlight.current = false;
		setPending(null);
	};

	const handleImport = async () => {
		if (!preview || inFlight.current) return;
		inFlight.current = true;
		setPending("import");
		setError(null);
		const result = await postLink<CatalogImportSummary>(
			"/api/upload/link",
			{
				url: url.trim(),
				supplierCompanyId,
				expectedProducts: preview.totalProducts,
			},
			IMPORT_UNCONFIRMED,
		);
		inFlight.current = false;
		setPending(null);
		if ("data" in result) {
			setPreview(null);
			setUrl("");
			onImported(result.data);
		} else {
			setError(result.error);
		}
	};

	return (
		<div className="space-y-4">
			<form onSubmit={handlePreview} className="space-y-2">
				<Label htmlFor="catalog-link">Link do catálogo</Label>
				<div className="flex flex-col gap-2 sm:flex-row">
					<Input
						id="catalog-link"
						type="url"
						inputMode="url"
						placeholder="https://blobs.isthmus.api.br/..."
						aria-describedby="catalog-link-hint"
						value={url}
						disabled={busy}
						onChange={(event) => {
							setUrl(event.target.value);
							setPreview(null);
							setError(null);
						}}
					/>
					<Button
						type="submit"
						variant={preview ? "outline" : "default"}
						disabled={busy || !url.trim() || !supplierCompanyId}
					>
						{pending === "preview" ? "Lendo catálogo..." : "Pré-visualizar"}
					</Button>
				</div>
				<p id="catalog-link-hint" className="text-xs text-muted-foreground">
					{supplierCompanyId
						? "Aceitos hoje: links de catálogo Isthmus (blobs.isthmus.api.br), como o da D-Mix."
						: "Selecione o fornecedor primeiro. Aceitos hoje: links de catálogo Isthmus (blobs.isthmus.api.br)."}
				</p>
			</form>

			{error && (
				<Alert variant="destructive">
					<AlertCircle className="h-4 w-4" />
					<AlertDescription>{error}</AlertDescription>
				</Alert>
			)}

			{preview && (
				<>
					<PreviewCard preview={preview} />
					{pending === "import" && (
						<p
							role="status"
							className="flex items-center gap-2 text-sm text-muted-foreground"
						>
							<Clock className="size-4 shrink-0 animate-spin" aria-hidden />
							Gravando os produtos. Isso pode levar alguns segundos; não feche
							esta janela.
						</p>
					)}
					<Button className="w-full" onClick={handleImport} disabled={busy}>
						{pending === "import"
							? "Importando..."
							: `Importar ${preview.totalProducts.toLocaleString("pt-BR")} ${preview.totalProducts === 1 ? "produto" : "produtos"}`}
					</Button>
				</>
			)}
		</div>
	);
}

function PreviewCard({ preview }: { preview: CatalogPreview }) {
	const validity = formatValidity(preview.validFrom, preview.validTo);
	const counts = [
		{ label: "Produtos", value: preview.totalProducts },
		{ label: "Categorias", value: preview.categories },
		{ label: "Marcas", value: preview.brands },
		{ label: "Com imagem", value: preview.withImage },
		{ label: "Com promoção por quantidade", value: preview.withPromo },
	];

	return (
		<section
			aria-label="Prévia do catálogo"
			className="space-y-4 rounded-lg border bg-card p-4 shadow-xs"
		>
			<div className="space-y-1">
				<h2 className="text-base font-semibold text-foreground">
					{preview.title}
				</h2>
				<div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
					{validity && <span>{validity}</span>}
					{preview.expired && (
						<Badge variant="outline" className="border-warning text-warning">
							Validade expirada
						</Badge>
					)}
				</div>
			</div>

			{preview.warnings.map((warning) => (
				<Alert key={warning} className="border-warning text-warning">
					<AlertTriangle className="h-4 w-4" />
					<AlertDescription className="text-warning">
						{warning}
					</AlertDescription>
				</Alert>
			))}

			<dl className="grid grid-cols-2 gap-2 sm:grid-cols-5">
				{counts.map((count) => (
					<div
						key={count.label}
						className="flex flex-col-reverse justify-end rounded-lg border bg-muted/30 px-2.5 py-2 text-center"
					>
						<dt className="text-[11px] text-muted-foreground">{count.label}</dt>
						<dd className="text-lg font-semibold tabular-nums text-foreground">
							{count.value.toLocaleString("pt-BR")}
						</dd>
					</div>
				))}
			</dl>

			<div className="space-y-2">
				<p className="text-sm font-medium">
					Amostra ({preview.sample.length} de{" "}
					{preview.totalProducts.toLocaleString("pt-BR")})
				</p>
				<ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
					{preview.sample.map((product, index) => (
						<li
							// biome-ignore lint/suspicious/noArrayIndexKey: a catalog may repeat a code; the sample never reorders
							key={`${product.code}-${index}`}
							className="flex gap-3 rounded-lg border p-3"
						>
							<ProductThumb
								src={product.imageUrl}
								name={product.name}
								size="md"
							/>
							<div className="min-w-0 flex-1 text-xs">
								<p className="font-mono text-muted-foreground">
									{product.code}
								</p>
								<p className="font-medium text-foreground">{product.name}</p>
								<p className="text-muted-foreground">
									{formatPackInfo(product.brand, product.packaging)}
								</p>
								<p className="mt-1 font-mono text-sm font-semibold text-foreground">
									{formatCurrency(product.price)}
								</p>
								<PromoCondition
									minQuantity={product.promoMinQuantity}
									label={product.promoLabel}
								/>
							</div>
						</li>
					))}
				</ul>
			</div>
		</section>
	);
}
