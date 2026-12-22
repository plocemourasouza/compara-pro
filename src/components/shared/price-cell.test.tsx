/** @vitest-environment jsdom */

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { render, screen } from "@/test/react";
import { PriceOffer, WinningPrice } from "./price-cell";

function channel(value: number): number {
	const c = value / 255;
	return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function rgb(hex: string): [number, number, number] {
	const h = hex.replace("#", "");
	return [0, 2, 4].map((i) => Number.parseInt(h.slice(i, i + 2), 16)) as [
		number,
		number,
		number,
	];
}

function luminance(hex: string): number {
	const [r, g, b] = rgb(hex);
	return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** `bg-success/10`: 10% da cor sobre o fundo. */
function tint(color: string, background: string): string {
	const fg = rgb(color);
	const bg = rgb(background);
	return `#${fg
		.map((value, i) =>
			Math.round(value * 0.1 + (bg[i] ?? 0) * 0.9)
				.toString(16)
				.padStart(2, "0"),
		)
		.join("")}`;
}

function contrast(a: string, b: string): number {
	const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [
		number,
		number,
	];
	return (hi + 0.05) / (lo + 0.05);
}

/** Tokens de um tema, lidos de globals.css. */
function tokens(selector: ":root" | ".dark"): Record<string, string> {
	const css = readFileSync("src/app/globals.css", "utf8");
	const block = css.slice(css.indexOf(`${selector} {`));
	const body = block.slice(block.indexOf("{") + 1, block.indexOf("}"));
	return Object.fromEntries(
		[...body.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [
			m[1],
			m[2],
		]),
	);
}

describe("célula do menor preço", () => {
	it("PriceOffer vencedor: preço e selo no verde de texto", () => {
		render(<PriceOffer price={10} supplierName="Alfa" best />);

		const button = screen.getByRole("button", { name: /menor preço de Alfa/ });
		expect(button).toHaveClass("bg-success/10", "text-success-strong");
		expect(screen.getByText("Melhor")).toHaveClass("text-success-strong");
	});

	it("PriceOffer comum não usa o verde", () => {
		render(<PriceOffer price={10} supplierName="Beta" best={false} />);

		expect(screen.getByRole("button")).not.toHaveClass("text-success-strong");
	});

	it("WinningPrice usa os mesmos tokens, sem cor fixa", () => {
		render(<WinningPrice price={10} />);

		const label = screen.getByText("Menor preço");
		expect(label).toHaveClass("text-success-strong");
		expect(label.parentElement).toHaveClass(
			"bg-success/10",
			"text-success-strong",
		);
		expect(document.body.innerHTML).not.toMatch(/#[0-9a-f]{6}/i);
	});

	it.each([
		[":root", "card"],
		[":root", "background"],
		[":root", "muted"],
		[".dark", "card"],
		[".dark", "background"],
		[".dark", "muted"],
	] as const)(
		"%s sobre %s: o texto de 10px/12px passa de 4,5:1 (WCAG AA)",
		(theme, surface) => {
			const t = tokens(theme);
			const cell = tint(t.success ?? "", t[surface] ?? "");

			expect(contrast(t["success-strong"] ?? "", cell)).toBeGreaterThanOrEqual(
				4.5,
			);
		},
	);
});
