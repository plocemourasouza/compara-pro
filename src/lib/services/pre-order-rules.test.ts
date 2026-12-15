import { describe, expect, it } from "vitest";
import {
	acceptedAmount,
	nextStatus,
	TransitionError,
	validatePartial,
} from "./pre-order-rules";

const statuses = [
	"ACTIVE",
	"FINALIZED",
	"REJECTED",
	"PARTIAL",
	"CANCELLED",
] as const;
const actions = ["CONFIRM", "PARTIAL", "REJECT", "CANCEL"] as const;
const target = {
	CONFIRM: "FINALIZED",
	PARTIAL: "PARTIAL",
	REJECT: "REJECTED",
	CANCEL: "CANCELLED",
} as const;

describe("nextStatus", () => {
	for (const from of statuses) {
		for (const action of actions) {
			if (from === "ACTIVE") {
				it(`${from} + ${action} -> ${target[action]}`, () => {
					expect(nextStatus(from, action)).toBe(target[action]);
				});
			} else {
				it(`${from} + ${action} throws TransitionError`, () => {
					expect(() => nextStatus(from, action)).toThrow(TransitionError);
				});
			}
		}
	}

	it("carries the rejected transition in the error", () => {
		try {
			nextStatus("CANCELLED", "CONFIRM");
			expect.unreachable();
		} catch (e) {
			expect(e).toBeInstanceOf(TransitionError);
			expect(e).toMatchObject({ from: "CANCELLED", action: "CONFIRM" });
		}
	});
});

describe("validatePartial", () => {
	const all = ["i1", "i2", "i3"];

	it("accepts a strict, non-empty subset", () => {
		expect(validatePartial(all, ["i1"])).toEqual({ ok: true });
		expect(validatePartial(all, ["i1", "i3"])).toEqual({ ok: true });
	});

	it("rejects none accepted", () => {
		expect(validatePartial(all, [])).toMatchObject({ ok: false });
	});

	it("rejects all accepted (that is a full confirmation)", () => {
		expect(validatePartial(all, [...all])).toMatchObject({ ok: false });
	});

	it("rejects an id that is not in the Pedido", () => {
		expect(validatePartial(all, ["i1", "zzz"])).toMatchObject({ ok: false });
	});

	it("rejects duplicated accepted ids that would fake a subset", () => {
		expect(validatePartial(all, ["i1", "i1"])).toMatchObject({ ok: false });
	});
});

describe("acceptedAmount", () => {
	it("sums only accepted items", () => {
		expect(
			acceptedAmount([
				{ status: "ACCEPTED", totalPrice: 10.5 },
				{ status: "NOT_FULFILLED", totalPrice: 99 },
				{ status: "PENDING", totalPrice: 5 },
				{ status: "ACCEPTED", totalPrice: 4.5 },
			]),
		).toBe(15);
	});

	it("avoids float drift and handles empty input", () => {
		expect(
			acceptedAmount([
				{ status: "ACCEPTED", totalPrice: 0.1 },
				{ status: "ACCEPTED", totalPrice: 0.2 },
			]),
		).toBe(0.3);
		expect(acceptedAmount([])).toBe(0);
	});
});
