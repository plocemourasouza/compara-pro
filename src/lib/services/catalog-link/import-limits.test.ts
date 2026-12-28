import { describe, expect, it } from "vitest";
import { decodeEntities } from "./html-text";
import { parseIsthmusCatalog } from "./isthmus-parser";

const card = (code: string, price = "R$ 2,32", conditions = "") =>
	`<div class="card"><span>Cód.: ${code}</span><h3>CAFE</h3><div class="precos"><span class="preco-venda">${price}</span>${conditions}</div></div>`;
const page = (cards: string) =>
	`<section class="quebra itens subcategoria-a ">${cards}</section>`;
const cards = (count: number) =>
	page(Array.from({ length: count }, (_, i) => card(`${i}`)).join(""));

describe("catalog size cap", () => {
	it("accepts 10,000 cards", () => {
		expect(parseIsthmusCatalog(cards(10_000)).products).toHaveLength(10_000);
	});

	it("refuses 10,001 cards with a typed 422", () => {
		expect(() => parseIsthmusCatalog(cards(10_001))).toThrow(
			expect.objectContaining({
				status: 422,
				message: "Este catálogo é grande demais para importar por link.",
			}),
		);
	});
});

describe("numeric bounds", () => {
	it.each(["R$ 10.000.000,00", `R$ ${"9".repeat(100)}`])(
		"skips the card priced %s",
		(price) => {
			const catalog = parseIsthmusCatalog(page(card("1", price) + card("2")));
			expect(catalog.products.map((p) => p.code)).toEqual(["2"]);
			expect(catalog.skipped).toEqual([
				{ index: 1, reason: "Preço ausente ou inválido" },
			]);
		},
	);

	it("accepts the highest price", () => {
		const [product] = parseIsthmusCatalog(
			page(card("1", "R$ 9.999.999,99")),
		).products;
		expect(product?.price).toBe(9_999_999.99);
	});

	it("drops a promo quantity that does not fit a Postgres Int", () => {
		const [product] = parseIsthmusCatalog(
			page(card("1", "R$ 1,00", "A partir de 2147483648 itens")),
		).products;
		expect(product?.promoMinQuantity).toBeNull();
	});
});

describe("decodeEntities", () => {
	it.each(["&toString;", "&valueOf;", "&constructor;", "&naoexiste;"])(
		"keeps the unknown entity %s as written",
		(entity) => {
			expect(decodeEntities(entity)).toBe(entity);
		},
	);
});
