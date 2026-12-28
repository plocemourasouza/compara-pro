import { Check } from "lucide-react";
import { PromoCondition } from "@/components/shared/product-identity";
import { formatPromoCondition } from "@/lib/catalog-link-display";
import { formatCurrency } from "@/lib/format";
import { cn } from "@/lib/utils";

// Small text on the success tint uses the stronger green: `text-success` on
// `bg-success/10` stays under 4.5:1.
const winningClass =
	"bg-success/10 font-mono font-semibold text-success-strong";

export function WinningPrice({
	price,
	label = "Menor preço",
	className,
}: {
	price: number;
	label?: string;
	className?: string;
}) {
	return (
		<span
			className={cn(
				"inline-flex items-center gap-2 rounded-md px-2 py-1",
				winningClass,
				className,
			)}
		>
			{formatCurrency(price)}
			<span className="inline-flex items-center gap-1 font-sans text-[10px] font-medium text-success-strong">
				<span className="inline-grid size-[15px] place-items-center rounded-full bg-success/20">
					<Check className="size-2.5" aria-hidden />
				</span>
				{label}
			</span>
		</span>
	);
}

export function PriceOffer({
	price,
	supplierName,
	best,
	selected = false,
	onSelect,
	promoMinQuantity,
	promoLabel,
}: {
	price: number;
	supplierName: string;
	best: boolean;
	selected?: boolean;
	onSelect?: () => void;
	promoMinQuantity?: number | null;
	promoLabel?: string | null;
}) {
	const name = best
		? `${formatCurrency(price)}, menor preço de ${supplierName}`
		: `${formatCurrency(price)} de ${supplierName}`;
	const pressed = selected ? ", oferta escolhida" : "";
	const promo = formatPromoCondition(promoMinQuantity, promoLabel);
	const condition = promo ? `, ${promo.replace("A partir", "a partir")}` : "";
	return (
		<button
			type="button"
			aria-label={`${name}${pressed}${condition}`}
			aria-pressed={selected}
			onClick={onSelect}
			className={cn(
				"inline-flex min-h-9 flex-col items-start rounded-md px-2 py-1 text-left font-mono",
				best
					? "bg-success/10 font-bold text-success-strong"
					: "font-medium text-foreground/80",
				selected && "ring-2 ring-primary",
			)}
		>
			{formatCurrency(price)}
			{best && (
				<span className="mt-0.5 inline-flex items-center gap-1 font-sans text-[10px] font-medium text-success-strong">
					<Check className="size-2.5" aria-hidden />
					Melhor
				</span>
			)}
			<PromoCondition minQuantity={promoMinQuantity} label={promoLabel} />
		</button>
	);
}
