import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeUser } from "@/test/auth-mock";
import { prismaMock, resetPrismaMock } from "@/test/prisma-mock";

vi.mock("@/lib/db", () => ({ prisma: prismaMock }));
vi.mock("@/lib/auth-server", () => ({
	AuthError: class AuthError extends Error {},
	requireAuth: vi.fn(),
}));

const { requireAuth } = await import("@/lib/auth-server");
const { FileProcessor } = await import("@/lib/services/file-processor");
const { POST: importPOST } = await import("./route");
const { POST: previewPOST } = await import("./preview/route");

const FIXTURE = readFileSync(
	"src/lib/services/catalog-link/__fixtures__/isthmus-catalog.html",
	"utf-8",
);
const fetchMock = vi.fn<typeof fetch>();
const processCatalogLink = vi.spyOn(FileProcessor, "processCatalogLink");
const valid = {
	url: "https://blobs.isthmus.api.br/marketingcatalogo/a.html",
	supplierCompanyId: "s1",
};
const request = (body: unknown) =>
	new NextRequest("http://localhost/api/upload/link", {
		method: "POST",
		body: JSON.stringify(body),
	});
const serve = (html: string) =>
	fetchMock.mockImplementation(
		async () =>
			new Response(html, { headers: { "content-type": "text/html" } }),
	);

beforeEach(() => {
	resetPrismaMock();
	vi.spyOn(console, "error").mockImplementation(() => {});
	vi.stubGlobal("fetch", fetchMock);
	fetchMock.mockReset();
	serve(FIXTURE);
	processCatalogLink.mockReset();
	processCatalogLink.mockResolvedValue({
		uploadId: "up-1",
		totalRows: 3,
		processedRows: 3,
		errorRows: 0,
		errors: [],
	});
	vi.mocked(requireAuth).mockResolvedValue(
		fakeUser("REPRESENTATIVE", "agency-1") as never,
	);
	prismaMock.representativeSupplier.findMany.mockResolvedValue([
		{ supplierCompanyId: "s1" },
	] as never);
});
afterEach(() => vi.unstubAllGlobals());

describe.each([
	["import", importPOST],
	["preview", previewPOST],
])("%s — document limits", (_label, POST) => {
	it("502 for a document cut before </html>", async () => {
		serve(FIXTURE.slice(0, FIXTURE.lastIndexOf("</html>")));
		const res = await POST(request(valid));
		expect(res.status).toBe(502);
		expect(await res.json()).toEqual({
			error: "Não foi possível baixar o catálogo agora. Tente novamente.",
		});
		expect(processCatalogLink).not.toHaveBeenCalled();
	});

	it("422 for more than 10,000 cards", async () => {
		serve(
			`<html><section class="quebra itens ">${'<div class="card">'.repeat(10_001)}</section></html>`,
		);
		const res = await POST(request(valid));
		expect(res.status).toBe(422);
		expect(await res.json()).toEqual({
			error: "Este catálogo é grande demais para importar por link.",
		});
		expect(processCatalogLink).not.toHaveBeenCalled();
	});
});

describe("expectedProducts", () => {
	it("409 and imports nothing when the catalog changed", async () => {
		const res = await importPOST(request({ ...valid, expectedProducts: 4 }));
		expect(res.status).toBe(409);
		expect(await res.json()).toEqual({
			error:
				"O catálogo mudou desde a pré-visualização. Pré-visualize novamente antes de importar.",
		});
		expect(processCatalogLink).not.toHaveBeenCalled();
	});

	it.each([
		["matching", { expectedProducts: 3 }],
		["absent", {}],
	])("imports when %s", async (_case, extra) => {
		const res = await importPOST(request({ ...valid, ...extra }));
		expect(res.status).toBe(200);
		expect(processCatalogLink).toHaveBeenCalledTimes(1);
	});

	it.each([0, -1, 1.5, "3"])("400 for %j", async (expectedProducts) => {
		const res = await importPOST(request({ ...valid, expectedProducts }));
		expect(res.status).toBe(400);
		expect(fetchMock).not.toHaveBeenCalled();
	});
});

describe("busy supplier", () => {
	it("409 while another import of the supplier is running", async () => {
		processCatalogLink.mockRestore();
		prismaMock.uploadHistory.create.mockResolvedValue({ id: "up-1" } as never);
		prismaMock.uploadHistory.findFirst.mockResolvedValue({
			id: "other",
		} as never);

		const res = await importPOST(request(valid));

		expect(res.status).toBe(409);
		expect(await res.json()).toEqual({
			error:
				"Já existe uma importação em andamento para este fornecedor. Aguarde e tente novamente.",
		});
		expect(prismaMock.product.updateMany).not.toHaveBeenCalled();
	});
});
