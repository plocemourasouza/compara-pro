import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeUser } from "@/test/auth-mock";
import { prismaMock, resetPrismaMock } from "@/test/prisma-mock";

vi.mock("@/lib/db", () => ({ prisma: prismaMock }));
vi.mock("@/lib/auth-server", () => {
	class AuthError extends Error {
		constructor(
			message: string,
			readonly status: number,
		) {
			super(message);
		}
	}
	const getCurrentUser = vi.fn();
	return {
		AuthError,
		getCurrentUser,
		requireAuth: async (areas: string[]) => {
			const user = await getCurrentUser();
			if (!user) throw new AuthError("Usuário não autenticado", 401);
			if (!areas.includes(user.area)) throw new AuthError("Acesso negado", 403);
			return user;
		},
	};
});

const { getCurrentUser } = await import("@/lib/auth-server");
const { FileProcessor } = await import("@/lib/services/file-processor");
const { POST: importPOST } = await import("./route");
const { POST: previewPOST } = await import("./preview/route");

const LINK = "https://blobs.isthmus.api.br/marketingcatalogo/a.html";
const FIXTURE = readFileSync(
	"src/lib/services/catalog-link/__fixtures__/isthmus-catalog.html",
	"utf-8",
);
const fetchMock = vi.fn<typeof fetch>();
const processCatalogLink = vi.spyOn(FileProcessor, "processCatalogLink");

const request = (body: unknown) =>
	new NextRequest("http://localhost/api/upload/link", {
		method: "POST",
		body: typeof body === "string" ? body : JSON.stringify(body),
	});
const valid = { url: LINK, supplierCompanyId: "s1" };
const page = (body: string, status = 200) =>
	new Response(body, { status, headers: { "content-type": "text/html" } });

