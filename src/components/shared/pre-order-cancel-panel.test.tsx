/** @vitest-environment jsdom */

import { waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@/test/react";

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { toast } from "sonner";
import { PreOrderCancelPanel } from "./pre-order-cancel-panel";

function openDialog() {
	fireEvent.click(screen.getByRole("button", { name: "Cancelar pedido" }));
}

describe("PreOrderCancelPanel", () => {
	beforeEach(() => {
		vi.mocked(toast.error).mockClear();
	});

	it("envia o motivo e chama onDone", async () => {
		const fetchMock = vi.fn(async (..._args: unknown[]) =>
			Response.json({ ok: true }),
		);
		vi.stubGlobal("fetch", fetchMock);
		const onDone = vi.fn();
		render(<PreOrderCancelPanel preOrderId="po1" onDone={onDone} />);
		openDialog();
		fireEvent.change(await screen.findByLabelText(/Motivo/), {
			target: { value: "Comprei em outro lugar" },
		});
		fireEvent.click(
			screen.getByRole("button", { name: "Confirmar cancelamento" }),
		);
		await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
		expect(fetchMock).toHaveBeenCalledWith(
			"/api/pre-order/po1/cancel",
			expect.objectContaining({ method: "POST" }),
		);
		const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
		expect(JSON.parse(String(init.body))).toEqual({
			reason: "Comprei em outro lugar",
		});
	});

	it("motivo em branco não é enviado", async () => {
		const fetchMock = vi.fn(async (..._args: unknown[]) =>
			Response.json({ ok: true }),
		);
		vi.stubGlobal("fetch", fetchMock);
		const onDone = vi.fn();
		render(<PreOrderCancelPanel preOrderId="po1" onDone={onDone} />);
		openDialog();
		await screen.findByLabelText(/Motivo/);
		fireEvent.click(
			screen.getByRole("button", { name: "Confirmar cancelamento" }),
		);
		await waitFor(() => expect(onDone).toHaveBeenCalled());
		const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
		expect(JSON.parse(String(init.body))).toEqual({});
	});

	it("erro do servidor vira toast e não chama onDone", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () =>
				Response.json({ error: "Pedido já respondido" }, { status: 409 }),
			),
		);
		const onDone = vi.fn();
		render(<PreOrderCancelPanel preOrderId="po1" onDone={onDone} />);
		openDialog();
		await screen.findByLabelText(/Motivo/);
		fireEvent.click(
			screen.getByRole("button", { name: "Confirmar cancelamento" }),
		);
		await waitFor(() =>
			expect(toast.error).toHaveBeenCalledWith("Pedido já respondido"),
		);
		expect(onDone).not.toHaveBeenCalled();
	});

	it("conflito (409) recarrega o pedido via onFailed", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () =>
				Response.json({ error: "Pedido já respondido" }, { status: 409 }),
			),
		);
		const onFailed = vi.fn();
		render(
			<PreOrderCancelPanel
				preOrderId="po1"
				onDone={vi.fn()}
				onFailed={onFailed}
			/>,
		);
		openDialog();
		await screen.findByLabelText(/Motivo/);
		fireEvent.click(
			screen.getByRole("button", { name: "Confirmar cancelamento" }),
		);
		await waitFor(() => expect(onFailed).toHaveBeenCalled());
	});

	it("erro 500 não recarrega o pedido (mantém o formulário)", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => Response.json({ error: "Falha" }, { status: 500 })),
		);
		const onFailed = vi.fn();
		render(
			<PreOrderCancelPanel
				preOrderId="po1"
				onDone={vi.fn()}
				onFailed={onFailed}
			/>,
		);
		openDialog();
		await screen.findByLabelText(/Motivo/);
		fireEvent.click(
			screen.getByRole("button", { name: "Confirmar cancelamento" }),
		);
		await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Falha"));
		expect(onFailed).not.toHaveBeenCalled();
	});
});
