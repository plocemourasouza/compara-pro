"use client";

import { ChevronDown, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "@/components/ui/collapsible";

interface ImportError {
	row: number;
	error: string;
}

interface ImportErrorsBannerProps {
	uploadId: string;
}

export function ImportErrorsBanner({ uploadId }: ImportErrorsBannerProps) {
	const [errorRows, setErrorRows] = useState(0);
	const [errors, setErrors] = useState<ImportError[]>([]);

	useEffect(() => {
		let cancelled = false;
		setErrorRows(0);
		setErrors([]);
		(async () => {
			try {
				const response = await fetch(`/api/upload/${uploadId}/detail`);
				if (!response.ok) return;
				const body: {
					upload?: { errorRows?: number; errors?: ImportError[] };
				} = await response.json();
				if (cancelled) return;
				setErrorRows(body.upload?.errorRows ?? 0);
				setErrors(Array.isArray(body.upload?.errors) ? body.upload.errors : []);
			} catch {
				// Sem detalhes, sem banner: a comparação segue utilizável.
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [uploadId]);

	if (errorRows <= 0) return null;

	const unlisted = errorRows - errors.length;

	return (
		<Alert variant="destructive">
			<TriangleAlert className="size-4" aria-hidden />
			<AlertTitle>{errorRows} linha(s) não foram importadas</AlertTitle>
			<AlertDescription>
				<Collapsible>
					<CollapsibleTrigger asChild>
						<Button variant="link" size="sm" className="h-auto p-0">
							Ver linhas
							<ChevronDown className="size-4" aria-hidden />
						</Button>
					</CollapsibleTrigger>
					<CollapsibleContent>
						<ul className="mt-2 space-y-1 text-sm">
							{errors.map((item) => (
								<li key={`${item.row}-${item.error}`}>
									Linha {item.row}: {item.error}
								</li>
							))}
							{unlisted > 0 && <li>+{unlisted} não listadas</li>}
						</ul>
					</CollapsibleContent>
				</Collapsible>
			</AlertDescription>
		</Alert>
	);
}
