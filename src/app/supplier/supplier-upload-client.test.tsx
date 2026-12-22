/** @vitest-environment jsdom */

import { waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { templateCsv } from "@/app/client/upload/template-csv";
import { fireEvent, render, screen } from "@/test/react";

vi.mock("next/navigation", () => ({
	useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));
vi.mock("@/components/shared/import-activity", () => ({
	ImportActivity: () => null,
	useLiveUpload: () => ({ tracked: null, elapsedSec: 0 }),
}));

import SupplierUploadClient from "./supplier-upload-client";

const user = {
	id: "u1",
	name: "Representante",
	email: "rep@test.local",
	area: "REPRESENTATIVE",
	company: { id: "agency-1", name: "Agência", type: "REPRESENTATIVE" },
};
const suppliers = [{ id: "sup-1", name: "Fornecedor Um" }];

/** CSV pt-BR salvo em UTF-8 sem marca de ordem de bytes. */
const CSV = "SKU;Código;Nome;Preço\r\nP1;007890;Café 500g;10,50\r\n";

function dropCsv(type: string) {
	const input = document.querySelector('input[type="file"]');
	if (!(input instanceof HTMLInputElement)) throw new Error("sem input");
	const file = new File([new TextEncoder().encode(CSV)], "lista.csv", { type });
	fireEvent.change(input, { target: { files: [file] } });
}

describe("lista do representante: prévia lê o arquivo como o importador", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it.each([["text/csv"], ["application/vnd.ms-excel"]])(
		"CSV UTF-8 sem BOM enviado como %s: acentos, zeros à esquerda e vírgula decimal",
		async (type) => {
			render(<SupplierUploadClient user={user} suppliers={suppliers} />);
			dropCsv(type);

			expect(await screen.findByText("Café 500g")).toBeInTheDocument();
			expect(screen.getByText("007890")).toBeInTheDocument();
			// A Testing Library troca o espaço inseparável da moeda por um espaço comum.
			expect(screen.getByText("R$ 10,50")).toBeInTheDocument();
		},
	);

	it("envia o mapeamento com os cabeçalhos que o servidor também lê", async () => {
		const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
			Response.json({ data: { uploadId: "up1", processedRows: 1 } }),
		);
		vi.stubGlobal("fetch", fetchMock);
		render(<SupplierUploadClient user={user} suppliers={suppliers} />);
		dropCsv("text/csv");
		await screen.findByText("Café 500g");

		fireEvent.click(screen.getByRole("button", { name: "Confirmar" }));

		await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
		const body = fetchMock.mock.calls[0]?.[1]?.body;
		if (!(body instanceof FormData)) throw new Error("sem FormData");
		expect(JSON.parse(String(body.get("columnMapping")))).toEqual({
			sku: "SKU",
			code: "Código",
			name: "Nome",
			price: "Preço",
		});
	});
});

describe("lista do representante: modelo para download", () => {
	it("baixa o mesmo modelo pt-BR da tela do comprador", async () => {
		const blobs: Blob[] = [];
		// O jsdom não implementa as URLs de objeto.
		Object.defineProperty(URL, "createObjectURL", {
			configurable: true,
			value: (blob: Blob) => {
				blobs.push(blob);
				return "blob:modelo";
			},
		});
		Object.defineProperty(URL, "revokeObjectURL", {
			configurable: true,
			value: () => {},
		});
		const click = vi
			.spyOn(HTMLAnchorElement.prototype, "click")
			.mockImplementation(() => {});

		render(<SupplierUploadClient user={user} suppliers={suppliers} />);
		fireEvent.click(screen.getByRole("button", { name: "Baixar modelo" }));

		expect(click).toHaveBeenCalledTimes(1);
		const content = await new Promise<string>((resolve, reject) => {
			const reader = new FileReader();
			reader.onload = () => resolve(String(reader.result));
			reader.onerror = () => reject(reader.error);
			reader.readAsText(blobs[0] ?? new Blob());
		});
		// O leitor de texto descarta a marca de ordem de bytes do início.
		expect(content).toBe(
			templateCsv("SUPPLIER_PRODUCTS").replace(/^\uFEFF/, ""),
		);

		click.mockRestore();
	});
});
