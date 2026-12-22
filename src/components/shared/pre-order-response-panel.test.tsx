/** @vitest-environment jsdom */

import { waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@/test/react";

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { toast } from "sonner";
import { PreOrderResponsePanel } from "./pre-order-response-panel";

const items = [
	{ id: "i1", name: "Arroz 5kg", quantity: 2 },
	{ id: "i2", name: "Feijão 1kg", quantity: 10 },
];

const fetchMock = vi.fn(async (..._args: unknown[]) =>
	Response.json({ ok: true }),
);

function setup() {
	const onDone = vi.fn();
	render(
		<PreOrderResponsePanel preOrderId="po1" items={items} onDone={onDone} />,
	);
	return { onDone };
}

function mode(name: RegExp) {
	fireEvent.click(screen.getByRole("radio", { name }));
}

async function pickDate() {
	fireEvent.click(screen.getByRole("button", { name: /previsão de entrega/i }));
	const days = (await screen.findAllByRole("gridcell")).flatMap((cell) => {
		const button = cell.querySelector("button");
		return button && !button.disabled ? [button] : [];
	});
	const last = days[days.length - 1];
	if (!last) throw new Error("sem dia disponível");
	fireEvent.click(last);
}

function body(): Record<string, unknown> {
	const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
	return JSON.parse(String(init.body));
}

const submit = (name: RegExp) => screen.getByRole("button", { name });

describe("PreOrderResponsePanel", () => {
	beforeEach(() => {
		fetchMock.mockClear();
		vi.mocked(toast.error).mockClear();
		vi.stubGlobal("fetch", fetchMock);
	});

	it("confirmar: desabilitado sem data; envia CONFIRM com data e observação", async () => {
		const { onDone } = setup();
		expect(submit(/^Confirmar pedido$/)).toBeDisabled();
		await pickDate();
		fireEvent.change(screen.getByLabelText(/Observação/), {
			target: { value: "Entrega pela manhã" },
		});
		expect(submit(/^Confirmar pedido$/)).toBeEnabled();
		fireEvent.click(submit(/^Confirmar pedido$/));
		await waitFor(() => expect(onDone).toHaveBeenCalled());
		expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/pre-order/po1/respond");
		expect(body()).toEqual({
			action: "CONFIRM",
			deliveryForecast: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
			note: "Entrega pela manhã",
		});
	});

	it("parcial: exige data e 1 <= marcados < total; envia itens e motivos", async () => {
		const { onDone } = setup();
		mode(/parcialmente/i);
		await pickDate();
		// todos marcados: ainda desabilitado
		expect(submit(/^Confirmar parcialmente$/)).toBeDisabled();
		fireEvent.click(screen.getByRole("checkbox", { name: /Feijão 1kg/ }));
		fireEvent.change(screen.getByLabelText(/Motivo.*Feijão 1kg/), {
			target: { value: "Sem estoque" },
		});
		expect(submit(/^Confirmar parcialmente$/)).toBeEnabled();
		fireEvent.click(submit(/^Confirmar parcialmente$/));
		await waitFor(() => expect(onDone).toHaveBeenCalled());
		expect(body()).toEqual({
			action: "PARTIAL",
			deliveryForecast: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
			acceptedItemIds: ["i1"],
			notFulfilled: [{ itemId: "i2", reason: "Sem estoque" }],
		});
	});

	it("parcial: desabilitado com nenhum item marcado", async () => {
		setup();
		mode(/parcialmente/i);
		await pickDate();
		fireEvent.click(screen.getByRole("checkbox", { name: /Arroz 5kg/ }));
		fireEvent.click(screen.getByRole("checkbox", { name: /Feijão 1kg/ }));
		expect(submit(/^Confirmar parcialmente$/)).toBeDisabled();
	});

	it("recusar: motivo obrigatório; envia REJECT", async () => {
		const { onDone } = setup();
		mode(/recusar/i);
		expect(submit(/^Recusar pedido$/)).toBeDisabled();
		fireEvent.change(screen.getByLabelText(/Motivo da recusa/), {
			target: { value: "   " },
		});
		expect(submit(/^Recusar pedido$/)).toBeDisabled();
		fireEvent.change(screen.getByLabelText(/Motivo da recusa/), {
			target: { value: "Fora de linha" },
		});
		fireEvent.click(submit(/^Recusar pedido$/));
		await waitFor(() => expect(onDone).toHaveBeenCalled());
		expect(body()).toEqual({ action: "REJECT", reason: "Fora de linha" });
	});

	it("erro do servidor vira toast", async () => {
		fetchMock.mockResolvedValueOnce(
			Response.json({ error: "Pedido já respondido" }, { status: 409 }),
		);
		const { onDone } = setup();
		mode(/recusar/i);
		fireEvent.change(screen.getByLabelText(/Motivo da recusa/), {
			target: { value: "x" },
		});
		fireEvent.click(submit(/^Recusar pedido$/));
		await waitFor(() =>
			expect(toast.error).toHaveBeenCalledWith("Pedido já respondido"),
		);
		expect(onDone).not.toHaveBeenCalled();
	});

	it("conflito (409) recarrega o pedido via onFailed", async () => {
		fetchMock.mockResolvedValueOnce(
			Response.json({ error: "Pedido já respondido" }, { status: 409 }),
		);
		const onFailed = vi.fn();
		render(
			<PreOrderResponsePanel
				preOrderId="po1"
				items={items}
				onDone={vi.fn()}
				onFailed={onFailed}
			/>,
		);
		mode(/recusar/i);
		fireEvent.change(screen.getByLabelText(/Motivo da recusa/), {
			target: { value: "x" },
		});
		fireEvent.click(submit(/^Recusar pedido$/));
		await waitFor(() => expect(onFailed).toHaveBeenCalled());
	});

	it("erro 500 não recarrega o pedido (mantém o formulário)", async () => {
		fetchMock.mockResolvedValueOnce(
			Response.json({ error: "Falha" }, { status: 500 }),
		);
		const onFailed = vi.fn();
		render(
			<PreOrderResponsePanel
				preOrderId="po1"
				items={items}
				onDone={vi.fn()}
				onFailed={onFailed}
			/>,
		);
		mode(/recusar/i);
		fireEvent.change(screen.getByLabelText(/Motivo da recusa/), {
			target: { value: "x" },
		});
		fireEvent.click(submit(/^Recusar pedido$/));
		await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Falha"));
		expect(onFailed).not.toHaveBeenCalled();
	});
});
