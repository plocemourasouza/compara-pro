import { beforeEach, describe, expect, it, vi } from "vitest";
import { prismaMock, resetPrismaMock } from "@/test/prisma-mock";
import { TransitionError } from "./pre-order-rules";

vi.mock("@/lib/db", () => ({ prisma: prismaMock }));

const notifyCompany = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("./pre-order-service", () => ({
	PreOrderService: { notifyCompany },
}));

const {
	respond,
	cancel,
	assertRespondable,
	ForbiddenError,
	InvalidResponseError,
} = await import("./pre-order-lifecycle");

const PO = {
	id: "po-1",
	clientId: "client-1",
	supplierId: "sup-1",
	representativeId: "rep-1",
	status: "ACTIVE",
	client: { name: "Mercado Azul" },
	supplier: { name: "Fornecedor X" },
	items: [{ id: "i1" }, { id: "i2" }, { id: "i3" }],
};

function arrange(over: Record<string, unknown> = {}) {
	prismaMock.preOrder.findUnique.mockResolvedValue({ ...PO, ...over } as never);
	prismaMock.preOrder.updateMany.mockResolvedValue({ count: 1 } as never);
	prismaMock.preOrderItem.updateMany.mockResolvedValue({ count: 1 } as never);
	prismaMock.preOrderItem.update.mockResolvedValue({} as never);
	prismaMock.$transaction.mockImplementation((async (
		cb: (tx: typeof prismaMock) => Promise<unknown>,
	) => cb(prismaMock)) as never);
}

function updateData() {
	const call = prismaMock.preOrder.updateMany.mock.calls[0]?.[0];
	return (call?.data ?? {}) as Record<string, unknown>;
}

beforeEach(() => {
	resetPrismaMock();
	notifyCompany.mockClear();
});

describe("respond", () => {
	it("CONFIRM: FINALIZED, all items ACCEPTED, notifies the buyer with the date", async () => {
		arrange();
		const res = await respond("po-1", ["sup-1"], {
			action: "CONFIRM",
			deliveryForecast: "2026-12-20",
			note: "ok",
		});
		expect(res).toEqual({ status: "FINALIZED" });
		const call = prismaMock.preOrder.updateMany.mock.calls[0]?.[0];
		expect(call?.where).toEqual({ id: "po-1", status: "ACTIVE" });
		const data = updateData();
		expect(data.status).toBe("FINALIZED");
		expect(data.responseNote).toBe("ok");
		expect(data.deliveryForecast).toEqual(new Date("2026-12-20T00:00:00Z"));
		expect(data.respondedAt).toBeInstanceOf(Date);
		expect(prismaMock.preOrderItem.updateMany).toHaveBeenCalledWith({
			where: { preOrderId: "po-1", deletedAt: null },
			data: { status: "ACCEPTED" },
		});
		expect(notifyCompany).toHaveBeenCalledWith(
			"client-1",
			"PRE_ORDER_APPROVED",
			"Pedido confirmado",
			"Fornecedor X — previsão de entrega 20/12/2026",
			{ preOrderId: "po-1" },
		);
	});

	it("PARTIAL: accepted vs NOT_FULFILLED with reason, notifies count", async () => {
		arrange();
		const res = await respond("po-1", ["sup-1"], {
			action: "PARTIAL",
			deliveryForecast: "2026-12-20",
			acceptedItemIds: ["i1"],
			notFulfilled: [{ itemId: "i2", reason: "sem estoque" }],
		});
		expect(res).toEqual({ status: "PARTIAL" });
		expect(updateData().status).toBe("PARTIAL");
		expect(prismaMock.preOrderItem.updateMany).toHaveBeenCalledWith({
			where: { preOrderId: "po-1", id: { in: ["i1"] }, deletedAt: null },
			data: { status: "ACCEPTED" },
		});
		expect(prismaMock.preOrderItem.update).toHaveBeenCalledWith({
			where: { id: "i2" },
			data: { status: "NOT_FULFILLED", notFulfilledReason: "sem estoque" },
		});
		expect(prismaMock.preOrderItem.update).toHaveBeenCalledWith({
			where: { id: "i3" },
			data: { status: "NOT_FULFILLED", notFulfilledReason: null },
		});
		expect(notifyCompany).toHaveBeenCalledWith(
			"client-1",
			"PRE_ORDER_PARTIAL",
			"Pedido confirmado parcialmente",
			"Fornecedor X — previsão de entrega 20/12/2026 · 2 itens não atendidos",
			{ preOrderId: "po-1" },
		);
	});

	it("PARTIAL: rejects invalid acceptance (all items / none / foreign)", async () => {
		arrange();
		for (const acceptedItemIds of [["i1", "i2", "i3"], ["zzz"]]) {
			await expect(
				respond("po-1", ["sup-1"], {
					action: "PARTIAL",
					deliveryForecast: "2026-12-20",
					acceptedItemIds,
				}),
			).rejects.toBeInstanceOf(InvalidResponseError);
		}
		expect(prismaMock.preOrder.updateMany).not.toHaveBeenCalled();
	});

	it("REJECT: REJECTED with reason, items untouched, notifies the reason", async () => {
		arrange();
		const res = await respond("po-1", ["sup-1"], {
			action: "REJECT",
			reason: "fora de linha",
		});
		expect(res).toEqual({ status: "REJECTED" });
		const data = updateData();
		expect(data.status).toBe("REJECTED");
		expect(data.rejectionReason).toBe("fora de linha");
		expect(prismaMock.preOrderItem.updateMany).not.toHaveBeenCalled();
		expect(notifyCompany).toHaveBeenCalledWith(
			"client-1",
			"PRE_ORDER_REJECTED",
			"Pedido recusado",
			"Fornecedor X — fora de linha",
			{ preOrderId: "po-1" },
		);
	});

	it("never writes notes", async () => {
		arrange();
		await respond("po-1", ["sup-1"], {
			action: "CONFIRM",
			deliveryForecast: "2026-12-20",
			note: "x",
		});
		expect(Object.keys(updateData())).not.toContain("notes");
	});

	it("Forbidden when the supplier is not represented (nothing written, nobody notified)", async () => {
		arrange();
		await expect(
			respond("po-1", ["other"], { action: "REJECT", reason: "x" }),
		).rejects.toBeInstanceOf(ForbiddenError);
		expect(prismaMock.$transaction).not.toHaveBeenCalled();
		expect(notifyCompany).not.toHaveBeenCalled();
	});

	it("Forbidden when the Pedido does not exist", async () => {
		prismaMock.preOrder.findUnique.mockResolvedValue(null as never);
		await expect(
			respond("nope", ["sup-1"], { action: "REJECT", reason: "x" }),
		).rejects.toBeInstanceOf(ForbiddenError);
	});

	it("TransitionError when already answered", async () => {
		arrange({ status: "FINALIZED" });
		await expect(
			respond("po-1", ["sup-1"], { action: "REJECT", reason: "x" }),
		).rejects.toBeInstanceOf(TransitionError);
		expect(prismaMock.$transaction).not.toHaveBeenCalled();
	});

	it("lost race (count 0) -> TransitionError, no item writes, no notification", async () => {
		arrange();
		prismaMock.preOrder.updateMany.mockResolvedValue({ count: 0 } as never);
		await expect(
			respond("po-1", ["sup-1"], {
				action: "CONFIRM",
				deliveryForecast: "2026-12-20",
			}),
		).rejects.toBeInstanceOf(TransitionError);
		expect(prismaMock.preOrderItem.updateMany).not.toHaveBeenCalled();
		expect(notifyCompany).not.toHaveBeenCalled();
	});
});

