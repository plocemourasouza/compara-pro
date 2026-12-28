/**
 * The catalog fields (photo, brand, pack, promotion) must reach every payload
 * that already returned the product. Each case answers the query with only what
 * its `select` asked for, so a field missing from the select fails here.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cache } from "@/lib/cache";
import { fakeUser } from "@/test/auth-mock";
import { prismaMock, resetPrismaMock } from "@/test/prisma-mock";

vi.mock("@/lib/db", () => ({ prisma: prismaMock }));
vi.mock("@/lib/auth", () => ({ verifyToken: () => ({ userId: "user-1" }) }));
vi.mock("@/lib/auth-server", () => ({
	AuthError: class AuthError extends Error {},
	getCurrentUser: vi.fn(),
	requireAuth: vi.fn(),
}));
vi.mock("@/lib/auth-scope", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/lib/auth-scope")>()),
	getCarteiraSupplierIds: vi.fn(async () => ["s1"]),
	getRepresentedSupplierIds: vi.fn(async () => ["s1"]),
}));

const { getCurrentUser, requireAuth } = await import("@/lib/auth-server");
const { OptimizedProductMatcher } = await import(
	"@/lib/services/optimized-product-matcher"
);

const offerFields = {
	brand: "DREHER",
	imageUrl: "https://blobs.isthmus.api.br/i.png",
	packaging: "12X900ML",
	packQuantity: 12,
	promoMinQuantity: 2,
	promoLabel: "4,17% Off",
};
const productFields = { ...offerFields, sourceUrl: "https://loja.example/p" };
const uploadFields = {
	sourceUrl: "https://blobs.isthmus.api.br/marketingcatalogo/a.html",
	validFrom: new Date("2026-12-21T12:00:00Z"),
	validTo: new Date("2026-12-24T12:00:00Z"),
};
const uploadJson = JSON.parse(JSON.stringify(uploadFields));

const productRow = {
	id: "p1",
	sku: "SKU-1",
	code: "43579",
	name: "CONHAQUE DREHER",
	price: 24.48,
	description: null,
	category: "CONHAQUE",
	unit: null,
	quantity: null,
	companyId: "s1",
	lastUploadId: "up-1",
	company: { id: "s1", name: "Fornecedor", type: "SUPPLIER" },
	...productFields,
};
const uploadRow = {
	id: "up-1",
	companyId: "s1",
	fileName: "Geral D-Mix",
	uploadType: "SUPPLIER_PRODUCTS",
	errorDetails: null,
	products: [],
	...uploadFields,
};

/** A row as Prisma returns it: all of it, or only the selected columns. */
function selected(row: object, args?: { select?: object | null }) {
	const select = args?.select;
	return select
		? Object.fromEntries(Object.entries(row).filter(([key]) => key in select))
		: row;
}

const params = (id: string) => ({ params: Promise.resolve({ id }) });
const get = (path: string) =>
	new NextRequest(`http://localhost${path}`, {
		headers: { authorization: "Bearer t" },
	});

beforeEach(() => {
	resetPrismaMock();
	cache.invalidatePattern("*");
	const agency = fakeUser("REPRESENTATIVE", "agency-1");
	vi.mocked(getCurrentUser).mockResolvedValue(agency as never);
	vi.mocked(requireAuth).mockResolvedValue(agency as never);
	prismaMock.product.findMany.mockImplementation((async (args: never) => [
		selected(productRow, args),
	]) as never);
	prismaMock.product.findFirst.mockImplementation((async (args: never) =>
		selected(productRow, args)) as never);
	prismaMock.uploadHistory.findMany.mockImplementation((async (args: never) => [
		selected(uploadRow, args),
	]) as never);
	prismaMock.uploadHistory.findFirst.mockResolvedValue(uploadRow as never);
	prismaMock.uploadHistory.findUnique.mockImplementation((async (args: never) =>
		selected(uploadRow, args)) as never);
});

