import { describe, expect, it } from "vitest";
import {
	formatPackInfo,
	formatPromoCondition,
	formatValidity,
	safeHttpsUrl,
} from "./catalog-link-display";

describe("exibição de dados de catálogo", () => {
	it("só aceita URL https", () => {
		expect(safeHttpsUrl("https://blobs.isthmus.api.br/a.png")).toBe(
			"https://blobs.isthmus.api.br/a.png",
		);
		for (const bad of [
			"http://blobs.isthmus.api.br/a.png",
			"javascript:alert(1)",
			"data:image/png;base64,AAAA",
			"não é url",
			"",
			null,
			undefined,
		]) {
			expect(safeHttpsUrl(bad)).toBeNull();
		}
	});

	it("formata a validade em UTC, sem voltar um dia", () => {
		expect(
			formatValidity("2026-12-01T00:00:00.000Z", "2026-12-31T00:00:00.000Z"),
		).toBe("Preços válidos de 01/12/2026 até 31/12/2026");
		expect(formatValidity(null, "2026-12-31T00:00:00.000Z")).toBe(
			"Preços válidos até 31/12/2026",
		);
		expect(formatValidity("2026-12-01T00:00:00.000Z", null)).toBe(
			"Preços válidos a partir de 01/12/2026",
		);
		expect(formatValidity(null, null)).toBeNull();
	});

	it("junta marca e embalagem", () => {
		expect(formatPackInfo("Marca X", "24X500ML")).toBe("Marca X · 24X500ML");
		expect(formatPackInfo(null, "24X500ML")).toBe("24X500ML");
		expect(formatPackInfo(undefined, null)).toBeNull();
	});

	it("descreve a condição de quantidade da promoção", () => {
		expect(formatPromoCondition(7, null)).toBe("A partir de 7 itens");
		expect(formatPromoCondition(7, "4,17% Off")).toBe(
			"A partir de 7 itens · 4,17% Off",
		);
		expect(formatPromoCondition(1, null)).toBe("A partir de 1 item");
		expect(formatPromoCondition(null, "4,17% Off")).toBeNull();
	});
});
