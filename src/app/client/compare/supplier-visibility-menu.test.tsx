/** @vitest-environment jsdom */

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@/test/react";
import { SupplierVisibilityMenu } from "./supplier-visibility-menu";

const suppliers = [
	{ id: "a", name: "Alfa" },
	{ id: "b", name: "Beta" },
];

function open() {
	const trigger = screen.getByRole("button", { name: /Fornecedores/ });
	fireEvent.keyDown(trigger, { key: "Enter" });
}

describe("menu de fornecedores", () => {
	it("mostra visíveis/total no gatilho", () => {
		render(
			<SupplierVisibilityMenu
				suppliers={suppliers}
				hidden={new Set(["b"])}
				onChange={vi.fn()}
			/>,
		);
		expect(
			screen.getByRole("button", { name: "Fornecedores (1/2)" }),
		).toBeInTheDocument();
	});

	it("alterna um fornecedor chamando onChange com novo Set", async () => {
		const onChange = vi.fn();
		render(
			<SupplierVisibilityMenu
				suppliers={suppliers}
				hidden={new Set()}
				onChange={onChange}
			/>,
		);
		open();
		fireEvent.click(
			await screen.findByRole("menuitemcheckbox", { name: "Beta" }),
		);
		expect(onChange).toHaveBeenCalledWith(new Set(["b"]));
	});

	it("não deixa desmarcar o último visível", async () => {
		render(
			<SupplierVisibilityMenu
				suppliers={suppliers}
				hidden={new Set(["b"])}
				onChange={vi.fn()}
			/>,
		);
		open();
		const alfa = await screen.findByRole("menuitemcheckbox", { name: "Alfa" });
		expect(alfa).toHaveAttribute("aria-disabled", "true");
	});

	it("reexibe um fornecedor oculto", async () => {
		const onChange = vi.fn();
		render(
			<SupplierVisibilityMenu
				suppliers={suppliers}
				hidden={new Set(["b"])}
				onChange={onChange}
			/>,
		);
		open();
		fireEvent.click(
			await screen.findByRole("menuitemcheckbox", { name: "Beta" }),
		);
		expect(onChange).toHaveBeenCalledWith(new Set());
	});
});
