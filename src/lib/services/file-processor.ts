import type { Prisma } from "@/generated/prisma";
import { prisma } from "@/lib/db";
import { applyMapping, readClientRow } from "@/lib/file-mapping";
import { CatalogLinkError } from "@/lib/services/catalog-link/errors";
import type { ParsedCatalog } from "@/lib/services/catalog-link/isthmus-parser";
import { saveCatalogProducts } from "@/lib/services/catalog-link/save-catalog-products";
import { OptimizedProductMatcher } from "@/lib/services/optimized-product-matcher";
import { readSheetRows } from "@/lib/spreadsheet-reader";
import { describeRowError } from "@/lib/upload-row-error";
import {
	type ClientRequirement,
	type ColumnMapping,
	clientRequirementSchema,
	type SupplierProduct,
	supplierProductSchema,
} from "@/lib/validations/upload";
import {
	calculateAveragePrice as calculateAveragePriceUtil,
	parseCellNumber,
	priceChangeDirection,
} from "./parsing-utils";
import {
	assertNoOtherRunningImport,
	ImportInProgressError,
	markUploadFailed,
} from "./supplier-import-guard";

export interface ProcessingError {
	row: number;
	field?: string;
	message: string;
	value?: string;
}

export interface ProcessingResult {
	uploadId: string;
	totalRows: number;
	processedRows: number;
	errorRows: number;
	errors: ProcessingError[];
	priceChangeIndicator?: "UP" | "DOWN" | "SAME" | "FIRST_UPLOAD";
}

// biome-ignore lint/complexity/noStaticOnlyClass: intentional static utility namespace
export class FileProcessor {
	static async processFile(
		file: File,
		uploadType: "SUPPLIER_PRODUCTS" | "CLIENT_REQUIREMENTS",
		companyId: string,
		userId: string,
		columnMapping?: ColumnMapping,
	): Promise<ProcessingResult> {
		// Set for supplier lists only: a row left PROCESSING blocks the next import.
		let supplierUploadId: string | undefined;
		try {
			// Create upload history record
			const uploadHistory = await prisma.uploadHistory.create({
				data: {
					companyId,
					uploadedById: userId,
					fileName: file.name,
					fileSize: file.size,
					uploadType,
					status: "PROCESSING",
					totalRows: 0,
					processedRows: 0,
					errorRows: 0,
				},
			});

			if (uploadType === "SUPPLIER_PRODUCTS") {
				supplierUploadId = uploadHistory.id;
				await assertNoOtherRunningImport(companyId, uploadHistory.id);
			}

			// Parse file
			const { rows: data, rowNumbers } = await FileProcessor.parseFile(file);
			const totalRows = data.length;

			// Update total rows
			await prisma.uploadHistory.update({
				where: { id: uploadHistory.id },
				data: { totalRows },
			});

			// Supplier upload: reset the catalog's active flag; rows in this upload
			// are reactivated as they are upserted during processing.
			if (uploadType === "SUPPLIER_PRODUCTS") {
				await prisma.product.updateMany({
					where: { companyId, deletedAt: null },
					data: { isActive: false },
				});
			}

			// Process data
			const result = await FileProcessor.processData(
				data,
				uploadHistory.id,
				uploadType,
				companyId,
				columnMapping,
				rowNumbers,
			);

			// Calculate price change indicator
			const priceChangeIndicator = await FileProcessor.calculatePriceChange(
				companyId,
				uploadType,
				result.processedProducts,
			);

			// Deactivate previous uploads for suppliers
			if (uploadType === "SUPPLIER_PRODUCTS") {
				await prisma.uploadHistory.updateMany({
					where: {
						companyId,
						uploadType: "SUPPLIER_PRODUCTS",
						id: { not: uploadHistory.id },
					},
					data: { isActive: false },
				});
			}

			// Update upload history with final results
			await prisma.uploadHistory.update({
				where: { id: uploadHistory.id },
				data: {
					status: result.errors.length === totalRows ? "FAILED" : "COMPLETED",
					processedRows: result.processedRows,
					errorRows: result.errorRows,
					errorDetails: result.errors.slice(
						0,
						200,
					) as unknown as Prisma.InputJsonValue,
					processedAt: new Date(),
					isActive: uploadType === "SUPPLIER_PRODUCTS",
					priceChangeIndicator,
				},
			});

			// Demanda de cliente concluída: pré-calcula a comparação aqui (best-effort)
			// para que "Ver indicações" use o resultado pronto, sem matching pesado no request.
			const completed = result.errors.length !== totalRows;
			if (uploadType === "CLIENT_REQUIREMENTS" && completed) {
				try {
					await OptimizedProductMatcher.createComparison(
						uploadHistory.id,
						companyId,
					);
				} catch (err) {
					console.error("Precompute comparison failed:", err);
				}
			}

			return {
				uploadId: uploadHistory.id,
				totalRows,
				processedRows: result.processedRows,
				errorRows: result.errorRows,
				errors: result.errors,
				priceChangeIndicator,
			};
		} catch (error) {
			console.error("File processing error:", error);
			if (supplierUploadId) await markUploadFailed(supplierUploadId);
			if (error instanceof ImportInProgressError) throw error;
			throw new Error("Failed to process file");
		}
	}

