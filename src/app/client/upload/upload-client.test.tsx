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

import { templateCsv } from "./template-csv";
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

	it("comprador: nenhuma linha importada fica na página e mostra os erros", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () =>
				Response.json({
					data: {
						uploadId: "up4",
						totalRows: 2,
						processedRows: 0,
						errorRows: 2,
						errors: [
							{ row: 2, message: "Valor inválido no campo Código" },
							{ row: 3, message: "Campo obrigatório ausente: Nome" },
						],
					},
				}),
			),
		);
		render(<UploadClient user={userOf("CLIENT")} />);
		await dropFile();
		expect(
			await screen.findByText("Não foi possível processar a lista."),
		).toBeInTheDocument();
		expect(
			screen.getByText("Linha 2: Valor inválido no campo Código"),
		).toBeInTheDocument();
		expect(
			screen.getByText("Linha 3: Campo obrigatório ausente: Nome"),
		).toBeInTheDocument();
		expect(screen.queryByText("Upload Concluído")).not.toBeInTheDocument();
		expect(replace).not.toHaveBeenCalled();
	});

	it("comprador: planilha sem linhas fica na página", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () =>
				Response.json({
					data: {
						uploadId: "up5",
						totalRows: 0,
						processedRows: 0,
						errorRows: 0,
						errors: [],
					},
				}),
			),
		);
		render(<UploadClient user={userOf("CLIENT")} />);
		await dropFile();
		expect(
			await screen.findByText("Não foi possível processar a lista."),
		).toBeInTheDocument();
		expect(screen.queryByText("Upload Concluído")).not.toBeInTheDocument();
		expect(replace).not.toHaveBeenCalled();
	});

	it("representante: nenhuma linha importada aparece como falha", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () =>
				Response.json({
					data: {
						uploadId: "up6",
						totalRows: 1,
						processedRows: 0,
						errorRows: 1,
						errors: [{ row: 2, message: "Valor inválido no campo Preço" }],
					},
				}),
			),
		);
		render(<UploadClient user={userOf("REPRESENTATIVE")} />);
		await dropFile();
		expect(
			await screen.findByText("Não foi possível processar a lista."),
		).toBeInTheDocument();
		expect(
			screen.getByText("Linha 2: Valor inválido no campo Preço"),
		).toBeInTheDocument();
		expect(screen.queryByText("Upload Concluído")).not.toBeInTheDocument();
	});
});

describe("upload: modelo para download", () => {
	it("baixa o modelo com uma linha por registro", async () => {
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

		render(<UploadClient user={userOf("CLIENT")} />);
		fireEvent.click(screen.getByRole("button", { name: "Baixar Template" }));

		expect(click).toHaveBeenCalledTimes(1);
		expect(blobs).toHaveLength(1);
		const content = await new Promise<string>((resolve, reject) => {
			const reader = new FileReader();
			reader.onload = () => resolve(String(reader.result));
			reader.onerror = () => reject(reader.error);
			reader.readAsText(blobs[0] ?? new Blob());
		});
		// O leitor de texto descarta a marca de ordem de bytes do início.
		expect(content).toBe(
			templateCsv("CLIENT_REQUIREMENTS").replace(/^\uFEFF/, ""),
		);
		expect(content.split("\r\n")).toHaveLength(2);

		click.mockRestore();
	});
});
