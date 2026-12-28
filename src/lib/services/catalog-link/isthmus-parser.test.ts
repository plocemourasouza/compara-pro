import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CatalogLinkError } from "./errors";
import { isCatalogExpired, parseIsthmusCatalog } from "./isthmus-parser";

const FIXTURE = readFileSync(
	new URL("./__fixtures__/isthmus-catalog.html", import.meta.url),
	"utf-8",
);

interface CardParts {
	code?: string;
	name?: string;
	price?: string;
	pack?: string;
	href?: string;
	src?: string;
	brand?: string;
}

function card(parts: CardParts = {}): string {
	const {
		code = "1",
		name = "CAFE",
		price = "R$ 2,32",
		pack = "24X500ML",
		href = "https://loja.example/p/1",
		src = "https://blobs.isthmus.api.br/imagens/1.png",
		brand = "MARCA",
	} = parts;
	return `<div class="col-lg-3 col-md-4 col-sm-6"><div class="card"><div class="img"><a title="t" target="_blank" href="${href}"><img alt="t" src="${src}" /></a></div><span>Cód.: ${code}</span><h3>${name}</h3><span><strong>${brand}</strong></span><div class="infos"><span>${pack}</span></div><div class="precos"><span class="preco-venda">${price}</span></div></div></div>`;
}

function page(cards: string, header = "<h1>Lista</h1>"): string {
	return `${header}<section class="quebra separador subcategoria-a "><h2>CAT</h2></section><section class="quebra itens subcategoria-a ">${cards}</section>`;
}

function only(parts: CardParts) {
	const [product] = parseIsthmusCatalog(page(card(parts))).products;
	if (!product) throw new Error("card was skipped");
	return product;
}

describe("parseIsthmusCatalog", () => {
	it("reads title, validity and every card of the real structure", () => {
		const catalog = parseIsthmusCatalog(FIXTURE);

		expect(catalog.title).toBe("Geral D-Mix");
		// Noon UTC: the same calendar day in Brazil and in UTC.
		expect(catalog.validFrom?.toISOString()).toBe("2026-12-21T12:00:00.000Z");
		expect(catalog.validTo?.toISOString()).toBe("2026-12-24T12:00:00.000Z");
		expect(catalog.skipped).toEqual([]);
		expect(catalog.products).toHaveLength(3);
		expect(catalog.products[1]).toEqual({
			code: "43579",
			name: "CONHAQUE DREHER",
			brand: "DREHER - CAMPARI",
			category: "CONHAQUE",
			packaging: "1X900ML",
			packQuantity: 1,
			price: 24.48,
			promoMinQuantity: 2,
			promoLabel: "4,17% Off",
			sourceUrl:
				"https://www.dmixdistribuidora.com.br/dmix/catalogo/produto/conhaque-dreher/1387363",
			imageUrl:
				"https://isthmusblobs.blob.core.windows.net/imagens/291-Produto-43579-media-a43e3983-f774-4413-802e-e20f67391fc5.png",
		});
		expect(catalog.products[0]).toMatchObject({
			code: "40769",
			packaging: "2.000X0,8G",
			packQuantity: 2000,
			price: 0.01,
			promoMinQuantity: null,
			promoLabel: null,
		});
		expect(catalog.products[2]).toMatchObject({
			category: "CONHAQUE",
			promoMinQuantity: null,
			promoLabel: null,
		});
	});

	it.each([
		["24X500ML", 24],
		["24x500ML", 24],
		["12X6X200ML", 12],
		["2.000X0,8G", 2000],
		["FARDO", null],
		["1.5X2L", null],
		["99999999999X1UN", null],
	])("pack %s → %s and keeps the raw string", (pack, quantity) => {
		expect(only({ pack })).toMatchObject({
			packaging: pack,
			packQuantity: quantity,
		});
	});

	it("reads thousands in the price and decodes entities once", () => {
		const product = only({
			price: "R$ 1.234,56",
			name: "CAF&#201; &amp; A&Ccedil;&Uacute;CAR &amp;lt;b&#x26;",
		});
		expect(product.price).toBe(1234.56);
		expect(product.name).toBe("CAFÉ & AÇÚCAR &lt;b&");
	});

	it("drops characters PostgreSQL cannot store", () => {
		expect(only({ name: "A&#0;B&#xD800;C&#99999999;D" }).name).toBe("ABCD");
	});

	it("skips cards without code, name or a readable price, keeping their position", () => {
		const catalog = parseIsthmusCatalog(
			page(
				[
					card({ code: "" }),
					card({ name: " " }),
					card({ price: "sob consulta" }),
					card({ price: "R$ 0,00" }),
					card({ code: "9".repeat(100) }),
					card({ code: "ok" }),
				].join(""),
			),
		);
		expect(catalog.products.map((p) => p.code)).toEqual(["ok"]);
		expect(catalog.skipped).toEqual([
			{ index: 1, reason: "Produto sem código" },
			{ index: 2, reason: "Produto sem nome" },
			{ index: 3, reason: "Preço ausente ou inválido" },
			{ index: 4, reason: "Preço ausente ou inválido" },
			{ index: 5, reason: "Código muito longo" },
		]);
	});

	it.each([
		"javascript:alert(1)",
		"data:image/svg+xml,x",
		"http://blobs.isthmus.api.br/a.png",
		"/relative.png",
		"",
	])("never keeps the URL %s", (url) => {
		const product = only({ href: url, src: url });
		expect(product.sourceUrl).toBeNull();
		expect(product.imageUrl).toBeNull();
	});

	it("keeps images only from the allowed hosts", () => {
		expect(only({ src: "https://evil.example/a.png" }).imageUrl).toBeNull();
		expect(
			only({ src: "https://blobs.isthmus.api.br.evil.example/a.png" }).imageUrl,
		).toBeNull();
		expect(
			only({ src: "https://u:p@blobs.isthmus.api.br/a.png" }).imageUrl,
		).toBeNull();
	});

	it("caps long text and turns blank optional fields into null", () => {
		const product = only({ name: "x".repeat(5000), brand: " ", pack: "" });
		expect(product.name).toHaveLength(200);
		expect(product.brand).toBeNull();
		expect(product.packaging).toBeNull();
		expect(product.packQuantity).toBeNull();
	});

	it("has no validity when dates are absent or impossible", () => {
		expect(parseIsthmusCatalog(page(card())).validTo).toBeNull();
		const impossible = parseIsthmusCatalog(
			page(card(), "<p>Preços válidos de 31/02/2026 até 99/99/2026</p>"),
		);
		expect(impossible.validFrom).toBeNull();
		expect(impossible.validTo).toBeNull();
	});

	it.each([
		["another page", "<html><h1>Olá</h1></html>"],
		["empty text", ""],
		["sections without cards", page("")],
	])("throws a typed error for %s", (_label, html) => {
		expect(() => parseIsthmusCatalog(html)).toThrow(CatalogLinkError);
		try {
			parseIsthmusCatalog(html);
		} catch (error) {
			expect(error).toMatchObject({ code: "NOT_RECOGNIZED", status: 422 });
		}
	});
});

describe("isCatalogExpired", () => {
	const validTo = new Date("2026-12-24T12:00:00.000Z");
	it("is valid until the end of the last day in Brasília", () => {
		expect(isCatalogExpired(validTo, new Date("2026-12-25T02:59:00Z"))).toBe(
			false,
		);
		expect(isCatalogExpired(validTo, new Date("2026-12-25T03:00:00Z"))).toBe(
			true,
		);
	});
	it("a catalog without validity never expires", () => {
		expect(isCatalogExpired(null, new Date())).toBe(false);
	});
});
