/** @vitest-environment jsdom */

import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@/test/react";

vi.mock("next/navigation", () => ({
	useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { DataTable } from "@/components/ui/data-table";
import { CatalogInfoCard } from "./catalog-info-card";
import { ComparisonTable } from "./comparison-table";
import { PreOrderDetailView } from "./pre-order-detail-view";
import { getProductColumns, type Product } from "./product-table";
import { UploadDetailModal } from "./upload-detail-modal";
import { UploadItemsView } from "./upload-items-view";
import { getUploadColumns, type Upload } from "./upload-table";

const SOURCE = "https://blobs.isthmus.api.br/d-mix/catalogo.html";
const IMAGE = "https://blobs.isthmus.api.br/cafe.png";

const upload: Upload = {
	id: "up1",
	fileName: "Catálogo D-Mix",
	fileSize: 1024,
	uploadType: "SUPPLIER_PRODUCTS",
	status: "FAILED",
	isActive: true,
	totalRows: 2,
	processedRows: 2,
	errorRows: 0,
	uploadedAt: "2026-12-01T12:00:00.000Z",
	sourceUrl: SOURCE,
	validFrom: "2026-12-01T00:00:00.000Z",
	validTo: "2026-12-31T00:00:00.000Z",
};

const catalogFields = {
	brand: "Marca X",
	imageUrl: IMAGE,
	packaging: "24X500G",
	packQuantity: 24,
	promoMinQuantity: 7,
	promoLabel: null,
};

function stubJson(body: unknown) {
	vi.stubGlobal(
		"fetch",
		vi.fn(async () => Response.json(body)),
	);
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("histórico de listas importadas por link", () => {
	const columns = getUploadColumns({ priceListMode: true });

	it("marca o link, mostra a validade e abre a origem em nova aba", () => {
		const onRowClick = vi.fn();
		render(
			<DataTable
				columns={columns}
				data={[upload]}
				onRowClick={onRowClick}
				autoFillRows={false}
			/>,
		);
		expect(screen.getByText("Link")).toBeInTheDocument();
		expect(
			screen.getByText("Preços válidos de 01/12/2026 até 31/12/2026"),
		).toBeInTheDocument();
		const link = screen.getByRole("link", { name: /Abrir catálogo/ });
		expect(link).toHaveAttribute("href", SOURCE);
		expect(link).toHaveAttribute("target", "_blank");
		expect(link).toHaveAttribute("rel", "noopener noreferrer");
		fireEvent.click(link);
		expect(onRowClick).not.toHaveBeenCalled();
	});

	it("lista de arquivo não ganha marcador nem link", () => {
		render(
			<DataTable
				columns={columns}
				data={[{ ...upload, sourceUrl: null, validFrom: null, validTo: null }]}
				autoFillRows={false}
			/>,
		);
		expect(screen.queryByText("Link")).not.toBeInTheDocument();
		expect(screen.queryByRole("link")).not.toBeInTheDocument();
	});

	it("o detalhe esconde Reprocessar quando a lista veio de link", async () => {
		stubJson({ upload: { ...upload, products: [] } });
		render(
			<UploadDetailModal
				open
				onOpenChange={vi.fn()}
				uploadId="up1"
				canReprocess
			/>,
		);
		expect(
			await screen.findByRole("link", { name: /Abrir catálogo/ }),
		).toHaveAttribute("href", SOURCE);
		expect(
			screen.queryByRole("button", { name: "Reprocessar" }),
		).not.toBeInTheDocument();
	});

	it("o detalhe mantém Reprocessar para lista de arquivo que falhou", async () => {
		stubJson({ upload: { ...upload, sourceUrl: null, products: [] } });
		render(
			<UploadDetailModal
				open
				onOpenChange={vi.fn()}
				uploadId="up1"
				canReprocess
			/>,
		);
		expect(
			await screen.findByRole("button", { name: "Reprocessar" }),
		).toBeInTheDocument();
	});

	it("os itens mostram imagem, marca, embalagem e a condição da promoção", async () => {
		// O jsdom não implementa o observador de tamanho da DataTable.
		vi.stubGlobal(
			"ResizeObserver",
			class {
				observe() {}
				disconnect() {}
			},
		);
		stubJson({
			upload,
			items: [{ id: "p1", name: "Café 500g", price: 10.5, ...catalogFields }],
		});
		render(<UploadItemsView uploadId="up1" backHref="/supplier/history" />);
		expect(
			await screen.findByRole("img", { name: "Café 500g" }),
		).toHaveAttribute("src", IMAGE);
		expect(screen.getByText("Marca X · 24X500G")).toBeInTheDocument();
		expect(screen.getByText("A partir de 7 itens")).toBeInTheDocument();
		expect(
			screen.getByRole("link", { name: /Abrir catálogo/ }),
		).toBeInTheDocument();
	});
});

describe("produto de catálogo nas listas", () => {
	const product: Product = {
		id: "p1",
		name: "Café 500g",
		price: 10.5,
		...catalogFields,
		company: { id: "s1", name: "D-Mix", type: "SUPPLIER" },
		createdAt: "2026-12-01T00:00:00.000Z",
		updatedAt: "2026-12-01T00:00:00.000Z",
	};

	it("a lista de produtos mostra imagem, embalagem e condição do preço", () => {
		render(
			<DataTable
				columns={getProductColumns({ onDelete: vi.fn() })}
				data={[product]}
				autoFillRows={false}
			/>,
		);
		expect(screen.getByRole("img", { name: "Café 500g" })).toBeInTheDocument();
		expect(screen.getByText("Marca X · 24X500G")).toBeInTheDocument();
		expect(screen.getByText("A partir de 7 itens")).toBeInTheDocument();
	});

	it("a oferta na comparação diz que o preço depende da quantidade", () => {
		render(
			<ComparisonTable
				columns={[{ id: "s1", name: "D-Mix" }]}
				rows={[
					{
						id: "r1",
						name: "Café",
						quantity: 1,
						included: false,
						offers: [
							{
								supplierId: "s1",
								supplierName: "D-Mix",
								price: 10.5,
								...catalogFields,
							},
						],
						winnerSupplierId: "s1",
						unmatched: false,
					},
				]}
				onToggleIncluded={vi.fn()}
				onQuantityChange={vi.fn()}
				onSelectSupplier={vi.fn()}
			/>,
		);
		expect(
			screen.getByRole("button", {
				name: /menor preço de D-Mix, a partir de 7 itens/,
			}),
		).toHaveTextContent("A partir de 7 itens");
		expect(screen.getByRole("img", { name: "Café" })).toBeInTheDocument();
		expect(screen.getByText("Marca X · 24X500G")).toBeInTheDocument();
	});

	it("o Pedido mostra imagem, marca e embalagem, sem a promoção", async () => {
		stubJson({
			preOrder: {
				id: "pedido-12345678",
				status: "ACTIVE",
				client: { id: "c", name: "Loja" },
				supplier: { id: "s1", name: "D-Mix" },
				itemCount: 1,
				totalQuantity: 2,
				totalAmount: 21,
				createdAt: "2026-12-01T00:00:00.000Z",
				items: [
					{
						id: "i1",
						name: "Café 500g",
						quantity: 2,
						price: 10.5,
						totalPrice: 21,
						...catalogFields,
					},
				],
			},
		});
		render(<PreOrderDetailView preOrderId="p" backHref="/client/pre-orders" />);
		expect(
			await screen.findByRole("img", { name: "Café 500g" }),
		).toBeInTheDocument();
		expect(screen.getByText("Marca X · 24X500G")).toBeInTheDocument();
		expect(screen.queryByText(/A partir de/)).not.toBeInTheDocument();
	});

	it("a edição mostra os dados do catálogo só para leitura", () => {
		render(
			<CatalogInfoCard
				name="Café 500g"
				{...catalogFields}
				sourceUrl={SOURCE}
			/>,
		);
		expect(screen.getByText("Dados do catálogo")).toBeInTheDocument();
		expect(screen.getByText("Marca X")).toBeInTheDocument();
		expect(screen.getByText("24X500G")).toBeInTheDocument();
		expect(screen.getByText("24")).toBeInTheDocument();
		expect(
			screen.getByRole("link", { name: /Ver no catálogo/ }),
		).toHaveAttribute("href", SOURCE);
		expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
	});
});
