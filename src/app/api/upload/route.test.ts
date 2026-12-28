import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeUser } from "@/test/auth-mock";
import { prismaMock, resetPrismaMock } from "@/test/prisma-mock";

vi.mock("@/lib/db", () => ({ prisma: prismaMock }));
vi.mock("@/lib/auth-server", () => ({
	AuthError: class AuthError extends Error {},
	requireAuth: vi.fn(),
}));

const { requireAuth } = await import("@/lib/auth-server");
const { POST } = await import("./route");

function upload() {
	const body = new FormData();
	body.set(
		"file",
		new File(["name,price\nCafe,10\n"], "lista.csv", { type: "text/csv" }),
	);
	body.set("uploadType", "SUPPLIER_PRODUCTS");
	body.set("supplierCompanyId", "s1");
	return new NextRequest("http://localhost/api/upload", {
		method: "POST",
		body,
	});
}

describe("POST /api/upload — busy supplier", () => {
	beforeEach(() => {
		resetPrismaMock();
		vi.spyOn(console, "error").mockImplementation(() => {});
		vi.mocked(requireAuth).mockResolvedValue(
			fakeUser("REPRESENTATIVE", "agency-1") as never,
		);
		prismaMock.representativeSupplier.findMany.mockResolvedValue([
			{ supplierCompanyId: "s1" },
		] as never);
		prismaMock.uploadHistory.create.mockResolvedValue({ id: "up-1" } as never);
	});

	it("409 while another import of the supplier is running", async () => {
		prismaMock.uploadHistory.findFirst.mockResolvedValue({
			id: "other",
		} as never);

		const res = await POST(upload());

		expect(res.status).toBe(409);
		expect(await res.json()).toEqual({
			error:
				"Já existe uma importação em andamento para este fornecedor. Aguarde e tente novamente.",
		});
		expect(prismaMock.product.updateMany).not.toHaveBeenCalled();
	});
});