	/**
	 * Supplier price list read from a catalog link. Same outcome as a supplier
	 * file, but the list is swapped in one transaction: on failure the previous
	 * one stays in force and the upload is marked FAILED.
	 */
	static async processCatalogLink(
		catalog: ParsedCatalog,
		source: { url: string; byteLength: number },
		companyId: string,
		userId: string,
	): Promise<ProcessingResult> {
		const { products, skipped } = catalog;
		// Importing nothing would deactivate the supplier's whole list.
		if (products.length === 0) throw new CatalogLinkError("NOT_RECOGNIZED");

		const totalRows = products.length + skipped.length;
		const errors: ProcessingError[] = skipped.map(({ index, reason }) => ({
			row: index,
			message: reason,
		}));
		const { id: uploadId } = await prisma.uploadHistory.create({
			data: {
				companyId,
				uploadedById: userId,
				fileName: catalog.title,
				fileSize: source.byteLength,
				uploadType: "SUPPLIER_PRODUCTS",
				status: "PROCESSING",
				totalRows,
				processedRows: 0,
				errorRows: 0,
				sourceUrl: source.url,
				validFrom: catalog.validFrom,
				validTo: catalog.validTo,
			},
		});

		try {
			await assertNoOtherRunningImport(companyId, uploadId);
			const priceChangeIndicator = await FileProcessor.calculatePriceChange(
				companyId,
				"SUPPLIER_PRODUCTS",
				products,
			);

			await prisma.$transaction(
				async (tx) => {
					await saveCatalogProducts(tx, companyId, uploadId, products);
					await tx.uploadHistory.updateMany({
						where: {
							companyId,
							uploadType: "SUPPLIER_PRODUCTS",
							id: { not: uploadId },
						},
						data: { isActive: false },
					});
					await tx.uploadHistory.update({
						where: { id: uploadId },
						data: {
							status: "COMPLETED",
							processedRows: products.length,
							errorRows: errors.length,
							errorDetails: errors.slice(
								0,
								200,
							) as unknown as Prisma.InputJsonValue,
							processedAt: new Date(),
							isActive: true,
							priceChangeIndicator,
						},
					});
				},
				{ maxWait: 10_000, timeout: 60_000 },
			);

			return {
				uploadId,
				totalRows,
				processedRows: products.length,
				errorRows: errors.length,
				errors: errors.slice(0, 200),
				priceChangeIndicator,
			};
		} catch (error) {
			await markUploadFailed(uploadId);
			throw error;
		}
	}

	private static async parseFile(
		file: File,
	): Promise<{ rows: Record<string, unknown>[]; rowNumbers: number[] }> {
		const buffer = await file.arrayBuffer();

		try {
			// The one reader for an upload: the column mapping confirmed in the
			// preview is keyed by the headers it returns.
			const sheet = readSheetRows(buffer, file);
			if (!sheet) {
				throw new Error("Invalid file format or corrupted file");
			}
			return { rows: sheet.rows, rowNumbers: sheet.rowNumbers };
		} catch (_error) {
			throw new Error("Invalid file format or corrupted file");
		}
	}

