/** @vitest-environment jsdom */

import { waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@/test/react";

vi.mock("next/navigation", () => ({
	useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));
vi.mock("@/components/shared/import-activity", () => ({
	ImportActivity: () => null,
	useLiveUpload: () => ({ tracked: null, elapsedSec: 0 }),
}));

import { CatalogLinkImport } from "./catalog-link-import";
import SupplierUploadClient from "./supplier-upload-client";

const user = {
	id: "u1",
	name: "Representante",
	email: "rep@test.local",
	area: "REPRESENTATIVE",
	company: { id: "agency-1", name: "Agência", type: "REPRESENTATIVE" },
};
const suppliers = [{ id: "sup-1", name: "Fornecedor Um" }];
const LINK = "https://blobs.isthmus.api.br/d-mix/catalogo.html";

const previewData = {
	title: "Catálogo D-Mix",
	validFrom: "2026-11-01T00:00:00.000Z",
	validTo: "2026-11-30T00:00:00.000Z",
	expired: true,
	totalProducts: 2300,
	categories: 18,
	brands: 140,
	withImage: 2100,
	withPromo: 35,
	skipped: 0,
	sample: [
		{
			code: "007890",
			name: "Café 500g",
			brand: "Marca X",
			category: "Mercearia",
			packaging: "24X500G",
			packQuantity: 24,
			price: 10.5,
			promoMinQuantity: 7,
			promoLabel: "4,17% Off",
			sourceUrl: null,
			imageUrl: "https://blobs.isthmus.api.br/cafe.png",
		},
	],
	warnings: ["A validade destes preços terminou em 30/11/2026."],
};

const previewOk = () =>
	Response.json({ success: true, data: previewData }, { status: 200 });

function stubFetch(...responses: Array<() => Response | Promise<Response>>) {
	const mock = vi.fn(async (_url: string, _init?: RequestInit) => {
		const next = responses.shift();
		if (!next) throw new Error("fetch inesperado");
		return next();
	});
	vi.stubGlobal("fetch", mock);
	return mock;
}

function openLinkTab() {
	fireEvent.mouseDown(screen.getByRole("tab", { name: "Importar por link" }), {
		button: 0,
	});
}

function typeLink(value = LINK) {
	fireEvent.change(screen.getByLabelText("Link do catálogo"), {
		target: { value },
	});
}

const previewButton = () =>
	screen.getByRole("button", { name: "Pré-visualizar" });
const importButton = () =>
	screen.queryByRole("button", { name: /^Importar \S+ produtos?$/ });

async function preview() {
	openLinkTab();
	typeLink();
	fireEvent.click(previewButton());
	await screen.findByText("Catálogo D-Mix");
}

describe("importar lista por link", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("oferece arquivo e link; arquivo continua sendo o padrão", () => {
		render(<SupplierUploadClient user={user} suppliers={suppliers} />);
		expect(screen.getByRole("tab", { name: "Enviar arquivo" })).toHaveAttribute(
			"aria-selected",
			"true",
		);
		expect(
			screen.getByRole("button", { name: "Baixar modelo" }),
		).toBeInTheDocument();
		openLinkTab();
		expect(screen.getByText(/blobs\.isthmus\.api\.br/)).toBeInTheDocument();
		expect(previewButton()).toBeDisabled();
		expect(importButton()).not.toBeInTheDocument();
	});

	it("mostra a prévia, o aviso de validade vencida e libera a importação", async () => {
		const fetchMock = stubFetch(previewOk);
		render(<SupplierUploadClient user={user} suppliers={suppliers} />);
		await preview();

		expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/upload/link/preview");
		expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
			url: LINK,
			supplierCompanyId: "sup-1",
		});
		expect(
			screen.getByText("Preços válidos de 01/11/2026 até 30/11/2026"),
		).toBeInTheDocument();
		expect(screen.getByText("Validade expirada")).toBeInTheDocument();
		expect(
			screen.getByText("A validade destes preços terminou em 30/11/2026."),
		).toBeInTheDocument();
		for (const label of [
			"Produtos",
			"Categorias",
			"Marcas",
			"Com imagem",
			"Com promoção por quantidade",
		]) {
			expect(screen.getByText(label)).toBeInTheDocument();
		}
		expect(screen.getByRole("img", { name: "Café 500g" })).toBeInTheDocument();
		expect(screen.getByText("Marca X · 24X500G")).toBeInTheDocument();
		expect(
			screen.getByText("A partir de 7 itens · 4,17% Off"),
		).toBeInTheDocument();
		expect(importButton()).toBeEnabled();
		expect(importButton()).toHaveTextContent("Importar 2.300 produtos");
	});

	it.each([
		[400, "Link não suportado."],
		[502, "Não foi possível baixar o catálogo agora. Tente novamente."],
	])("mostra a mensagem do servidor no erro %s", async (status, error) => {
		stubFetch(() => Response.json({ error }, { status }));
		render(<SupplierUploadClient user={user} suppliers={suppliers} />);
		openLinkTab();
		typeLink();
		fireEvent.click(previewButton());

		expect(await screen.findByText(error)).toBeInTheDocument();
		expect(previewButton()).toBeEnabled();
		expect(importButton()).not.toBeInTheDocument();
	});

	it("não fica preso quando a rede falha", async () => {
		stubFetch(() => Promise.reject(new Error("offline")));
		render(<SupplierUploadClient user={user} suppliers={suppliers} />);
		openLinkTab();
		typeLink();
		fireEvent.click(previewButton());

		expect(
			await screen.findByText("Não foi possível ler o link. Tente novamente."),
		).toBeInTheDocument();
		expect(previewButton()).toBeEnabled();
	});

	it("invalida a prévia quando o link muda", async () => {
		stubFetch(previewOk);
		render(<SupplierUploadClient user={user} suppliers={suppliers} />);
		await preview();
		typeLink(`${LINK}?v=2`);
		expect(screen.queryByText("Catálogo D-Mix")).not.toBeInTheDocument();
		expect(importButton()).not.toBeInTheDocument();
	});

	it("invalida a prévia quando o fornecedor muda", async () => {
		stubFetch(previewOk);
		const props = {
			onImported: vi.fn(),
			onBusyChange: vi.fn(),
			onPreviewChange: vi.fn(),
		};
		const { rerender } = render(
			<CatalogLinkImport supplierCompanyId="sup-1" {...props} />,
		);
		typeLink();
		fireEvent.click(previewButton());
		await screen.findByText("Catálogo D-Mix");

		rerender(<CatalogLinkImport supplierCompanyId="sup-2" {...props} />);
		expect(screen.queryByText("Catálogo D-Mix")).not.toBeInTheDocument();
		rerender(<CatalogLinkImport supplierCompanyId="sup-1" {...props} />);
		expect(screen.queryByText("Catálogo D-Mix")).not.toBeInTheDocument();
	});

	it("importa uma vez só, avisa que demora e mostra o resumo", async () => {
		let finish: (response: Response) => void = () => {};
		const fetchMock = stubFetch(
			previewOk,
			() =>
				new Promise<Response>((resolve) => {
					finish = resolve;
				}),
		);
		render(<SupplierUploadClient user={user} suppliers={suppliers} />);
		await preview();

		const button = importButton();
		if (!button) throw new Error("sem botão");
		fireEvent.click(button);
		fireEvent.click(button);

		expect(
			screen.getByRole("button", { name: "Importando..." }),
		).toBeDisabled();
		expect(screen.getByText(/pode levar alguns segundos/)).toBeInTheDocument();
		expect(screen.getByLabelText("Link do catálogo")).toBeDisabled();
		expect(screen.getByRole("tab", { name: "Enviar arquivo" })).toBeDisabled();
		expect(fetchMock).toHaveBeenCalledTimes(2);
		// A importação leva o total visto na prévia: o servidor recusa se o
		// catálogo tiver mudado entre uma chamada e outra.
		expect(fetchMock.mock.calls[1]?.[0]).toBe("/api/upload/link");
		expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toEqual({
			url: LINK,
			supplierCompanyId: "sup-1",
			expectedProducts: 2300,
		});

		finish(
			Response.json({
				success: true,
				data: { uploadId: "up9", processedRows: 2299, errorRows: 1 },
			}),
		);

		expect(await screen.findByText("Upload Concluído")).toBeInTheDocument();
		expect(
			screen.getByText(
				"Upload realizado com sucesso! 2299 produtos processados. 1 linha com erro.",
			),
		).toBeInTheDocument();
		expect(
			screen.getByRole("link", { name: "Ver itens importados" }),
		).toHaveAttribute("href", "/supplier/history/up9");
		expect(importButton()).not.toBeInTheDocument();
	});

	it("mostra o erro da importação e permite tentar de novo", async () => {
		stubFetch(previewOk, () =>
			Response.json(
				{ error: "Não encontramos produtos neste link." },
				{ status: 422 },
			),
		);
		render(<SupplierUploadClient user={user} suppliers={suppliers} />);
		await preview();
		const button = importButton();
		if (!button) throw new Error("sem botão");
		fireEvent.click(button);

		expect(
			await screen.findByText("Não encontramos produtos neste link."),
		).toBeInTheDocument();
		await waitFor(() => expect(importButton()).toBeEnabled());
	});

	it("resposta sem JSON na importação manda conferir o histórico", async () => {
		stubFetch(previewOk, () => new Response("<html>", { status: 504 }));
		render(<SupplierUploadClient user={user} suppliers={suppliers} />);
		await preview();
		const button = importButton();
		if (!button) throw new Error("sem botão");
		fireEvent.click(button);

		expect(
			await screen.findByText(/Confira o histórico antes de tentar de novo/),
		).toBeInTheDocument();
		expect(importButton()).toBeEnabled();
	});

	it("libera o diálogo depois que a importação termina", async () => {
		stubFetch(previewOk, () =>
			Response.json({
				success: true,
				data: { uploadId: "up9", processedRows: 3, errorRows: 0 },
			}),
		);
		const onBusyChange = vi.fn();
		render(
			<SupplierUploadClient
				user={user}
				suppliers={suppliers}
				onBusyChange={onBusyChange}
			/>,
		);
		await preview();
		const button = importButton();
		if (!button) throw new Error("sem botão");
		fireEvent.click(button);
		await screen.findByText("Upload Concluído");

		await waitFor(() => expect(onBusyChange).toHaveBeenLastCalledWith(false));
	});
});
