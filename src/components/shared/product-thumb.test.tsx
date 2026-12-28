/** @vitest-environment jsdom */

import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@/test/react";
import { ProductThumb } from "./product-thumb";

const src = "https://blobs.isthmus.api.br/cafe.png";

describe("miniatura do produto", () => {
	it("carrega a imagem de forma preguiçosa e sem referrer", () => {
		render(<ProductThumb src={src} name="Café 500g" />);
		const img = screen.getByRole("img", { name: "Café 500g" });
		expect(img.tagName).toBe("IMG");
		expect(img).toHaveAttribute("src", src);
		expect(img).toHaveAttribute("loading", "lazy");
		expect(img).toHaveAttribute("decoding", "async");
		expect(img).toHaveAttribute("referrerpolicy", "no-referrer");
	});

	it.each([
		["sem URL", null],
		["com http", "http://blobs.isthmus.api.br/cafe.png"],
		["com data:", "data:image/png;base64,AAAA"],
	])("mostra o marcador neutro %s", (_label, value) => {
		const { container } = render(<ProductThumb src={value} name="Café 500g" />);
		expect(
			screen.getByRole("img", { name: "Sem imagem de Café 500g" }),
		).toBeInTheDocument();
		expect(container.querySelector("img")).toBeNull();
	});

	it("troca pelo marcador quando a imagem falha, no mesmo tamanho", () => {
		const { container } = render(<ProductThumb src={src} name="Café 500g" />);
		const size = screen.getByRole("img").parentElement?.className;
		fireEvent.error(screen.getByRole("img"));
		const fallback = screen.getByRole("img", {
			name: "Sem imagem de Café 500g",
		});
		expect(container.querySelector("img")).toBeNull();
		expect(fallback.parentElement?.className).toBe(size);
	});

	it("tenta de novo quando a URL muda depois de uma falha", () => {
		const { rerender } = render(<ProductThumb src={src} name="Café" />);
		fireEvent.error(screen.getByRole("img"));
		rerender(<ProductThumb src={`${src}?v=2`} name="Café" />);
		expect(screen.getByRole("img", { name: "Café" })).toHaveAttribute(
			"src",
			`${src}?v=2`,
		);
	});
});
