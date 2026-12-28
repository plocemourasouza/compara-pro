import { CatalogSourceLink } from "@/components/shared/catalog-source-link";
import { ProductThumb } from "@/components/shared/product-thumb";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import { formatPromoCondition } from "@/lib/catalog-link-display";

export interface CatalogInfo {
	brand: string | null;
	imageUrl: string | null;
	packaging: string | null;
	packQuantity: number | null;
	promoMinQuantity: number | null;
	promoLabel: string | null;
	sourceUrl: string | null;
}

/** Read-only catalog data of a product imported by link. */
export function CatalogInfoCard({
	name,
	brand,
	imageUrl,
	packaging,
	packQuantity,
	promoMinQuantity,
	promoLabel,
	sourceUrl,
}: CatalogInfo & { name: string }) {
	const fields = [
		{ label: "Marca", value: brand },
		{ label: "Embalagem", value: packaging },
		{ label: "Unidades por caixa", value: packQuantity },
		{
			label: "Condição do preço",
			value: formatPromoCondition(promoMinQuantity, promoLabel),
		},
	].filter((field) => field.value);

	// Spreadsheet products carry none of this.
	if (fields.length === 0 && !imageUrl && !sourceUrl) return null;

	return (
		<Card>
			<CardHeader>
				<CardTitle className="text-lg">Dados do catálogo</CardTitle>
				<CardDescription>
					Vieram do link importado e não são editáveis aqui.
				</CardDescription>
			</CardHeader>
			<CardContent className="flex flex-col gap-4 sm:flex-row">
				<ProductThumb src={imageUrl} name={name} size="lg" />
				<div className="flex-1 space-y-4">
					<dl className="grid grid-cols-1 gap-x-8 gap-y-4 sm:grid-cols-2">
						{fields.map((field) => (
							<div key={field.label}>
								<dt className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
									{field.label}
								</dt>
								<dd className="mt-1 text-sm text-foreground">{field.value}</dd>
							</div>
						))}
					</dl>
					<CatalogSourceLink url={sourceUrl} label="Ver no catálogo" />
				</div>
			</CardContent>
		</Card>
	);
}
