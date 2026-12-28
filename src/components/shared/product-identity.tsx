import { ProductThumb } from "@/components/shared/product-thumb";
import {
	formatPackInfo,
	formatPromoCondition,
} from "@/lib/catalog-link-display";
import { cn } from "@/lib/utils";

/** The catalog condition of a price, so it is never read as the normal one. */
export function PromoCondition({
	minQuantity,
	label,
	className,
}: {
	minQuantity: number | null | undefined;
	label: string | null | undefined;
	className?: string;
}) {
	const condition = formatPromoCondition(minQuantity, label);
	if (!condition) return null;
	return (
		<span
			className={cn(
				"block font-sans text-[11px] font-medium text-warning",
				className,
			)}
		>
			{condition}
		</span>
	);
}

/** Photo, name, brand and pack of a product in a table cell. */
export function ProductIdentity({
	name,
	brand,
	packaging,
	imageUrl,
	children,
}: {
	name: string;
	brand?: string | null;
	packaging?: string | null;
	imageUrl?: string | null;
	children?: React.ReactNode;
}) {
	const pack = formatPackInfo(brand, packaging);
	return (
		<div className="flex items-center gap-3">
			<ProductThumb src={imageUrl} name={name} />
			<div className="min-w-40 whitespace-normal">
				<span className="block font-medium text-foreground">{name}</span>
				{pack && (
					<span className="block text-[11px] text-muted-foreground">
						{pack}
					</span>
				)}
				{children}
			</div>
		</div>
	);
}
