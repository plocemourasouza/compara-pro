import type { Prisma } from "@/generated/prisma";
import { prisma } from "@/lib/db";

/** Older PROCESSING rows are leftovers of runs that crashed. */
const RUNNING_WINDOW_MS = 10 * 60 * 1000;

export class ImportInProgressError extends Error {
	readonly status = 409;

	constructor() {
		super(
			"Já existe uma importação em andamento para este fornecedor. Aguarde e tente novamente.",
		);
		this.name = "ImportInProgressError";
	}
}

/**
 * Call after creating this run's history row: of two runs started together, at
 * least the second to check sees the other (both may be refused, never both let
 * through).
 */
export async function assertNoOtherRunningImport(
	companyId: string,
	uploadId: string,
): Promise<void> {
	const other = await prisma.uploadHistory.findFirst({
		where: {
			companyId,
			uploadType: "SUPPLIER_PRODUCTS",
			status: "PROCESSING",
			id: { not: uploadId },
			uploadedAt: { gte: new Date(Date.now() - RUNNING_WINDOW_MS) },
		},
		select: { id: true },
	});
	if (other) throw new ImportInProgressError();
}

/** Held until the transaction ends. Refuses instead of queueing behind it. */
export async function lockSupplierImport(
	tx: Prisma.TransactionClient,
	companyId: string,
): Promise<void> {
	const rows = await tx.$queryRaw<{ locked: boolean }[]>`
		SELECT pg_try_advisory_xact_lock(hashtext(${`catalog-link:${companyId}`})) AS locked
	`;
	if (rows[0]?.locked !== true) throw new ImportInProgressError();
}

/** Never throws: the error that stopped the import is the one to report. */
export async function markUploadFailed(uploadId: string): Promise<void> {
	try {
		await prisma.uploadHistory.update({
			where: { id: uploadId },
			data: { status: "FAILED", processedAt: new Date() },
		});
	} catch (error) {
		console.error("Could not mark the upload as failed:", error);
	}
}
