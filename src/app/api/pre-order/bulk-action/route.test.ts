import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockDeep, mockReset } from "vitest-mock-extended";
import { Prisma, type PrismaClient } from "@/generated/prisma";
import { fakeUser } from "@/test/auth-mock";
import { prismaMock, resetPrismaMock } from "@/test/prisma-mock";

vi.mock("@/lib/db", () => ({ prisma: prismaMock }));

/** Work handed to Next's `after`: it runs only when a test calls it. */
const deferred = vi.hoisted(() => [] as (() => Promise<void>)[]);
vi.mock("next/server", async (importOriginal) => ({
	...(await importOriginal<typeof import("next/server")>()),
	after: (task: () => Promise<void>) => {
		deferred.push(task);
	},
}));
const sendNotificationEmail = vi.hoisted(() =>
	vi.fn(async (): Promise<void> => undefined),
);
vi.mock("@/lib/email/mailer", () => ({ sendNotificationEmail }));

const notifyCompany = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@/lib/services/pre-order-service", () => ({
	PreOrderService: { notifyCompany },
}));
vi.mock("@/lib/auth-scope", () => ({
	getRepresentedSupplierIds: vi.fn(async () => ["sup-1"]),
}));
vi.mock("@/lib/auth-server", () => ({
	requireAuth: vi.fn(),
	AuthError: class AuthError extends Error {
		status: number;
		constructor(message: string, status: number) {
			super(message);
			this.status = status;
		}
	},
}));

const { requireAuth, AuthError } = await import("@/lib/auth-server");
const { POST } = await import("./route");

// In-memory Pedidos and items. A transaction that throws restores both
// (rollback). The global client writes to the same maps, outside any snapshot,
// so a stray write through it is both visible and asserted against.
type Row = {
	id: string;
	status: string;
	representativeId: string;
	supplierId: string;
	data: Record<string, unknown>;
};
const txMock = mockDeep<PrismaClient>();
let db = new Map<string, Row>();
/** Item status by Pedido id (one item each). */
let items = new Map<string, string>();
/** Ids answered or cancelled by someone else between the read and the write. */
let lostRace = new Set<string>();
/** The item write fails after the Pedidos were already updated. */
let brokenItemWrite = false;
/** Order of commit and notifications. */
let events: string[] = [];

function seed(id: string, over: Partial<Row> = {}) {
	db.set(id, {
		id,
		status: "ACTIVE",
		representativeId: "rep-1",
		supplierId: "sup-1",
		data: {},
		...over,
	});
	items.set(id, "PENDING");
}

function view(row: Row) {
	return {
		...row,
		clientId: `client-${row.id}`,
		client: { name: "Mercado Azul" },
		supplier: { name: "Fornecedor X" },
		items: [{ id: `item-${row.id}` }],
	};
}

const statuses = () => [...db.values()].map((r) => r.status);
const itemStatuses = () => [...items.values()];

function arrangeDb() {
	resetPrismaMock();
	mockReset(txMock);
	db = new Map();
	items = new Map();
	lostRace = new Set();
	brokenItemWrite = false;
	events = [];
	for (const id of ["a", "b", "c"]) seed(id);
	prismaMock.user.findMany.mockImplementation((async (args: {
		where: { companyId: { in: string[] } };
	}) =>
		args.where.companyId.in.map((companyId) => ({
			id: `user-${companyId}`,
			email: `${companyId}@buyer.test`,
			companyId,
		}))) as never);
	prismaMock.notification.createMany.mockImplementation((async () => {
		events.push("notify");
		return { count: 1 };
	}) as never);

	for (const client of [prismaMock, txMock]) {
		client.preOrder.findMany.mockImplementation((async (args: {
			where: { id: { in: string[] } };
		}) =>
			args.where.id.in.flatMap((id) => {
				const row = db.get(id);
				return row ? [view(row)] : [];
			})) as never);
		client.preOrder.updateManyAndReturn.mockImplementation((async (args: {
			where: { id: { in: string[] } };
			data: Record<string, unknown> & { status: string };
		}) =>
			args.where.id.in.flatMap((id) => {
				const row = db.get(id);
				if (row?.status !== "ACTIVE" || lostRace.has(id)) return [];
				db.set(id, { ...row, status: args.data.status, data: args.data });
				return [{ id }];
			})) as never);
		client.preOrderItem.updateMany.mockImplementation((async (args: {
			where: { preOrderId: { in: string[] } };
			data: { status: string };
		}) => {
			const ids = args.where.preOrderId.in;
			for (const id of ids) items.set(id, args.data.status);
			if (brokenItemWrite) throw new Error("connection reset: secret-host");
			return { count: ids.length };
		}) as never);
	}
	prismaMock.$transaction.mockImplementation((async (
		cb: (tx: typeof txMock) => Promise<unknown>,
	) => {
		const snapshot = { db: new Map(db), items: new Map(items) };
		try {
			const result = await cb(txMock);
			events.push("commit");
			return result;
		} catch (error) {
			({ db, items } = snapshot);
			throw error;
		}
	}) as never);
}

