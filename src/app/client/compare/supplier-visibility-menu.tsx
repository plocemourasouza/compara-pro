"use client";

import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuCheckboxItem,
	DropdownMenuContent,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

interface SupplierVisibilityMenuProps {
	suppliers: Array<{ id: string; name: string }>;
	hidden: Set<string>;
	onChange: (hidden: Set<string>) => void;
}

export function SupplierVisibilityMenu({
	suppliers,
	hidden,
	onChange,
}: SupplierVisibilityMenuProps) {
	const visibleCount = suppliers.filter((s) => !hidden.has(s.id)).length;

	const toggle = (id: string, visible: boolean) => {
		const next = new Set(hidden);
		if (visible) next.delete(id);
		else next.add(id);
		onChange(next);
	};

	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<Button variant="outline" size="sm">
					Fornecedores ({visibleCount}/{suppliers.length})
					<ChevronDown className="size-4" aria-hidden />
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end">
				<DropdownMenuLabel>Fornecedores visíveis</DropdownMenuLabel>
				<DropdownMenuSeparator />
				{suppliers.map((supplier) => {
					const visible = !hidden.has(supplier.id);
					return (
						<DropdownMenuCheckboxItem
							key={supplier.id}
							checked={visible}
							disabled={visible && visibleCount <= 1}
							onSelect={(event) => event.preventDefault()}
							onCheckedChange={(checked) =>
								toggle(supplier.id, checked === true)
							}
						>
							{supplier.name}
						</DropdownMenuCheckboxItem>
					);
				})}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
