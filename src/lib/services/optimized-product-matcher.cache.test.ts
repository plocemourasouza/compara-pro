import { beforeEach, describe, expect, it, vi } from "vitest";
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
