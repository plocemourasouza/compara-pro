import { CatalogLinkError } from "./errors";

/** Hosts the server may download from. Adding a provider starts here. */
const PROVIDERS = [
	{ hostname: "blobs.isthmus.api.br", pathPrefix: "/marketingcatalogo/" },
] as const;

export const MAX_CATALOG_BYTES = 10 * 1024 * 1024;
const TIMEOUT_MS = 20_000;

/**
 * The link comes from the user and the request leaves from our server: only an
 * exact known host, over https and on the default port, is ever contacted.
 */
export function assertSupportedCatalogUrl(raw: string): URL {
	let url: URL;
	try {
		url = new URL(raw.trim());
	} catch (error) {
		throw new CatalogLinkError("UNSUPPORTED_LINK", error);
	}
	const supported =
		url.protocol === "https:" &&
		!url.username &&
		!url.password &&
		!url.port &&
		url.pathname.endsWith(".html") &&
		PROVIDERS.some(
			(provider) =>
				url.hostname === provider.hostname &&
				url.pathname.startsWith(provider.pathPrefix),
		);
	if (!supported) throw new CatalogLinkError("UNSUPPORTED_LINK");
	url.hash = "";
	return url;
}

async function readLimited(
	body: ReadableStream<Uint8Array>,
): Promise<{ html: string; byteLength: number }> {
	const reader = body.getReader();
	const decoder = new TextDecoder("utf-8");
	let html = "";
	let byteLength = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		byteLength += value.byteLength;
		if (byteLength > MAX_CATALOG_BYTES) {
			await reader.cancel();
			throw new CatalogLinkError("DOWNLOAD_FAILED", "catalog too large");
		}
		html += decoder.decode(value, { stream: true });
	}
	return { html: html + decoder.decode(), byteLength };
}

/**
 * A page without its closing tag is a cut download or a half-published file:
 * importing it would deactivate every product past the cut.
 */
export function assertCompleteDocument(html: string): void {
	if (!/<\/html\s*>/i.test(html)) {
		throw new CatalogLinkError("DOWNLOAD_FAILED", "document without </html>");
	}
}

export async function fetchCatalogHtml(
	link: URL,
): Promise<{ html: string; byteLength: number }> {
	const url = assertSupportedCatalogUrl(link.href);
	try {
		const response = await fetch(url, {
			headers: { accept: "text/html" },
			credentials: "omit",
			cache: "no-store",
			// A redirect could leave the allowed host.
			redirect: "error",
			signal: AbortSignal.timeout(TIMEOUT_MS),
		});
		if (!response.ok || !response.body) {
			await response.body?.cancel();
			throw new CatalogLinkError("DOWNLOAD_FAILED", `HTTP ${response.status}`);
		}
		const type = response.headers.get("content-type") ?? "";
		if (type.split(";")[0]?.trim().toLowerCase() !== "text/html") {
			await response.body.cancel();
			throw new CatalogLinkError("NOT_RECOGNIZED", `content-type ${type}`);
		}
		return await readLimited(response.body);
	} catch (error) {
		if (error instanceof CatalogLinkError) throw error;
		throw new CatalogLinkError("DOWNLOAD_FAILED", error);
	}
}
