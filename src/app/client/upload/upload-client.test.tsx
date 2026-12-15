/** @vitest-environment jsdom */

import { waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@/test/react";

const replace = vi.fn();
const tracked: { current: unknown } = { current: null };

vi.mock("next/navigation", () => ({
	useRouter: () => ({ replace, push: vi.fn() }),
}));
vi.mock("@/components/shared/import-activity", () => ({
	ImportActivity: () => null,
	useLiveUpload: () => ({ tracked: tracked.current, elapsedSec: 0 }),
}));

import UploadClient from "./upload-client";

function userOf(area: string) {
	return {
		id: "u1",
		name: "Teste",
		email: "t@t.com",
		area,
		company: { id: "c1", name: "Empresa", type: area },
	};
}

async function dropFile() {
	const input = document.querySelector('input[type="file"]');
	if (!(input instanceof HTMLInputElement)) throw new Error("sem input");
	const file = new File(["a"], "lista.csv", { type: "text/csv" });
	fireEvent.change(input, { target: { files: [file] } });
}

describe("upload: redirecionamento após importação", () => {
	beforeEach(() => {
		replace.mockClear();
		tracked.current = null;
	});

	it("comprador: resposta síncrona leva à comparação", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () =>
				Response.json({
					data: {
						uploadId: "up1",
						totalRows: 3,
						processedRows: 3,
						errorRows: 0,
					},
				}),
			),
		);
		render(<UploadClient user={userOf("CLIENT")} />);
		await dropFile();
		await waitFor(() =>
			expect(replace).toHaveBeenCalledWith("/client/compare?uploadId=up1"),
		);
	});

	it("comprador: conclusão por polling leva à comparação", async () => {
		tracked.current = {
			id: "up2",
			status: "COMPLETED",
			totalRows: 5,
			processedRows: 5,
			errorRows: 1,
		};
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => {
				throw new Error("timeout");
			}),
		);
		render(<UploadClient user={userOf("CLIENT")} />);
		await dropFile();
		await waitFor(() =>
			expect(replace).toHaveBeenCalledWith("/client/compare?uploadId=up2"),
		);
	});

	it("representante: não redireciona", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () =>
				Response.json({
					data: {
						uploadId: "up3",
						totalRows: 3,
						processedRows: 3,
						errorRows: 0,
					},
				}),
			),
		);
		render(<UploadClient user={userOf("REPRESENTATIVE")} />);
		await dropFile();
		expect(await screen.findByText("Processados")).toBeInTheDocument();
		expect(replace).not.toHaveBeenCalled();
	});

	it("importação com falha fica na página", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () =>
				Response.json({ error: "Arquivo inválido" }, { status: 400 }),
			),
		);
		render(<UploadClient user={userOf("CLIENT")} />);
		await dropFile();
		await waitFor(() =>
			expect(screen.getByText("Arquivo inválido")).toBeInTheDocument(),
		);
		expect(replace).not.toHaveBeenCalled();
	});
});
