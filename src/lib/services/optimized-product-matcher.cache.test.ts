import { beforeEach, describe, expect, it, vi } from "vitest";
import { prismaMock, resetPrismaMock } from "@/test/prisma-mock";

vi.mock("@/lib/db", () => ({ prisma: prismaMock }));

const { OptimizedProductMatcher } = await import("./optimized-product-matcher");

const upload = { id: "up-1", companyId: "buyer-a", products: [] };

describe("OptimizedProductMatcher upload cache", () => {
	beforeEach(() => {
		resetPrismaMock();
		OptimizedProductMatcher.invalidateCache("all");
	});

	it("does not serve buyer A's cached upload to buyer B (negative case)", async () => {
		prismaMock.uploadHistory.findFirst.mockResolvedValueOnce(upload as never);
		await OptimizedProductMatcher["getClientUploadOptimized"](
			"up-1",
			"buyer-a",
		);

		prismaMock.uploadHistory.findFirst.mockResolvedValueOnce(null);
		await expect(
			OptimizedProductMatcher["getClientUploadOptimized"]("up-1", "buyer-b"),
		).rejects.toMatchObject({ statusCode: 404 });
		expect(prismaMock.uploadHistory.findFirst).toHaveBeenCalledTimes(2);
		expect(prismaMock.uploadHistory.findFirst).toHaveBeenLastCalledWith(
			expect.objectContaining({
				where: expect.objectContaining({ companyId: "buyer-b" }),
			}),
		);
	});

	it("still serves the owner from cache", async () => {
		prismaMock.uploadHistory.findFirst.mockResolvedValueOnce(upload as never);
		await OptimizedProductMatcher["getClientUploadOptimized"](
			"up-1",
			"buyer-a",
		);
		const again = await OptimizedProductMatcher["getClientUploadOptimized"](
			"up-1",
			"buyer-a",
		);
		expect(again).toBe(upload);
		expect(prismaMock.uploadHistory.findFirst).toHaveBeenCalledTimes(1);
	});
});