describe("cancel", () => {
	it("CANCELLED with reason and notifies the representative agency", async () => {
		arrange();
		const res = await cancel("po-1", "client-1", "desisti");
		expect(res).toEqual({ status: "CANCELLED" });
		const call = prismaMock.preOrder.updateMany.mock.calls[0]?.[0];
		expect(call?.where).toEqual({ id: "po-1", status: "ACTIVE" });
		const data = updateData();
		expect(data.status).toBe("CANCELLED");
		expect(data.cancelReason).toBe("desisti");
		expect(data.cancelledAt).toBeInstanceOf(Date);
		expect(Object.keys(data)).not.toContain("notes");
		expect(notifyCompany).toHaveBeenCalledWith(
			"rep-1",
			"PRE_ORDER_CANCELLED",
			"Pedido cancelado",
			"Mercado Azul cancelou o pedido de Fornecedor X — desisti",
			{ preOrderId: "po-1" },
		);
	});

	it("reason is optional", async () => {
		arrange();
		await cancel("po-1", "client-1");
		expect(updateData().cancelReason).toBeNull();
		expect(notifyCompany).toHaveBeenCalledWith(
			"rep-1",
			"PRE_ORDER_CANCELLED",
			"Pedido cancelado",
			"Mercado Azul cancelou o pedido de Fornecedor X",
			{ preOrderId: "po-1" },
		);
	});

	it("Forbidden for a different buyer", async () => {
		arrange();
		await expect(cancel("po-1", "client-2")).rejects.toBeInstanceOf(
			ForbiddenError,
		);
		expect(prismaMock.preOrder.updateMany).not.toHaveBeenCalled();
	});

	it("TransitionError when not ACTIVE, and on a lost race", async () => {
		arrange({ status: "PARTIAL" });
		await expect(cancel("po-1", "client-1")).rejects.toBeInstanceOf(
			TransitionError,
		);
		arrange();
		prismaMock.preOrder.updateMany.mockResolvedValue({ count: 0 } as never);
		await expect(cancel("po-1", "client-1")).rejects.toBeInstanceOf(
			TransitionError,
		);
		expect(notifyCompany).not.toHaveBeenCalled();
	});
});

describe("assertRespondable", () => {
	it("passes when every order is in scope and ACTIVE", async () => {
		prismaMock.preOrder.findMany.mockResolvedValue([
			{ id: "a", supplierId: "sup-1", status: "ACTIVE" },
			{ id: "b", supplierId: "sup-1", status: "ACTIVE" },
		] as never);
		await expect(
			assertRespondable(["a", "b"], ["sup-1"]),
		).resolves.toBeUndefined();
	});

	it("ForbiddenError when an id is missing or out of scope", async () => {
		prismaMock.preOrder.findMany.mockResolvedValue([
			{ id: "a", supplierId: "sup-1", status: "ACTIVE" },
			{ id: "b", supplierId: "sup-9", status: "ACTIVE" },
		] as never);
		await expect(
			assertRespondable(["a", "b"], ["sup-1"]),
		).rejects.toBeInstanceOf(ForbiddenError);
		prismaMock.preOrder.findMany.mockResolvedValue([
			{ id: "a", supplierId: "sup-1", status: "ACTIVE" },
		] as never);
		await expect(
			assertRespondable(["a", "zz"], ["sup-1"]),
		).rejects.toBeInstanceOf(ForbiddenError);
	});

	it("TransitionError when any order is no longer ACTIVE", async () => {
		prismaMock.preOrder.findMany.mockResolvedValue([
			{ id: "a", supplierId: "sup-1", status: "ACTIVE" },
			{ id: "b", supplierId: "sup-1", status: "CANCELLED" },
		] as never);
		await expect(
			assertRespondable(["a", "b"], ["sup-1"]),
		).rejects.toBeInstanceOf(TransitionError);
	});
});
