type UploadType = "SUPPLIER_PRODUCTS" | "CLIENT_REQUIREMENTS";

/**
 * Conteúdo do modelo de planilha que a tela oferece para download, no formato
 * que o Excel em pt-BR abre em colunas: ponto e vírgula entre os campos,
 * vírgula decimal, quebra de linha CRLF e marca de ordem de bytes do UTF-8.
 */
export function templateCsv(uploadType: UploadType): string {
	const sampleData =
		uploadType === "SUPPLIER_PRODUCTS"
			? [
					{
						SKU: "PROD001",
						Código: "ABC123",
						Nome: "Produto Exemplo",
						Preço: "10,50",
						Descrição: "Descrição do produto",
						Categoria: "Categoria A",
						Unidade: "UN",
					},
				]
			: [
					{
						SKU: "PROD001",
						Código: "ABC123",
						Nome: "Produto Necessário",
						Descrição: "Descrição da necessidade",
						Categoria: "Categoria A",
						Unidade: "UN",
						"Preço Alvo": "10,00",
						Quantidade: "100",
					},
				];

	const headers = Object.keys(sampleData[0] ?? {});
	const lines = [
		headers.join(";"),
		...sampleData.map((row) => Object.values(row).join(";")),
	];
	return `\uFEFF${lines.join("\r\n")}`;
}