function expectNoGlobalWrites() {
	for (const write of [
		prismaMock.preOrder.update,
		prismaMock.preOrder.updateMany,
		prismaMock.preOrder.updateManyAndReturn,
		prismaMock.preOrderItem.update,
		prismaMock.preOrderItem.updateMany,
		prismaMock.$executeRaw,
	]) {
		expect(write).not.toHaveBeenCalled();
	}
}

function post(body: unknown) {
	return POST(
		new NextRequest("http://localhost/api/pre-order/bulk-action", {
			method: "POST",
			body: JSON.stringify(body),
		}),
	);
}

const approve = (preOrderIds: string[]) =>
	post({ preOrderIds, action: "APPROVE", deliveryForecast: "2999-01-01" });

function expectNothingApplied() {
	expect(statuses().filter((s) => s === "FINALIZED")).toEqual([]);
	expect(statuses().filter((s) => s === "REJECTED")).toEqual([]);
	expect(itemStatuses().filter((s) => s !== "PENDING")).toEqual([]);
	expectNoGlobalWrites();
	expect(prismaMock.notification.createMany).not.toHaveBeenCalled();
}

describe("POST /api/pre-order/bulk-action", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		deferred.length = 0;
		arrangeDb();
		vi.mocked(requireAuth).mockResolvedValue(
			fakeUser("REPRESENTATIVE", "rep-1") as never,
		);
	});

	it("200: APPROVE confirms every Pedido in ONE transaction and notifies after it", async () => {
		const res = await post({
			preOrderIds: ["a", "b", "c", "a"],
			action: "APPROVE",
			deliveryForecast: "2999-01-01",
			notes: "observação do comprador não deve ser usada",
		});

		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({
			message: "3 pedidos confirmados com sucesso",
			updatedCount: 3,
		});
		expect(statuses()).toEqual(["FINALIZED", "FINALIZED", "FINALIZED"]);
		expect(db.get("a")?.data.responseNote).toBeNull();
		expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
		expect(prismaMock.$transaction).toHaveBeenCalledWith(expect.any(Function), {
			maxWait: 5_000,
			timeout: 30_000,
		});
		expect(prismaMock.notification.createMany).toHaveBeenCalledTimes(1);
		expect(
			prismaMock.notification.createMany.mock.calls[0]?.[0]?.data,
		).toHaveLength(3);
		expect(events).toEqual(["commit", "notify"]);
		expect(itemStatuses()).toEqual(["ACCEPTED", "ACCEPTED", "ACCEPTED"]);
		expect(txMock.preOrder.updateManyAndReturn).toHaveBeenCalledTimes(1);
		expect(txMock.preOrderItem.updateMany).toHaveBeenCalledTimes(1);
		expectNoGlobalWrites();
	});

	it("REJECT uses the text as rejectionReason and never touches notes", async () => {
		const res = await post({
			preOrderIds: ["a"],
			action: "REJECT",
			notes: "Sem estoque",
		});

		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({
			message: "1 pedido recusado com sucesso",
			updatedCount: 1,
		});
		expect(db.get("a")?.data).toMatchObject({
			status: "REJECTED",
			rejectionReason: "Sem estoque",
		});
		expect(db.get("a")?.data).not.toHaveProperty("notes");
		expect(itemStatuses()).toEqual(["PENDING", "PENDING", "PENDING"]);
		expectNoGlobalWrites();
	});

	it("409: a Pedido that fails mid-batch rolls the whole batch back and is named", async () => {
		lostRace.add("b");
		const res = await approve(["a", "b", "c"]);

		expect(res.status).toBe(409);
		expectNothingApplied();
		expect(await res.json()).toEqual({
			error: "O pedido não está mais em análise",
			failedPreOrderId: "b",
		});
	});

	it("500: an unexpected failure mid-batch rolls back and leaks no detail", async () => {
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		brokenItemWrite = true;
		const res = await approve(["a", "b", "c"]);

		expect(res.status).toBe(500);
		expect(await res.json()).toEqual({ error: "Erro interno do servidor" });
		expectNothingApplied();
		log.mockRestore();
	});

	it("200: a committed batch stays 200 when notifying fails", async () => {
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		prismaMock.notification.createMany.mockRejectedValue(new Error("down"));
		const res = await approve(["a", "b"]);

		expect(res.status).toBe(200);
		expect((await res.json()).updatedCount).toBe(2);
		log.mockRestore();
	});

	it("200: the response does not wait for the e-mails", async () => {
		sendNotificationEmail.mockReturnValue(new Promise<void>(() => {}));

		const res = await approve(["a", "b"]);

		expect(res.status).toBe(200);
		expect(sendNotificationEmail).not.toHaveBeenCalled();
		expect(deferred).toHaveLength(1);
		sendNotificationEmail.mockResolvedValue(undefined);
	});

	it("200: the deferred work sends one e-mail per Pedido and swallows failures", async () => {
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		sendNotificationEmail.mockRejectedValueOnce(new Error("smtp down"));

		const res = await approve(["a", "b"]);
		expect(res.status).toBe(200);
		await expect(deferred[0]?.()).resolves.toBeUndefined();

		expect(sendNotificationEmail).toHaveBeenCalledTimes(2);
		log.mockRestore();
	});

	it("500: a deadlock that repeats after the retry names no Pedido", async () => {
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		prismaMock.$transaction.mockRejectedValue(
			new Prisma.PrismaClientKnownRequestError("deadlock", {
				code: "P2034",
				clientVersion: "7",
			}),
		);
		const res = await approve(["a", "b"]);

		expect(res.status).toBe(500);
		expect(await res.json()).toEqual({ error: "Erro interno do servidor" });
		expect(prismaMock.$transaction).toHaveBeenCalledTimes(2);
		expectNothingApplied();
		log.mockRestore();
	});

	it("409: a Pedido no longer ACTIVE is named and nothing is applied", async () => {
		seed("b", { status: "CANCELLED" });
		const res = await approve(["a", "b", "c"]);

		expect(res.status).toBe(409);
		expect((await res.json()).failedPreOrderId).toBe("b");
		expectNothingApplied();
	});

	it("403: a Pedido of another agency of the same supplier fails the whole batch", async () => {
		seed("b", { representativeId: "rep-2" });
		const res = await approve(["a", "b", "c"]);

		expect(res.status).toBe(403);
		expect(await res.json()).toEqual({
			error: "Acesso negado",
			failedPreOrderId: "b",
		});
		expectNothingApplied();
	});

	it("403: an unknown id fails the whole batch", async () => {
		const res = await approve(["a", "zz"]);

		expect(res.status).toBe(403);
		expect((await res.json()).failedPreOrderId).toBe("zz");
		expectNothingApplied();
	});

	it("403: wrong area, no Pedido named", async () => {
		vi.mocked(requireAuth).mockRejectedValue(
			new AuthError("Acesso negado", 403),
		);
		const res = await approve(["a"]);

		expect(res.status).toBe(403);
		expect(await res.json()).toEqual({ error: "Acesso negado" });
		expectNothingApplied();
	});

	it.each([
		[
			"APPROVE without delivery forecast",
			{ preOrderIds: ["a"], action: "APPROVE" },
		],
		["REJECT without reason", { preOrderIds: ["a"], action: "REJECT" }],
		[
			"more than 100 ids",
			{
				preOrderIds: Array.from({ length: 101 }, (_, i) => `po-${i}`),
				action: "REJECT",
				notes: "x",
			},
		],
		[
			"REJECT notes above 1000 chars",
			{ preOrderIds: ["a"], action: "REJECT", notes: "x".repeat(1001) },
		],
	])("400: %s", async (_name, body) => {
		const res = await post(body);

		expect(res.status).toBe(400);
		expect(prismaMock.preOrder.findMany).not.toHaveBeenCalled();
		expect(prismaMock.$transaction).not.toHaveBeenCalled();
	});
});
