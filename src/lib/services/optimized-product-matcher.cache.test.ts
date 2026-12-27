import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prismaMock, resetPrismaMock } from "@/test/prisma-mock";

vi.mock("@/lib/db", () => ({ prisma: prismaMock }));

const { OptimizedProductMatcher } = await import("./optimized-product-matcher");

// biome-ignore lint/complexity/useLiteralKeys: o método é privado; o acesso por colchete o alcança sem `any` (com ponto o tsc recusa: TS2341)
const getClientUpload = OptimizedProductMatcher["getClientUploadOptimized"];

const upload = { id: "up-1", companyId: "buyer-a", products: [] };

describe("OptimizedProductMatcher upload cache", () => {
	beforeEach(() => {
		resetPrismaMock();
		OptimizedProductMatcher.invalidateCache("all");
	});

	it("does not serve buyer A's cached upload to buyer B (negative case)", async () => {
		prismaMock.uploadHistory.findFirst.mockResolvedValueOnce(upload as never);
		await getClientUpload("up-1", "buyer-a");

		prismaMock.uploadHistory.findFirst.mockResolvedValueOnce(null);
		await expect(getClientUpload("up-1", "buyer-b")).rejects.toMatchObject({
			statusCode: 404,
		});
		expect(prismaMock.uploadHistory.findFirst).toHaveBeenCalledTimes(2);
		expect(prismaMock.uploadHistory.findFirst).toHaveBeenLastCalledWith(
			expect.objectContaining({
				where: expect.objectContaining({ companyId: "buyer-b" }),
			}),
		);
	});

	it("upload ausente ou com importação não concluída: a mensagem fala da lista", async () => {
		// A consulta só aceita status COMPLETED: uma lista FAILED volta nula.
		prismaMock.uploadHistory.findFirst.mockResolvedValueOnce(null);

		const error = await getClientUpload("up-failed", "buyer-a").catch(
			(caught: unknown) => caught,
		);

		expect(error).toMatchObject({
			statusCode: 404,
			message: "Lista não encontrada ou com importação não concluída",
		});
		expect(prismaMock.uploadHistory.findFirst).toHaveBeenCalledWith(
			expect.objectContaining({
				where: expect.objectContaining({
					id: "up-failed",
					status: "COMPLETED",
				}),
			}),
		);
	});

	it("still serves the owner from cache", async () => {
		prismaMock.uploadHistory.findFirst.mockResolvedValueOnce(upload as never);
		await getClientUpload("up-1", "buyer-a");
		const again = await getClientUpload("up-1", "buyer-a");
		expect(again).toBe(upload);
		expect(prismaMock.uploadHistory.findFirst).toHaveBeenCalledTimes(1);
	});
});

describe("OptimizedProductMatcher comparison cache", () => {
	beforeEach(() => {
		resetPrismaMock();
		OptimizedProductMatcher.invalidateCache("all");
	});

	it("does not serve buyer A's cached comparison to buyer B", async () => {
		prismaMock.comparison.findFirst.mockResolvedValueOnce({
			id: "cmp-1",
		} as never);
		await OptimizedProductMatcher.getComparison("cmp-1", "buyer-a");

		prismaMock.comparison.findFirst.mockResolvedValueOnce(null);
		await expect(
			OptimizedProductMatcher.getComparison("cmp-1", "buyer-b"),
		).rejects.toMatchObject({ statusCode: 404 });
		expect(prismaMock.comparison.findFirst).toHaveBeenCalledTimes(2);
	});

	it("invalidateComparison drops every buyer's entry of that comparison only", async () => {
		prismaMock.comparison.findFirst.mockResolvedValue({ id: "x" } as never);
		const read = async () => {
			await OptimizedProductMatcher.getComparison("cmp-1", "buyer-a");
			await OptimizedProductMatcher.getComparison("cmp-1", "buyer-b");
			await OptimizedProductMatcher.getComparison("cmp-2", "buyer-a");
		};
		await read();
		await read();
		expect(prismaMock.comparison.findFirst).toHaveBeenCalledTimes(3);

		OptimizedProductMatcher.invalidateComparison("cmp-1");
		await read();

		expect(prismaMock.comparison.findFirst).toHaveBeenCalledTimes(5);
	});

	describe("controle de compradores em cache", () => {
		// biome-ignore lint/complexity/useLiteralKeys: campo privado, como acima
		const tracked = OptimizedProductMatcher["cachedBuyers"];

		beforeEach(() => {
			vi.useFakeTimers();
			tracked.clear();
		});
		afterEach(() => {
			vi.useRealTimers();
		});

		it("encolhe quando as entradas expiram", async () => {
			prismaMock.comparison.findFirst.mockResolvedValue({ id: "x" } as never);
			for (let i = 0; i < 5; i++) {
				await OptimizedProductMatcher.getComparison(`cmp-${i}`, "buyer-a");
			}
			expect(tracked.size).toBe(5);

			vi.advanceTimersByTime(16 * 60 * 1000);
			await OptimizedProductMatcher.getComparison("cmp-new", "buyer-a");

			expect(tracked.size).toBe(1);
		});

		it("não esquece um comprador cuja leitura ainda está em andamento", async () => {
			let finish: (value: unknown) => void = () => {};
			prismaMock.comparison.findFirst.mockReturnValueOnce(
				new Promise((resolve) => {
					finish = resolve;
				}) as never,
			);
			prismaMock.comparison.findFirst.mockResolvedValue({ id: "x" } as never);
			const slow = OptimizedProductMatcher.getComparison("cmp-1", "buyer-a");
			await OptimizedProductMatcher.getComparison("cmp-2", "buyer-b");
			finish({ id: "cmp-1" });
			await slow;

			OptimizedProductMatcher.invalidateComparison("cmp-1");
			await OptimizedProductMatcher.getComparison("cmp-1", "buyer-a");

			expect(prismaMock.comparison.findFirst).toHaveBeenCalledTimes(3);
		});
	});
});