beforeEach(() => {
	resetPrismaMock();
	vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-23T12:00:00Z") });
	vi.spyOn(console, "error").mockImplementation(() => {});
	vi.stubGlobal("fetch", fetchMock);
	fetchMock.mockReset();
	fetchMock.mockImplementation(async () => page(FIXTURE));
	processCatalogLink.mockReset();
	vi.mocked(getCurrentUser).mockResolvedValue(
		fakeUser("REPRESENTATIVE", "agency-1") as never,
	);
	prismaMock.representativeSupplier.findMany.mockResolvedValue([
		{ supplierCompanyId: "s1" },
	] as never);
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe.each([
	["POST /api/upload/link", importPOST],
	["POST /api/upload/link/preview", previewPOST],
])("%s — gates", (_label, POST) => {
	async function expectRefused(body: unknown, status: number, error: string) {
		const res = await POST(request(body));
		expect(res.status).toBe(status);
		expect(await res.json()).toEqual({ error });
		expect(processCatalogLink).not.toHaveBeenCalled();
	}

	it("401 without a session", async () => {
		vi.mocked(getCurrentUser).mockResolvedValue(null);
		await expectRefused(valid, 401, "Usuário não autenticado");
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("403 for a buyer", async () => {
		vi.mocked(getCurrentUser).mockResolvedValue(
			fakeUser("CLIENT", "c1") as never,
		);
		await expectRefused(valid, 403, "Acesso negado");
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("403 for an agency and a supplier it does not represent, before any download", async () => {
		await expectRefused(
			{ ...valid, supplierCompanyId: "s2" },
			403,
			"Selecione um fornecedor que você representa",
		);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("403 for an admin and an unknown supplier, before any download", async () => {
		vi.mocked(getCurrentUser).mockResolvedValue(fakeUser("ADMIN") as never);
		prismaMock.company.findFirst.mockResolvedValue(null);
		await expectRefused(valid, 403, "Fornecedor inválido");
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it.each([
		["invalid JSON", "{"],
		["no url", { supplierCompanyId: "s1" }],
		["no supplier", { url: LINK }],
		["wrong types", { url: 1, supplierCompanyId: {} }],
	])("400 for %s", async (_case, body) => {
		const res = await POST(request(body));
		expect(res.status).toBe(400);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("400 for an unsupported link, without fetching it", async () => {
		await expectRefused(
			{ ...valid, url: "https://169.254.169.254/latest/meta-data" },
			400,
			"Link não suportado. Por enquanto aceitamos catálogos Isthmus (blobs.isthmus.api.br).",
		);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("502 when the catalog cannot be downloaded, without leaking the upstream body", async () => {
		fetchMock.mockImplementation(async () => page("segredo", 500));
		await expectRefused(
			valid,
			502,
			"Não foi possível baixar o catálogo agora. Tente novamente.",
		);
	});

	it.each([
		["another page", "<html><body>oi</body></html>"],
		["only unreadable cards", FIXTURE.replaceAll("Cód.:", "Ref:")],
	])("422 for %s", async (_case, body) => {
		fetchMock.mockImplementation(async () => page(body));
		await expectRefused(valid, 422, "Não encontramos produtos neste link.");
	});
});

describe("POST /api/upload/link", () => {
	const result = {
		uploadId: "up-1",
		totalRows: 3,
		processedRows: 3,
		errorRows: 0,
		errors: [],
	};

	it("imports the parsed catalog for the authorized supplier", async () => {
		processCatalogLink.mockResolvedValue(result);
		const res = await importPOST(request(valid));

		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({
			success: true,
			message: "Catálogo importado com sucesso",
			data: result,
		});
		expect(processCatalogLink).toHaveBeenCalledWith(
			expect.objectContaining({
				title: "Geral D-Mix",
				products: expect.arrayContaining([
					expect.objectContaining({ code: "43579" }),
				]),
			}),
			{ url: LINK, byteLength: Buffer.byteLength(FIXTURE) },
			"s1",
			"user-1",
		);
	});

	it("500 with a generic message when saving fails", async () => {
		processCatalogLink.mockRejectedValue(new Error("constraint xyz"));
		const res = await importPOST(request(valid));
		expect(res.status).toBe(500);
		expect(await res.json()).toEqual({ error: "Erro interno do servidor" });
	});
});

describe("POST /api/upload/link/preview", () => {
	it("summarizes the catalog and writes nothing", async () => {
		const res = await previewPOST(request(valid));

		expect(res.status).toBe(200);
		const json = await res.json();
		expect(json.success).toBe(true);
		expect(json.data).toMatchObject({
			title: "Geral D-Mix",
			validFrom: "2026-12-21T12:00:00.000Z",
			validTo: "2026-12-24T12:00:00.000Z",
			expired: false,
			totalProducts: 3,
			categories: 2,
			brands: 3,
			withImage: 3,
			withPromo: 1,
			skipped: 0,
			warnings: [],
		});
		expect(json.data.sample).toHaveLength(3);
		expect(processCatalogLink).not.toHaveBeenCalled();
		expect(prismaMock.uploadHistory.create).not.toHaveBeenCalled();
	});

	it("warns about expired prices and skipped cards", async () => {
		vi.setSystemTime(new Date("2026-12-28T12:00:00Z"));
		fetchMock.mockImplementation(async () =>
			page(FIXTURE.replace("Cód.: 7771", "Cód.: ")),
		);
		const { data } = await (await previewPOST(request(valid))).json();

		expect(data).toMatchObject({ expired: true, totalProducts: 2, skipped: 1 });
		expect(data.warnings).toEqual([
			"A validade destes preços terminou em 24/12/2026.",
			"1 produto sem código, nome ou preço legível não será importado.",
		]);
	});

	it("samples at most 12 products", async () => {
		const card = FIXTURE.slice(
			FIXTURE.lastIndexOf('<div class="col-lg-3'),
			FIXTURE.lastIndexOf("</div></div></section>"),
		);
		fetchMock.mockImplementation(async () =>
			page(FIXTURE.replace(card, card.repeat(20))),
		);
		const { data } = await (await previewPOST(request(valid))).json();
		expect(data.totalProducts).toBe(22);
		expect(data.sample).toHaveLength(12);
	});
});
