"use client";

import { ExternalLink } from "lucide-react";
import { safeHttpsUrl } from "@/lib/catalog-link-display";

/** Opens the catalog a list or product came from, in a new tab. */
export function CatalogSourceLink({
	url,
	label = "Abrir catálogo",
}: {
	url: string | null | undefined;
	label?: string;
}) {
	const href = safeHttpsUrl(url);
	if (!href) return null;
	return (
		<a
			href={href}
			target="_blank"
			rel="noopener noreferrer"
			// Inside a clickable row: opening the source must not open the detail.
			onClick={(event) => event.stopPropagation()}
			onKeyDown={(event) => event.stopPropagation()}
			className="inline-flex items-center gap-1 text-xs font-medium text-primary underline-offset-2 hover:underline"
		>
			{label}
			<ExternalLink className="size-3" aria-hidden />
			<span className="sr-only">(abre em nova aba)</span>
		</a>
	);
}
