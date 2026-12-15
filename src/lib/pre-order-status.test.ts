import { describe, expect, it } from "vitest";
import {
	formatForecast,
	PRE_ORDER_ITEM_STATUS_LABEL,
	PRE_ORDER_STATUS_BADGE,
	PRE_ORDER_STATUS_LABEL,
	preOrderStatusBadge,
	preOrderStatusLabel,
} from "./pre-order-status";

describe("labels", () => {
	it("maps every status to its pt-BR label", () => {
		expect(PRE_ORDER_STATUS_LABEL).toEqual({
			ACTIVE: "Em análise",
			FINALIZED: "Confirmado",
			REJECTED: "Recusado",
			PARTIAL: "Parcial",
			CANCELLED: "Cancelado",
			EXPIRED: "Expirado",
		});
		expect(PRE_ORDER_ITEM_STATUS_LABEL).toMatchObject({
			ACCEPTED: "Atendido",
			NOT_FULFILLED: "Não atendido",
		});
	});

	it("never says pré-pedido on screen", () => {
		const all = [
			...Object.values(PRE_ORDER_STATUS_LABEL),
			...Object.values(PRE_ORDER_ITEM_STATUS_LABEL),
		];
		for (const label of all)
			expect(label.toLowerCase()).not.toMatch(/pr[ée]-?pedido/);
	});

	it("falls back to the raw value for an unknown status", () => {
		expect(preOrderStatusLabel("WHATEVER")).toBe("WHATEVER");
		expect(preOrderStatusLabel("PARTIAL")).toBe("Parcial");
	});
});

describe("badge classes", () => {
	it("uses design tokens only (no orange, no raw colors)", () => {
		expect(PRE_ORDER_STATUS_BADGE.ACTIVE).toBe("bg-primary/10 text-primary");
		expect(PRE_ORDER_STATUS_BADGE.FINALIZED).toBe("bg-success/10 text-success");
		expect(PRE_ORDER_STATUS_BADGE.REJECTED).toBe(
			"bg-destructive/10 text-destructive",
		);
		expect(PRE_ORDER_STATUS_BADGE.PARTIAL).toBe("bg-warning/10 text-warning");
		expect(PRE_ORDER_STATUS_BADGE.CANCELLED).toBe(
			"bg-muted text-muted-foreground",
		);
		expect(PRE_ORDER_STATUS_BADGE.EXPIRED).toBe(
			"bg-muted text-muted-foreground",
		);
		for (const cls of Object.values(PRE_ORDER_STATUS_BADGE)) {
			expect(cls).not.toMatch(/orange|amber|yellow/);
		}
	});

	it("falls back to the muted style for an unknown status", () => {
		expect(preOrderStatusBadge("WHATEVER")).toBe(
			"bg-muted text-muted-foreground",
		);
	});
});

describe("formatForecast", () => {
	it("formats dd/mm/aaaa without shifting the day", () => {
		expect(formatForecast("2026-12-20")).toBe("20/12/2026");
		expect(formatForecast("2026-01-01")).toBe("01/01/2026");
	});

	it("accepts a full ISO timestamp from the API", () => {
		expect(formatForecast("2026-12-20T00:00:00.000Z")).toBe("20/12/2026");
	});

	it("returns an empty string for missing or invalid input", () => {
		expect(formatForecast(null)).toBe("");
		expect(formatForecast(undefined)).toBe("");
		expect(formatForecast("nope")).toBe("");
	});
});
