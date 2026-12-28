"use client";

import { ImageOff } from "lucide-react";
import { useState } from "react";
import { safeHttpsUrl } from "@/lib/catalog-link-display";
import { cn } from "@/lib/utils";

const SIZES = {
	sm: "size-10",
	md: "size-16",
	lg: "size-32",
} as const;

interface ProductThumbProps {
	src: string | null | undefined;
	name: string;
	size?: keyof typeof SIZES;
	className?: string;
}

/** Fixed-size product photo; same footprint with or without an image. */
export function ProductThumb({
	src,
	name,
	size = "sm",
	className,
}: ProductThumbProps) {
	const [failedSrc, setFailedSrc] = useState<string | null>(null);
	const url = safeHttpsUrl(src);
	const visible = url !== null && url !== failedSrc;

	return (
		<span
			className={cn(
				"inline-grid shrink-0 place-items-center overflow-hidden rounded-md border border-border",
				SIZES[size],
				className,
			)}
		>
			{visible ? (
				// biome-ignore lint/performance/noImgElement: remote catalog hosts are not configured for next/image and the Vercel Hobby image-optimization quota must not be spent
				<img
					src={url}
					alt={name}
					loading="lazy"
					decoding="async"
					referrerPolicy="no-referrer"
					className="size-full bg-white object-contain"
					onError={() => setFailedSrc(url)}
				/>
			) : (
				<span
					role="img"
					aria-label={`Sem imagem de ${name}`}
					className="grid size-full place-items-center bg-muted text-muted-foreground"
				>
					<ImageOff className="size-4" aria-hidden />
				</span>
			)}
		</span>
	);
}
