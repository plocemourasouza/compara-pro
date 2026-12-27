import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cache } from "@/lib/cache";
import { prismaMock, resetPrismaMock } from "@/test/prisma-mock";

vi.mock("@/lib/db", () => ({ prisma: prismaMock }));
vi.mock("@/lib/auth", () => ({ verifyToken: () => ({ userId: "user-1" }) }));
const getCarteiraSupplierIds = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth-scope", () => ({ getCarteiraSupplierIds }));

const { GET } = await import("./route");

const offer = (companyId: string) => ({
	id: `p-${companyId}`,
	sku: "SKU-1",
	code: null,
	name: "Arroz",
	price: 10,
	category: null,
	unit: null,
	companyId,
	company: { id: companyId, name: companyId, type: "SUPPLIER" },
});

async function compare() {
	const res = await GET(
		new NextRequest("http://localhost/api/compare", {
			headers: { authorization: "Bearer t" },
		}),
	);
	return (await res.json()) as {
		data: { comparison: { suppliers: { supplier: { id: string } }[] }[] };
		meta: { cached: boolean };
	};
}

const offeredBy = (body: Awaited<ReturnType<typeof compare>>) =>
	body.data.comparison[0]?.suppliers.map((s) => s.supplier.id);

describe("GET /api/compare — caches follow the buyer's supplier scope", () => {
	beforeEach(() => {
		resetPrismaMock();
		cache.invalidatePattern("*");
		prismaMock.user.findUnique.mockResolvedValue({
			id: "user-1",
			companyId: "buyer-1",
			company: { type: "CLIENT" },
		} as never);
		prismaMock.product.findMany.mockImplementation(((args: {
			where: { companyId: string | { in: string[] } };
		}) => {
			const { companyId } = args.where;
			return Promise.resolve(
				typeof companyId === "string"
					? [offer(companyId)]
					: companyId.in.map(offer),
			);
		}) as never);
	});

	it("drops a supplier that left the scope instead of serving the cache", async () => {
		getCarteiraSupplierIds.mockResolvedValue(["s1", "s2"]);
		expect(offeredBy(await compare())).toEqual(["s1", "s2"]);

		getCarteiraSupplierIds.mockResolvedValue(["s1"]);
		const body = await compare();

		expect(body.meta.cached).toBe(false);
		expect(offeredBy(body)).toEqual(["s1"]);
	});

	it("same scope in another order is a cache hit", async () => {
		getCarteiraSupplierIds.mockResolvedValue(["s1", "s2"]);
		await compare();
		getCarteiraSupplierIds.mockResolvedValue(["s2", "s1"]);

		expect((await compare()).meta.cached).toBe(true);
		expect(prismaMock.product.findMany).toHaveBeenCalledTimes(2);
	});
});