	/** Upsert a supplier row into the products catalog (sku → code → name). */
	private static async upsertCatalogProduct(
		companyId: string,
		uploadId: string,
		p: SupplierProduct,
	) {
		const base = {
			name: p.name,
			sku: p.sku ?? null,
			code: p.code ?? null,
			price: p.price ?? null,
			description: p.description ?? null,
			category: p.category ?? null,
			unit: p.unit ?? null,
			isActive: true,
			lastUploadId: uploadId,
			// A spreadsheet carries no promotion: one left from a link import
			// would be shown over the new price.
			promoMinQuantity: null,
			promoLabel: null,
		};
		if (p.sku) {
			await prisma.product.upsert({
				where: { companyId_sku: { companyId, sku: p.sku } },
				create: { ...base, companyId },
				update: base,
			});
			return;
		}
		const existing = await prisma.product.findFirst({
			where: {
				companyId,
				deletedAt: null,
				...(p.code ? { code: p.code } : { name: p.name }),
			},
			select: { id: true },
		});
		if (existing) {
			await prisma.product.update({ where: { id: existing.id }, data: base });
		} else {
			await prisma.product.create({ data: { ...base, companyId } });
		}
	}

	private static async processData(
		data: Record<string, unknown>[],
		uploadId: string,
		uploadType: "SUPPLIER_PRODUCTS" | "CLIENT_REQUIREMENTS",
		companyId: string,
		columnMapping?: ColumnMapping,
		rowNumbers?: number[],
	) {
		const errors: ProcessingError[] = [];
		const processedProducts: (SupplierProduct | ClientRequirement)[] = [];
		let processedRows = 0;
		let errorRows = 0;
		let rowsSincePublish = 0;

		for (let i = 0; i < data.length; i++) {
			const row = data[i];
			if (!row) continue;
			// Spreadsheet row of this record; without it, assume a header on row 1.
			const rowNumber = rowNumbers?.[i] ?? i + 2;
			let source: Record<string, unknown> = {};

			try {
				// Validate and process based on upload type
				let validatedData: SupplierProduct | ClientRequirement;

				if (uploadType === "SUPPLIER_PRODUCTS") {
					if (columnMapping) {
						// Use explicit column mapping supplied by the caller
						const mapped = applyMapping(row, columnMapping);
						source = mapped;
						validatedData = supplierProductSchema.parse({
							sku:
								mapped.sku != null && mapped.sku !== ""
									? String(mapped.sku)
									: null,
							code:
								mapped.code != null && mapped.code !== ""
									? String(mapped.code)
									: null,
							name: mapped.name,
							price: FileProcessor.parseNumber(mapped.price),
							description:
								mapped.description != null && mapped.description !== ""
									? String(mapped.description)
									: null,
							category:
								mapped.category != null && mapped.category !== ""
									? String(mapped.category)
									: null,
							unit:
								mapped.unit != null && mapped.unit !== ""
									? String(mapped.unit)
									: null,
						});
					} else {
						// Auto-normalize path (existing behavior — unchanged)
						const normalizedRow = FileProcessor.normalizeRow(row);
						source = normalizedRow;
						validatedData = supplierProductSchema.parse({
							sku: FileProcessor.textOrNull(normalizedRow.sku),
							code: FileProcessor.textOrNull(normalizedRow.code),
							name: normalizedRow.name,
							price: FileProcessor.parseNumber(normalizedRow.price),
							description: FileProcessor.textOrNull(normalizedRow.description),
							category: FileProcessor.textOrNull(normalizedRow.category),
							unit: FileProcessor.textOrNull(normalizedRow.unit),
						});
					}
				} else {
					// CLIENT_REQUIREMENTS — Portuguese or English headers, no mapping UI.
					const normalizedRow = readClientRow(row);
					source = { ...normalizedRow, targetPrice: normalizedRow.targetprice };
					validatedData = clientRequirementSchema.parse({
						sku: FileProcessor.textOrNull(normalizedRow.sku),
						code: FileProcessor.textOrNull(normalizedRow.code),
						name: normalizedRow.name,
						description: FileProcessor.textOrNull(normalizedRow.description),
						category: FileProcessor.textOrNull(normalizedRow.category),
						unit: FileProcessor.textOrNull(normalizedRow.unit),
						targetPrice: FileProcessor.parseNumber(normalizedRow.targetprice),
						quantity: FileProcessor.parseNumber(normalizedRow.quantity),
					});
				}

				// Supplier rows feed the catalog (single source for matching).
				// Client requirements keep their staging row (fonte de targetPrice/quantity).
				if (uploadType === "SUPPLIER_PRODUCTS") {
					await FileProcessor.upsertCatalogProduct(
						companyId,
						uploadId,
						validatedData as SupplierProduct,
					);
				} else {
					await prisma.uploadedProduct.create({
						data: {
							uploadId,
							originalRow: rowNumber,
							...validatedData,
						},
					});
				}

				processedProducts.push(validatedData);
				processedRows++;
			} catch (error) {
				errorRows++;
				const described = describeRowError(error, source);
				errors.push({
					row: rowNumber,
					...(described.field ? { field: described.field } : {}),
					message: described.message,
					value: described.value ?? "",
				});
			}

			rowsSincePublish++;
			if (rowsSincePublish >= 40) {
				rowsSincePublish = 0;
				try {
					await prisma.uploadHistory.update({
						where: { id: uploadId },
						data: { processedRows, errorRows },
					});
				} catch (publishError) {
					console.error("Upload progress update failed:", publishError);
				}
			}
		}

		return {
			processedRows,
			errorRows,
			errors,
			processedProducts,
		};
	}

