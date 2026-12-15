"use client";

import { Button } from "@/components/ui/button";
import { Toggle } from "@/components/ui/toggle";

interface SupplierFilterChipsProps {
	suppliers: Array<{ id: string; name: string }>;
	hidden: ReadonlySet<string>;
	onChange: (hidden: Set<string>) => void;
}

/** Always-visible supplier filter: pressed chip = supplier takes part in the ranking. */
export function SupplierFilterChips({
	suppliers,
	hidden,
	onChange,
}: SupplierFilterChipsProps) {
	const toggle = (id: string, visible: boolean) => {
		const next = new Set(hidden);
		if (visible) next.delete(id);
		else next.add(id);
		onChange(next);
	};

	return (
		<fieldset className="flex min-w-0 flex-wrap items-center gap-2">
			<legend className="sr-only">Fornecedores no ranking</legend>
			<span className="text-sm font-medium text-muted-foreground" aria-hidden>
				Fornecedores
			</span>
			{suppliers.map((supplier) => (
				<Toggle
					key={supplier.id}
					variant="outline"
					size="sm"
					className="max-w-full truncate"
					pressed={!hidden.has(supplier.id)}
					onPressedChange={(pressed) => toggle(supplier.id, pressed)}
				>
					{supplier.name}
				</Toggle>
			))}
			<Button
				variant="ghost"
				size="sm"
				onClick={() => onChange(new Set())}
				disabled={hidden.size === 0}
			>
				Todos
			</Button>
			<Button
				variant="ghost"
				size="sm"
				onClick={() => onChange(new Set(suppliers.map((s) => s.id)))}
				disabled={hidden.size === suppliers.length}
			>
				Nenhum
			</Button>
		</fieldset>
	);
}
