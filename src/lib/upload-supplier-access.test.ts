import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeUser } from "@/test/auth-mock";
import { prismaMock, resetPrismaMock } from "@/test/prisma-mock";

vi.mock("@/lib/db", () => ({ prisma: prismaMock }));

const { assertCanUploadForSupplier } = await import("./upload-supplier-access");

describe("assertCanUploadForSupplier", () => {
	beforeEach(() => resetPrismaMock());

	it("requires a supplier", async () => {
		await expect(
			assertCanUploadForSupplier(fakeUser("ADMIN"), null),
		).rejects.toMatchObject({
			status: 403,
			message: "Selecione um fornecedor",
		});
	});

	it("agency: only suppliers it represents", async () => {
		prismaMock.representativeSupplier.findMany.mockResolvedValue([
			{ supplierCompanyId: "s1" },
		] as never);
		const agency = fakeUser("REPRESENTATIVE", "agency-1");

		await expect(assertCanUploadForSupplier(agency, "s1")).resolves.toBe("s1");
		await expect(
			assertCanUploadForSupplier(agency, "s2"),
		).rejects.toMatchObject({
			status: 403,
			message: "Selecione um fornecedor que você representa",
		});
	});

	it("admin: only an existing, non-deleted supplier company", async () => {
		prismaMock.company.findFirst.mockResolvedValueOnce({ id: "s1" } as never);
		await expect(
			assertCanUploadForSupplier(fakeUser("ADMIN"), "s1"),
		).resolves.toBe("s1");
		expect(prismaMock.company.findFirst).toHaveBeenCalledWith({
			where: { id: "s1", type: "SUPPLIER", deletedAt: null },
			select: { id: true },
		});

		prismaMock.company.findFirst.mockResolvedValueOnce(null);
		await expect(
			assertCanUploadForSupplier(fakeUser("ADMIN"), "x"),
		).rejects.toMatchObject({ status: 403, message: "Fornecedor inválido" });
	});

	it("any other area is refused", async () => {
		await expect(
			assertCanUploadForSupplier(fakeUser("CLIENT", "c1"), "c1"),
		).rejects.toMatchObject({ status: 403 });
	});
});
