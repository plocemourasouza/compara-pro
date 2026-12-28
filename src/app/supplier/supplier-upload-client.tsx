"use client";

import {
	AlertCircle,
	CheckCircle,
	Download,
	FileText,
	Upload,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { useDropzone } from "react-dropzone";
import { templateCsv } from "@/app/client/upload/template-csv";
import {
	ImportActivity,
	useLiveUpload,
} from "@/components/shared/import-activity";
import { ImportPreview } from "@/components/shared/import-preview";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { HeaderMapping } from "@/lib/file-mapping";
import { autoMapHeaders, SUPPLIER_FIELDS } from "@/lib/file-mapping";
import { filesFromDropEvent } from "@/lib/files-from-drop";
import { formatImportedPrice } from "@/lib/format";
import { readSheetRows } from "@/lib/spreadsheet-reader";
import { cn } from "@/lib/utils";
import {
	type CatalogImportSummary,
	CatalogLinkImport,
} from "./catalog-link-import";

type User = {
	id: string;
	name: string;
	email: string;
	area: string;
	company: {
		id: string;
		name: string;
		type: string;
	} | null;
};

interface SupplierUploadClientProps {
	user: User;
	suppliers: { id: string; name: string }[];
	onSuccess?: () => void;
	onClose?: () => void;
	/** Reports the current modal step so a parent (dialog) can adjust width. */
	onStageChange?: (stage: "upload" | "mapping") => void;
	/** True while a list is still being saved, so the dialog stays open. */
	onBusyChange?: (busy: boolean) => void;
}

export default function SupplierUploadClient({
	user,
	suppliers,
	onSuccess,
	onClose,
	onStageChange,
	onBusyChange,
}: SupplierUploadClientProps) {
	const router = useRouter();

	const [supplierCompanyId, setSupplierCompanyId] = useState<string>(
		suppliers.length === 1 ? (suppliers[0]?.id ?? "") : "",
	);

	// File + parsed state
	const [selectedFile, setSelectedFile] = useState<File | null>(null);
	const [parsedRows, setParsedRows] = useState<Record<string, unknown>[]>([]);
	const [fileHeaders, setFileHeaders] = useState<string[]>([]);
	const [mapping, setMapping] = useState<HeaderMapping>({});
	const [parseError, setParseError] = useState<string | null>(null);
	const [parsing, setParsing] = useState(false);

	// Upload state
	const [watching, setWatching] = useState(false);
	const [holding, setHolding] = useState(false);
	const [uploadResult, setUploadResult] = useState<{
		success: boolean;
		message: string;
		uploadId?: string;
	} | null>(null);
	// Second way in: a supplier catalog link instead of a file.
	const [source, setSource] = useState<"file" | "link">("file");
	const [linkBusy, setLinkBusy] = useState(false);
	const [linkPreview, setLinkPreview] = useState(false);
	const settledRef = useRef(false);
	const stallRef = useRef<{ rows: number; at: number } | null>(null);

	const { tracked, elapsedSec } = useLiveUpload(
		watching,
		selectedFile
			? {
					fileName: selectedFile.name,
					companyId: supplierCompanyId || undefined,
					uploadType: "SUPPLIER_PRODUCTS",
				}
			: null,
	);

	useEffect(() => {
		onBusyChange?.(watching || linkBusy);
	}, [watching, linkBusy, onBusyChange]);

	useEffect(() => {
		if (!holding || settledRef.current) return;
		if (!tracked) {
			if (elapsedSec < 20) return;
			settledRef.current = true;
			setUploadResult({
				success: false,
				message: "Erro ao fazer upload do arquivo",
			});
			setWatching(false);
			setHolding(false);
			return;
		}
		if (tracked.status === "COMPLETED") {
			settledRef.current = true;
			setUploadResult({
				success: true,
				message: `Upload realizado com sucesso! ${tracked.processedRows} produtos processados.`,
				uploadId: tracked.id,
			});
			setSelectedFile(null);
			setParsedRows([]);
			setFileHeaders([]);
			setMapping({});
			onSuccess?.();
			setWatching(false);
			setHolding(false);
			return;
		}
		if (tracked.status === "FAILED") {
			settledRef.current = true;
			setUploadResult({
				success: false,
				message: "Não foi possível processar a lista.",
			});
			setWatching(false);
			setHolding(false);
			return;
		}
		const now = Date.now();
		if (!stallRef.current || stallRef.current.rows !== tracked.processedRows) {
			stallRef.current = { rows: tracked.processedRows, at: now };
			return;
		}
		if (now - stallRef.current.at < 45_000) return;
		settledRef.current = true;
		setUploadResult({
			success: false,
			message: `A gravação parou em ${tracked.processedRows} de ${tracked.totalRows} produtos. Envie a lista novamente.`,
		});
		setWatching(false);
		setHolding(false);
	}, [holding, tracked, elapsedSec, onSuccess]);

	// ---------------------------------------------------------------------------
	// Parse file in the browser
	// ---------------------------------------------------------------------------
	const parseFile = useCallback(async (file: File) => {
		setParseError(null);
		setParsedRows([]);
		setFileHeaders([]);
		setMapping({});
		setParsing(true);

		try {
			// Yield once so the "lendo arquivo" state paints before the
			// synchronous XLSX work briefly blocks the main thread.
			await new Promise((resolve) => setTimeout(resolve, 0));
			// The same reader as the server import: the mapping confirmed here is
			// keyed by these headers.
			const sheet = readSheetRows(await file.arrayBuffer(), file);
			if (!sheet) {
				setParseError("Arquivo vazio ou sem planilhas.");
				return;
			}
			const { headers, rows } = sheet;
			if (rows.length === 0) {
				setParseError("O arquivo não contém linhas de dados.");
				return;
			}
			setParsedRows(rows);
			setFileHeaders(headers);
			setMapping(autoMapHeaders(headers));
		} catch {
			setParseError(
				"Não foi possível ler o arquivo. Verifique se é um Excel ou CSV válido.",
			);
		} finally {
			setParsing(false);
		}
	}, []);

	// ---------------------------------------------------------------------------
	// Dropzone
	// ---------------------------------------------------------------------------
	const onDrop = useCallback(
		(accepted: File[]) => {
			const file = accepted[0];
			if (!file) return;
			setSelectedFile(file);
			setUploadResult(null);
			void parseFile(file);
		},
		[parseFile],
	);

	const { getRootProps, getInputProps, isDragActive } = useDropzone({
		onDrop,
		accept: {
			"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [
				".xlsx",
			],
			"application/vnd.ms-excel": [".xls"],
			"text/csv": [".csv"],
		},
		multiple: false,
		disabled: watching || !supplierCompanyId,
		getFilesFromEvent: (event) => Promise.resolve(filesFromDropEvent(event)),
		maxSize: 10 * 1024 * 1024,
		onDropRejected: (rejections) => {
			const reason = rejections[0]?.errors[0];
			if (reason?.code === "file-too-large") {
				setParseError("Arquivo muito grande. O tamanho máximo é 10MB.");
			} else {
				setParseError(
					"Tipo de arquivo não suportado. Use arquivos Excel (.xlsx, .xls) ou CSV.",
				);
			}
		},
	});

	// ---------------------------------------------------------------------------
	// Mapping editor change
	// ---------------------------------------------------------------------------
	const handleMappingChange = (
		fieldKey: keyof HeaderMapping,
		value: string,
	) => {
		setMapping((prev) => {
			const next = { ...prev };
			if (value === "__ignore__") {
				delete next[fieldKey];
			} else {
				next[fieldKey] = value;
			}
			return next;
		});
	};

	// ---------------------------------------------------------------------------
	// Download template
	// ---------------------------------------------------------------------------
	const downloadTemplate = () => {
		const blob = new Blob([templateCsv("SUPPLIER_PRODUCTS")], {
			type: "text/csv;charset=utf-8",
		});
		const url = window.URL.createObjectURL(blob);
		const a = document.createElement("a");
		a.href = url;
		a.download = "modelo_produtos.csv";
		document.body.appendChild(a);
		a.click();
		document.body.removeChild(a);
		window.URL.revokeObjectURL(url);
	};

	// ---------------------------------------------------------------------------
	// Upload
	// ---------------------------------------------------------------------------
	const handleUpload = async () => {
		if (!selectedFile || !supplierCompanyId || !mapping.name) return;

		settledRef.current = false;
		stallRef.current = null;
		setUploadResult(null);
		setHolding(false);
		setWatching(true);

		try {
			const formData = new FormData();
			formData.append("file", selectedFile);
			formData.append("uploadType", "SUPPLIER_PRODUCTS");
			formData.append("supplierCompanyId", supplierCompanyId);
			formData.append("columnMapping", JSON.stringify(mapping));

			const response = await fetch("/api/upload", {
				method: "POST",
				body: formData,
			});
			const result = (await response.json().catch(() => null)) as {
				error?: string;
				data?: { processedRows?: number; uploadId?: string };
			} | null;

			if (response.ok) {
				setUploadResult({
					success: true,
					message: `Upload realizado com sucesso! ${result?.data?.processedRows ?? 0} produtos processados.`,
					uploadId: result?.data?.uploadId,
				});
				setSelectedFile(null);
				setParsedRows([]);
				setFileHeaders([]);
				setMapping({});
				onSuccess?.();
				setWatching(false);
				return;
			}
			if (result?.error) {
				setUploadResult({ success: false, message: result.error });
				setWatching(false);
				return;
			}
			// Gateway timeout returns a page, not JSON. The catalog write may
			// still be running, so keep reading its progress.
			setHolding(true);
		} catch (error) {
			console.error("Upload error:", error);
			setHolding(true);
		}
	};

	const formatFileSize = (bytes: number) => {
		if (bytes === 0) return "0 Bytes";
		const k = 1024;
		const sizes = ["Bytes", "KB", "MB", "GB"];
		const i = Math.floor(Math.log(bytes) / Math.log(k));
		return `${parseFloat((bytes / k ** i).toFixed(2))} ${sizes[i]}`;
	};

	const nameIsMapped = Boolean(mapping.name);
	const canUpload =
		Boolean(selectedFile) &&
		Boolean(supplierCompanyId) &&
		nameIsMapped &&
		!watching &&
		!parsing;

	// Etapa 2 (mapeamento) começa quando há linhas lidas do arquivo.
	const hasData = parsedRows.length > 0;
	// Etapa final: upload concluído com sucesso.
	const done = uploadResult?.success === true;

	// Avisa o pai (dialog) da etapa atual para ajustar a largura do modal.
	useEffect(() => {
		onStageChange?.(hasData || linkPreview ? "mapping" : "upload");
	}, [hasData, linkPreview, onStageChange]);

	const handleSourceChange = (value: string) => {
		setSource(value === "link" ? "link" : "file");
		setUploadResult(null);
		setParseError(null);
	};

	const handleLinkImported = useCallback(
		({ uploadId, processedRows, errorRows }: CatalogImportSummary) => {
			const errors =
				errorRows > 0
					? ` ${errorRows} ${errorRows === 1 ? "linha" : "linhas"} com erro.`
					: "";
			setUploadResult({
				success: true,
				message: `Upload realizado com sucesso! ${processedRows} produtos processados.${errors}`,
				uploadId,
			});
			onSuccess?.();
		},
		[onSuccess],
	);

	const historyBasePath =
		user.area === "ADMIN" ? "/admin/history" : "/supplier/history";

	const handleBack = () => {
		if (hasData) {
			// Volta para a etapa de upload limpando o arquivo carregado.
			setSelectedFile(null);
			setParsedRows([]);
			setFileHeaders([]);
			setMapping({});
			setParseError(null);
			setUploadResult(null);
			return;
		}
		if (onClose) {
			onClose();
		} else {
			router.push("/supplier");
		}
	};

	return (
		<div className="space-y-6">
			<div>
				<p className="text-muted-foreground">
					Envie sua lista de produtos e preços em Excel ou CSV, ou importe pelo
					link do catálogo
				</p>
			</div>

			<Card>
				<CardContent className="space-y-4">
					{!hasData && (
						<>
							{/* Supplier select */}
							<div>
								<Label htmlFor="supplier-select">Fornecedor</Label>
								<Select
									value={supplierCompanyId}
									onValueChange={setSupplierCompanyId}
									disabled={watching || linkBusy || done}
								>
									<SelectTrigger id="supplier-select" className="mt-2 w-full">
										<SelectValue placeholder="Selecione o fornecedor desta lista" />
									</SelectTrigger>
									<SelectContent>
										{suppliers.map((s) => (
											<SelectItem key={s.id} value={s.id}>
												{s.name}
											</SelectItem>
										))}
									</SelectContent>
								</Select>
								{suppliers.length === 0 && (
									<p className="text-sm text-destructive mt-1">
										Você ainda não representa nenhum fornecedor. Cadastre um em
										Fornecedores Representados.
									</p>
								)}
							</div>

							{!done && (
								<Tabs value={source} onValueChange={handleSourceChange}>
									<TabsList
										aria-label="Forma de envio da lista"
										className="w-full sm:w-fit"
									>
										<TabsTrigger value="file" disabled={watching || linkBusy}>
											Enviar arquivo
										</TabsTrigger>
										<TabsTrigger value="link" disabled={watching || linkBusy}>
											Importar por link
										</TabsTrigger>
									</TabsList>
								</Tabs>
							)}

							{!done && source === "link" && (
								<CatalogLinkImport
									supplierCompanyId={supplierCompanyId}
									onImported={handleLinkImported}
									onBusyChange={setLinkBusy}
									onPreviewChange={setLinkPreview}
								/>
							)}

							{/* Dropzone */}
							{!done && source === "file" && (
								<div>
									<div
										{...getRootProps()}
										aria-describedby="dropzone-hint"
										className={cn(
											"mt-2 flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed px-6 py-12 text-center transition-colors cursor-pointer",
											isDragActive
												? "border-primary bg-primary/5 text-primary"
												: "border-muted-foreground/30 hover:border-primary/50 hover:bg-muted/40",
											(watching || !supplierCompanyId) &&
												"pointer-events-none opacity-50",
										)}
									>
										<input {...getInputProps()} />
										<Upload className="h-8 w-8 text-muted-foreground" />
										{isDragActive ? (
											<p className="text-sm font-medium">
												Solte o arquivo aqui
											</p>
										) : (
											<>
												<p className="text-sm font-medium">
													{supplierCompanyId
														? "Arraste um arquivo ou clique para selecionar"
														: "Selecione o fornecedor primeiro"}
												</p>
												<p
													id="dropzone-hint"
													className="text-xs text-muted-foreground"
												>
													Excel (.xlsx, .xls) ou CSV — máximo 10MB
												</p>
											</>
										)}
									</div>
								</div>
							)}
						</>
					)}

					{/* Selected file info */}
					{selectedFile && !parseError && (
						<div className="flex items-center gap-3 rounded-lg bg-muted p-3">
							<FileText className="h-6 w-6 shrink-0 text-primary" />
							<div className="min-w-0 flex-1">
								<p className="truncate font-medium text-sm">
									{selectedFile.name}
								</p>
								<p className="text-xs text-muted-foreground">
									{formatFileSize(selectedFile.size)}
									{parsedRows.length > 0 &&
										` · ${parsedRows.length} linhas lidas`}
								</p>
							</div>
						</div>
					)}

					{parsing && (
						<p className="text-xs text-muted-foreground">Lendo arquivo…</p>
					)}

					{/* Parse error */}
					{parseError && (
						<Alert variant="destructive">
							<AlertCircle className="h-4 w-4" />
							<AlertDescription>{parseError}</AlertDescription>
						</Alert>
					)}

					{/* Mapping editor */}
					{fileHeaders.length > 0 && !parseError && (
						<div className="space-y-3">
							<div>
								<p className="text-sm font-medium">Mapeamento de Colunas</p>
								<p className="text-xs text-muted-foreground">
									Associe cada campo ao cabeçalho correspondente do seu arquivo.
								</p>
							</div>
							<div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
								{SUPPLIER_FIELDS.map((field) => (
									<div key={field.key} className="flex flex-col gap-1">
										<Label
											htmlFor={`map-${field.key}`}
											className="text-xs flex items-center gap-1"
										>
											{field.label}
											{field.required && (
												<span className="text-destructive">*</span>
											)}
										</Label>
										<Select
											value={mapping[field.key] ?? "__ignore__"}
											onValueChange={(v) => handleMappingChange(field.key, v)}
											disabled={watching}
										>
											<SelectTrigger
												id={`map-${field.key}`}
												className="h-8 text-xs"
											>
												<SelectValue placeholder="— ignorar —" />
											</SelectTrigger>
											<SelectContent>
												<SelectItem
													value="__ignore__"
													className="text-xs text-muted-foreground"
												>
													— ignorar —
												</SelectItem>
												{fileHeaders.map((h) => (
													<SelectItem key={h} value={h} className="text-xs">
														{field.key === "price" ? formatImportedPrice(h) : h}
													</SelectItem>
												))}
											</SelectContent>
										</Select>
									</div>
								))}
							</div>
							{!nameIsMapped && (
								<Alert variant="destructive">
									<AlertCircle className="h-4 w-4" />
									<AlertDescription>
										O campo <strong>Nome</strong> é obrigatório. Selecione a
										coluna correspondente ao nome do produto.
									</AlertDescription>
								</Alert>
							)}
						</div>
					)}

					{/* Preview */}
					{parsedRows.length > 0 && !parseError && (
						<div className="space-y-2">
							<p className="text-sm font-medium">Pré-visualização</p>
							<ImportPreview rows={parsedRows} mapping={mapping} />
						</div>
					)}

					{watching && (
						<ImportActivity
							tracked={tracked}
							elapsedSec={elapsedSec}
							holding={holding}
						/>
					)}

					{/* Upload result */}
					{uploadResult && !watching && (
						<div
							className={cn(
								"flex items-start gap-3 rounded-lg p-4",
								uploadResult.success
									? "bg-success/10 text-success"
									: "bg-destructive/10 text-destructive",
							)}
						>
							{uploadResult.success ? (
								<CheckCircle className="h-5 w-5 mt-0.5 shrink-0" />
							) : (
								<AlertCircle className="h-5 w-5 mt-0.5 shrink-0" />
							)}
							<div>
								<p className="font-medium">
									{uploadResult.success ? "Upload Concluído" : "Erro no Upload"}
								</p>
								<p className="text-sm mt-1">{uploadResult.message}</p>
								{source === "link" && uploadResult.uploadId && (
									<Link
										href={`${historyBasePath}/${uploadResult.uploadId}`}
										className="mt-1 inline-block text-sm font-medium underline"
									>
										Ver itens importados
									</Link>
								)}
							</div>
						</div>
					)}

					{/* Actions */}
					{!done && source === "file" && (
						<div className="flex gap-3 flex-wrap">
							{hasData ? (
								<>
									<Button
										variant="outline"
										onClick={handleBack}
										disabled={watching}
									>
										Voltar
									</Button>
									<Button
										onClick={handleUpload}
										disabled={!canUpload}
										className="flex-1"
									>
										{watching ? "Processando..." : "Confirmar"}
									</Button>
								</>
							) : (
								<Button
									variant="outline"
									onClick={downloadTemplate}
									type="button"
									className="w-full"
								>
									<Download className="h-4 w-4 mr-2" />
									Baixar modelo
								</Button>
							)}
						</div>
					)}
				</CardContent>
			</Card>
		</div>
	);
}
