/** @vitest-environment jsdom */

import { waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@/test/react";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { PreOrderDetailView } from "./pre-order-detail-view";

type Overrides = Record<string, unknown>;

function mockOrder(overrides: Overrides) {
	const preOrder = {
		id: "po-abcdef12",
		status: "ACTIVE",
		totalAmount: 100,
		createdAt: "2026-12-01T10:00:00.000Z",
		client: { id: "c1", name: "Loja" },
		supplier: { id: "s1", name: "Fornecedor X" },
		representative: { id: "r1", name: "Agência Y" },
		clientUploadId: "up-1",
		itemCount: 2,
		totalQuantity: 3,
		items: [
			{
				id: "i1",
				name: "Produto A",
				quantity: 1,
				price: 50,
				totalPrice: 50,
				status: "ACCEPTED",
			},
			{
				id: "i2",
				name: "Produto B",
				quantity: 2,
				price: 25,
				totalPrice: 50,
				status: "NOT_FULFILLED",
				notFulfilledReason: "Sem estoque",
			},
		],
		...overrides,
	};
	vi.stubGlobal(
		"fetch",
		vi.fn(async () => ({ ok: true, json: async () => ({ preOrder }) })),
	);
}

describe("PreOrderDetailView", () => {
	beforeEach(() => vi.unstubAllGlobals());

	it("shows forecast without timezone shift, note and per-item status for PARTIAL", async () => {
		mockOrder({
			status: "PARTIAL",
			deliveryForecast: "2026-12-20",
			responseNote: "Entrega na segunda",
			acceptedAmount: 50,
		});
		render(<PreOrderDetailView preOrderId="po-1" backHref="/x" />);
		expect(await screen.findByText("20/12/2026")).toBeTruthy();
		expect(screen.getByText("Previsão de entrega")).toBeTruthy();
		expect(screen.getByText("Entrega na segunda")).toBeTruthy();
		expect(screen.getByText("Não atendido")).toBeTruthy();
		expect(screen.getByText("Sem estoque")).toBeTruthy();
		expect(screen.getByText("Atendido")).toBeTruthy();
		expect(screen.getByText("Total atendido")).toBeTruthy();
	});

	it("links the buyer back to the comparison on PARTIAL", async () => {
		mockOrder({ status: "PARTIAL", deliveryForecast: "2026-12-20" });
		render(<PreOrderDetailView preOrderId="po-1" backHref="/x" canCancel />);
		const link = await screen.findByRole("link", { name: /Abrir comparação/ });
		expect(link.getAttribute("href")).toBe("/client/compare?uploadId=up-1");
	});

	it("shows the rejection reason on REJECTED", async () => {
		mockOrder({ status: "REJECTED", rejectionReason: "Fora de linha" });
		render(<PreOrderDetailView preOrderId="po-1" backHref="/x" />);
		expect(await screen.findByText("Fora de linha")).toBeTruthy();
		expect(screen.getByText("Motivo da recusa")).toBeTruthy();
	});

	it("shows cancel reason and date on CANCELLED", async () => {
		mockOrder({
			status: "CANCELLED",
			cancelReason: "Desisti",
			cancelledAt: "2026-12-02T12:00:00.000Z",
		});
		render(<PreOrderDetailView preOrderId="po-1" backHref="/x" />);
		expect(await screen.findByText("Desisti")).toBeTruthy();
		expect(screen.getByText("Motivo do cancelamento")).toBeTruthy();
		expect(screen.getByText("Cancelado em")).toBeTruthy();
	});

	it("renders the response panel only for the representative on ACTIVE", async () => {
		mockOrder({ status: "ACTIVE" });
		render(<PreOrderDetailView preOrderId="po-1" backHref="/x" canRespond />);
		expect(
			await screen.findByRole("button", { name: "Confirmar pedido" }),
		).toBeTruthy();
		expect(
			screen.queryByRole("button", { name: "Cancelar pedido" }),
		).toBeNull();
	});

	it("renders the cancel panel only for the buyer on ACTIVE", async () => {
		mockOrder({ status: "ACTIVE" });
		render(<PreOrderDetailView preOrderId="po-1" backHref="/x" canCancel />);
		expect(
			await screen.findByRole("button", { name: "Cancelar pedido" }),
		).toBeTruthy();
	});

	it("is read-only for admin and for non-ACTIVE orders", async () => {
		mockOrder({ status: "FINALIZED", deliveryForecast: "2026-12-20" });
		render(
			<PreOrderDetailView
				preOrderId="po-1"
				backHref="/x"
				canRespond
				canCancel
			/>,
		);
		await waitFor(() => expect(screen.getByText("20/12/2026")).toBeTruthy());
		expect(
			screen.queryByRole("button", { name: "Cancelar pedido" }),
		).toBeNull();
		expect(
			screen.queryByRole("button", { name: "Confirmar pedido" }),
		).toBeNull();
	});

	function stubConflictThenCancelled() {
		const base = {
			id: "po-abcdef12",
			totalAmount: 100,
			createdAt: "2026-12-01T10:00:00.000Z",
			client: { id: "c1", name: "Loja" },
			supplier: { id: "s1", name: "Fornecedor X" },
			representative: { id: "r1", name: "Agência Y" },
			clientUploadId: "up-1",
			itemCount: 1,
			totalQuantity: 1,
			items: [
				{
					id: "i1",
					name: "Produto A",
					quantity: 1,
					price: 100,
					totalPrice: 100,
					status: "PENDING",
				},
			],
		};
		let gets = 0;
		vi.stubGlobal(
			"fetch",
			vi.fn(async (_url: unknown, init?: { method?: string }) => {
				if (init?.method === "POST") {
					return Response.json(
						{ error: "Pedido já respondido" },
						{ status: 409 },
					);
				}
				gets += 1;
				const status = gets === 1 ? "ACTIVE" : "CANCELLED";
				return Response.json({ preOrder: { ...base, status } });
			}),
		);
	}

	it("recarrega o pedido após conflito (409) ao responder", async () => {
		stubConflictThenCancelled();
		render(<PreOrderDetailView preOrderId="po-1" backHref="/x" canRespond />);
		fireEvent.click(await screen.findByRole("radio", { name: /Recusar/i }));
		fireEvent.change(await screen.findByLabelText(/Motivo da recusa/), {
			target: { value: "x" },
		});
		fireEvent.click(screen.getByRole("button", { name: "Recusar pedido" }));
		await waitFor(() =>
			expect(screen.queryAllByText("Em análise")).toHaveLength(0),
		);
		expect(screen.queryByLabelText(/Motivo da recusa/)).toBeNull();
	});

	it("recarrega o pedido após conflito (409) ao cancelar", async () => {
		stubConflictThenCancelled();
		render(<PreOrderDetailView preOrderId="po-1" backHref="/x" canCancel />);
		fireEvent.click(
			await screen.findByRole("button", { name: "Cancelar pedido" }),
		);
		await screen.findByLabelText(/Motivo/);
		fireEvent.click(
			screen.getByRole("button", { name: "Confirmar cancelamento" }),
		);
		await waitFor(() =>
			expect(screen.queryAllByText("Em análise")).toHaveLength(0),
		);
		expect(screen.queryByLabelText(/Motivo/)).toBeNull();
	});
});