describe("catalog fields in the read endpoints", () => {
	it("GET /api/products → products[]", async () => {
		const { GET } = await import("./products/route");
		const json = await (await GET(get("/api/products"))).json();
		expect(json.products[0]).toMatchObject(productFields);
	});

	it("GET /api/products/[id] → product", async () => {
		const { GET } = await import("./products/[id]/route");
		const json = await (
			await GET(get("/api/products/p1"), params("p1"))
		).json();
		expect(json.product).toMatchObject(productFields);
	});

	it("product search → products[]", async () => {
		const [found] = await OptimizedProductMatcher.searchProducts("conhaque");
		expect(found).toMatchObject(offerFields);
	});

	it("GET /api/upload → the upload", async () => {
		const { GET } = await import("./upload/route");
		const json = await (await GET(get("/api/upload?uploadId=up-1"))).json();
		expect(json).toMatchObject(uploadJson);
	});

	it("GET /api/upload/history → uploads[]", async () => {
		const { GET } = await import("./upload/history/route");
		const json = await (await GET(get("/api/upload/history"))).json();
		expect(json.uploads[0]).toMatchObject(uploadJson);
	});

	it("GET /api/upload/[id]/detail → upload and upload.products[]", async () => {
		const { GET } = await import("./upload/[id]/detail/route");
		const json = await (await GET(get("/"), params("up-1"))).json();
		expect(json.upload).toMatchObject(uploadJson);
		expect(json.upload.products[0]).toMatchObject(productFields);
	});

	it("GET /api/upload/[id]/items → upload and items[]", async () => {
		const { GET } = await import("./upload/[id]/items/route");
		const json = await (await GET(get("/"), params("up-1"))).json();
		expect(json.upload).toMatchObject(uploadJson);
		expect(json.items[0]).toMatchObject(productFields);
	});

	it("GET /api/comparison/[id] → matches[].supplierMatches[].product", async () => {
		vi.mocked(requireAuth).mockResolvedValue(fakeUser("CLIENT", "c1") as never);
		prismaMock.uploadedProduct.findMany.mockResolvedValue([]);
		prismaMock.comparison.findFirst.mockResolvedValue({
			id: "cmp-1",
			matches: [
				{
					clientProduct: { id: "cp1" },
					supplierMatches: [
						{
							supplierProduct: productRow,
							supplierCompany: productRow.company,
						},
					],
				},
			],
		} as never);
		const { GET } = await import("./comparison/[id]/route");
		const json = await (await GET(get("/"), params("cmp-1"))).json();
		expect(json.matches[0].supplierMatches[0].product).toMatchObject(
			offerFields,
		);
	});

	it("GET /api/pre-order/[id] → preOrder.items[], without the current promotion", async () => {
		vi.mocked(requireAuth).mockResolvedValue(fakeUser("ADMIN") as never);
		prismaMock.preOrder.findUnique.mockImplementation((async (args: {
			include: { items: { include: { product: object } } };
		}) => ({
			id: "po-1",
			items: [
				{
					quantity: 1,
					product: selected(productRow, args.include.items.include.product),
				},
			],
		})) as never);
		const { GET } = await import("./pre-order/[id]/route");
		const json = await (await GET(get("/"), params("po-1"))).json();
		const { promoLabel, promoMinQuantity: _min, ...pack } = offerFields;
		expect(json.preOrder.items[0]).toMatchObject(pack);
		expect(JSON.stringify(json)).not.toContain(promoLabel);
	});

	it("GET /api/compare → comparison[].suppliers[].products[]", async () => {
		prismaMock.user.findUnique.mockResolvedValue({
			id: "user-1",
			companyId: "c1",
			company: { type: "CLIENT" },
		} as never);
		const { GET } = await import("./compare/route");
		const json = await (await GET(get("/api/compare"))).json();
		expect(json.data.comparison[0].suppliers[0].products[0]).toMatchObject(
			offerFields,
		);
	});

	it("optimized comparison → product when just computed, supplierProduct when read back", async () => {
		// biome-ignore lint/complexity/useLiteralKeys: método privado; o colchete o alcança sem `any`
		const load = OptimizedProductMatcher["getCarteiraSupplierProducts"];
		prismaMock.supplierClient.findMany.mockResolvedValue([
			{ supplierCompanyId: "s1", representativeCompanyId: "agency-1" },
		] as never);
		prismaMock.representativeSupplier.findMany.mockResolvedValue([
			{
				supplierCompanyId: "s1",
				representativeCompanyId: "agency-1",
				createdAt: new Date(),
			},
		] as never);
		expect((await load("c1"))[0]).toMatchObject(offerFields);

		prismaMock.comparison.findFirst.mockResolvedValue({ id: "cmp" } as never);
		await OptimizedProductMatcher.getComparison("cmp", "c1");
		const query = JSON.stringify(prismaMock.comparison.findFirst.mock.calls);
		for (const field of Object.keys(offerFields)) {
			expect(query).toContain(`"${field}":true`);
		}
	});
});