	private static normalizeRow(
		row: Record<string, unknown>,
	): Record<string, unknown> {
		const normalized: Record<string, unknown> = {};

		for (const [key, value] of Object.entries(row)) {
			const normalizedKey = key
				.toLowerCase()
				.replace(/\s+/g, "")
				.replace(/[^a-z0-9]/g, "");

			normalized[normalizedKey] =
				typeof value === "string" ? value.trim() : value;
		}

		return normalized;
	}

	/** Empty cell → undefined. Filled but not a number → NaN, which the schema rejects. */
	private static parseNumber(value: unknown): number | undefined {
		return parseCellNumber(value);
	}

	/** Optional text cell: a numeric cell (EAN, numeric SKU) is read as its text. */
	private static textOrNull(value: unknown): string | null {
		if (value === null || value === undefined) return null;
		const text = String(value).trim();
		return text === "" ? null : text;
	}

	private static async calculatePriceChange(
		companyId: string,
		uploadType: "SUPPLIER_PRODUCTS" | "CLIENT_REQUIREMENTS",
		currentProducts: { price?: number | null; targetPrice?: number | null }[],
	): Promise<"UP" | "DOWN" | "SAME" | "FIRST_UPLOAD"> {
		// Get previous upload for this company
		const previousUpload = await prisma.uploadHistory.findFirst({
			where: {
				companyId,
				uploadType,
				status: "COMPLETED",
			},
			orderBy: { uploadedAt: "desc" },
			skip: 1, // Skip current upload
			include: {
				products: true,
			},
		});

		if (!previousUpload) {
			return "FIRST_UPLOAD";
		}

		// Calculate average prices
		const currentAvg = FileProcessor.calculateAveragePrice(currentProducts);
		const previousAvg = FileProcessor.calculateAveragePrice(
			previousUpload.products,
		);

		if (currentAvg === null || previousAvg === null) {
			return "SAME";
		}

		return priceChangeDirection(currentAvg, previousAvg);
	}

	private static calculateAveragePrice(
		products: { price?: number | null; targetPrice?: number | null }[],
	): number | null {
		return calculateAveragePriceUtil(products);
	}
}
