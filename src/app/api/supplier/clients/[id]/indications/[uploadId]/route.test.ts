import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeUser } from "@/test/auth-mock";
import { prismaMock, resetPrismaMock } from "@/test/prisma-mock";

vi.mock("@/lib/db", () => ({ prisma: prismaMock }));
vi.mock("@/lib/auth-server", () => ({
	requireAuth: vi.fn(),
	AuthError: class AuthError extends Error {
		status: number;
		constructor(message: string, status: number) {
			super(message);
			this.status = status;
		}
	},
}));
vi.mock("@/lib/services/optimized-product-matcher", () => ({
	OptimizedProductMatcher: {
		getSupplierIndications: vi.fn(async () => ({ items: [] })),
	},
}));

const { requireAuth } = await import("@/lib/auth-server");
const { OptimizedProductMatcher } = await import(
	"@/lib/services/optimized-product-matcher"
);
const { GET } = await import("./route");

const row = {
	id: "row-x",
	supplierCompanyId: "sup-1",
	clientCompanyId: "client-1",
	representativeCompanyId: "agency-x",
	supplier: { id: "sup-1", name: "Fornecedor" },
};

type RowWhere = {
	supplierCompanyId?: string | { in: string[] };
	clientCompanyId?: string;
	representativeCompanyId?: string;
};

/** Aplica o `where` à única linha de carteira, como o banco faria. */
function matching(where: RowWhere) {
	const supplier = where.supplierCompanyId;
	const ok =
		(supplier === undefined ||
			(typeof supplier === "string"
				? supplier === row.supplierCompanyId
				: supplier.in.includes(row.supplierCompanyId))) &&
		(where.clientCompanyId ?? row.clientCompanyId) === row.clientCompanyId &&
		(where.representativeCompanyId ?? row.representativeCompanyId) ===
			row.representativeCompanyId;
	return ok ? [row] : [];
}

const owner = fakeUser("REPRESENTATIVE", "agency-x");
const otherAgency = fakeUser("REPRESENTATIVE", "agency-y");
const admin = fakeUser("ADMIN");

/** Fornecedores que a agência do usuário representa hoje. */
function represents(...supplierIds: string[]) {
	prismaMock.representativeSupplier.findMany.mockResolvedValue(
		supplierIds.map((supplierCompanyId) => ({ supplierCompanyId })) as never,
	);
}

function get(query: string) {
	return GET(new Request(`http://localhost/x${query}`), {
		params: Promise.resolve({ id: "client-1", uploadId: "up-1" }),
	});
}

describe("GET indicações — a linha é da agência que a possui", () => {
	beforeEach(() => {
		resetPrismaMock();
		vi.mocked(OptimizedProductMatcher.getSupplierIndications).mockClear();
		represents("sup-1");
		prismaMock.supplierClient.findFirst.mockImplementation(((args: {
			where: RowWhere;
		}) => Promise.resolve(matching(args.where)[0] ?? null)) as never);
		prismaMock.supplierClient.findUnique.mockResolvedValue(row as never);
		prismaMock.uploadHistory.findFirst.mockResolvedValue({
			id: "up-1",
			fileName: "lista.xlsx",
			status: "COMPLETED",
		} as never);
	});

	it.each([
		["sem fornecedor informado", ""],
		["com o fornecedor informado", "?supplierCompanyId=sup-1"],
	])("%s: outra agência recebe 404; dona e admin, 200", async (_n, query) => {
		vi.mocked(requireAuth).mockResolvedValue(otherAgency as never);
		expect((await get(query)).status).toBe(404);
		expect(prismaMock.uploadHistory.findFirst).not.toHaveBeenCalled();
		expect(
			OptimizedProductMatcher.getSupplierIndications,
		).not.toHaveBeenCalled();

		vi.mocked(requireAuth).mockResolvedValue(owner as never);
		expect((await get(query)).status).toBe(200);

		vi.mocked(requireAuth).mockResolvedValue(admin as never);
		expect((await get(query)).status).toBe(200);
	});
});
