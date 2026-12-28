import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	assertSupportedCatalogUrl,
	fetchCatalogHtml,
	MAX_CATALOG_BYTES,
} from "./fetch-catalog";

const LINK = "https://blobs.isthmus.api.br/marketingcatalogo/catalogo-1.html";
const fetchMock = vi.fn<typeof fetch>();

function html(
	body: BodyInit | null,
	init: ResponseInit = {},
	type = "text/html",
) {
	return new Response(body, { headers: { "content-type": type }, ...init });
}

beforeEach(() => {
	fetchMock.mockReset();
	vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("assertSupportedCatalogUrl", () => {
	it("accepts a catalog link, trimming spaces and dropping the fragment", () => {
		expect(assertSupportedCatalogUrl(` ${LINK}#topo `).href).toBe(LINK);
	});

	it.each([
		"",
		"not a url",
		"http://blobs.isthmus.api.br/marketingcatalogo/a.html",
		"file:///etc/passwd",
		"https://evil.example/marketingcatalogo/a.html",
		"https://blobs.isthmus.api.br.evil.example/marketingcatalogo/a.html",
		"https://x.blobs.isthmus.api.br/marketingcatalogo/a.html",
		"https://blobs.isthmus.api.br./marketingcatalogo/a.html",
		"https://blobs.isthmus.api.br@evil.example/marketingcatalogo/a.html",
		"https://u:p@blobs.isthmus.api.br/marketingcatalogo/a.html",
		"https://blobs.isthmus.api.br:8443/marketingcatalogo/a.html",
		"https://169.254.169.254/marketingcatalogo/a.html",
		"https://blobs.isthmus.api.br/outro/a.html",
		"https://blobs.isthmus.api.br/marketingcatalogo/../segredo/a.html",
		"https://blobs.isthmus.api.br/marketingcatalogo/%2e%2e/segredo/a.html",
		"https://blobs.isthmus.api.br/marketingcatalogo/a.pdf",
		"https://blobs.isthmus.api.br/marketingcatalogo/a.pdf?x=.html",
	])("rejects %s", (raw) => {
		expect(() => assertSupportedCatalogUrl(raw)).toThrow(
			expect.objectContaining({ code: "UNSUPPORTED_LINK", status: 400 }),
		);
	});
});

describe("fetchCatalogHtml", () => {
	const url = new URL(LINK);

	it("returns the page and its size in bytes, without credentials or redirects", async () => {
		fetchMock.mockResolvedValue(
			html("<h1>Olá</h1>", {}, "text/html; charset=utf-8"),
		);

		expect(await fetchCatalogHtml(url)).toEqual({
			html: "<h1>Olá</h1>",
			byteLength: 13,
		});
		expect(fetchMock).toHaveBeenCalledTimes(1);
		const [target, init] = fetchMock.mock.calls[0] ?? [];
		expect(String(target)).toBe(LINK);
		expect(init).toMatchObject({ redirect: "error", credentials: "omit" });
		expect(init?.signal).toBeInstanceOf(AbortSignal);
		const sent = new Headers(init?.headers);
		expect(sent.has("cookie")).toBe(false);
		expect(sent.has("authorization")).toBe(false);
	});

	it("refuses an unsupported URL without fetching", async () => {
		await expect(
			fetchCatalogHtml(new URL("https://evil.example/a.html")),
		).rejects.toMatchObject({ code: "UNSUPPORTED_LINK" });
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it.each([
		["network failure", () => Promise.reject(new TypeError("ECONNREFUSED"))],
		[
			"timeout",
			() => Promise.reject(new DOMException("timed out", "TimeoutError")),
		],
		[
			"HTTP error",
			() => Promise.resolve(html("segredo interno", { status: 500 })),
		],
	])("%s → 502 with a generic message", async (_label, respond) => {
		fetchMock.mockImplementation(respond);
		await expect(fetchCatalogHtml(url)).rejects.toMatchObject({
			code: "DOWNLOAD_FAILED",
			status: 502,
			message: "Não foi possível baixar o catálogo agora. Tente novamente.",
		});
	});

	it("requires text/html", async () => {
		fetchMock.mockResolvedValue(html("{}", {}, "application/json"));
		await expect(fetchCatalogHtml(url)).rejects.toMatchObject({
			code: "NOT_RECOGNIZED",
			status: 422,
		});
	});

	it("stops reading past the size limit even without Content-Length", async () => {
		let pulled = 0;
		const cancelled = vi.fn();
		const chunk = new Uint8Array(1024 * 1024);
		fetchMock.mockResolvedValue(
			html(
				new ReadableStream<Uint8Array>({
					pull(controller) {
						pulled++;
						controller.enqueue(chunk);
					},
					cancel: cancelled,
				}),
			),
		);

		await expect(fetchCatalogHtml(url)).rejects.toMatchObject({
			code: "DOWNLOAD_FAILED",
		});
		expect(cancelled).toHaveBeenCalled();
		expect(pulled).toBeLessThan(MAX_CATALOG_BYTES / chunk.length + 5);
	});

	it("maps a failure in the middle of the body", async () => {
		fetchMock.mockResolvedValue(
			html(
				new ReadableStream<Uint8Array>({
					pull(controller) {
						controller.error(new Error("socket hang up"));
					},
				}),
			),
		);
		await expect(fetchCatalogHtml(url)).rejects.toMatchObject({
			code: "DOWNLOAD_FAILED",
		});
	});
});
