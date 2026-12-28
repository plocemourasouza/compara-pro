/** Buyers never receive the supplier's product page link (`sourceUrl`). */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@/generated/prisma";
import { fakeUser } from "@/test/auth-mock";
import { prismaMock, resetPrismaMock } from "@/test/prisma-mock";

vi.mock("@/lib/db", () => ({ prisma: prismaMock }));
vi.mock("@/lib/auth-server", () => ({ getCurrentUser: vi.fn() }));

const { getCurrentUser } = await import("@/lib/auth-server");
const { GET } = await import("./route");

const columns = Object.values(Prisma.ProductScalarFieldEnum);
const row = {
	...Object.fromEntries(columns.map((column) => [column, column])),
	company: { id: "s1", name: "Fornecedor", type: "SUPPLIER" },
};

async function listAs(area: "CLIENT" | "REPRESENTATIVE" | "ADMIN") {
	vi.mocked(getCurrentUser).mockResolvedValue(fakeUser(area, "c1") as never);
	const res = await GET(new NextRequest("http://localhost/api/products"));
	const { products } = await res.json();
	return Object.keys(products[0]);
}

describe("GET /api/products — shape per area", () => {
	beforeEach(() => {
		resetPrismaMock();
		prismaMock.supplierClient.findMany.mockResolvedValue([]);
		prismaMock.representativeSupplier.findMany.mockResolvedValue([]);
		prismaMock.uploadHistory.findMany.mockResolvedValue([]);
		prismaMock.product.findMany.mockImplementation((async (args: {
			select?: object;
		}) => [
			args.select
				? Object.fromEntries(
						Object.entries(row).filter(
							([key]) => args.select && key in args.select,
						),
					)
				: row,
		]) as never);
	});

	it("buyer: every column except sourceUrl, plus the company", async () => {
		const expected = [...columns.filter((c) => c !== "sourceUrl"), "company"];
		expect((await listAs("CLIENT")).sort()).toEqual(expected.sort());
	});

	it.each(["REPRESENTATIVE", "ADMIN"] as const)("%s keeps it", async (area) => {
		expect(await listAs(area)).toContain("sourceUrl");
	});
});
