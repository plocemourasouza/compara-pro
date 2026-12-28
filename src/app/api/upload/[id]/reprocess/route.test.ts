import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeUser } from "@/test/auth-mock";
import { prismaMock, resetPrismaMock } from "@/test/prisma-mock";

vi.mock("@/lib/db", () => ({ prisma: prismaMock }));
vi.mock("@/lib/auth-server", () => ({ getCurrentUser: vi.fn() }));

const { getCurrentUser } = await import("@/lib/auth-server");
const { POST } = await import("./route");

const post = () =>
	POST(new NextRequest("http://localhost/", { method: "POST" }), {
		params: Promise.resolve({ id: "up-1" }),
	});

describe("POST /api/upload/[id]/reprocess — link imports", () => {
	beforeEach(() => {
		resetPrismaMock();
		vi.mocked(getCurrentUser).mockResolvedValue(fakeUser("ADMIN") as never);
	});

	it.each(["FAILED", "COMPLETED"])(
		"400 and changes nothing for a %s link import",
		async (status) => {
			prismaMock.uploadHistory.findUnique.mockResolvedValue({
				id: "up-1",
				companyId: "s1",
				status,
				sourceUrl: "https://blobs.isthmus.api.br/marketingcatalogo/a.html",
			} as never);

			const res = await post();

			expect(res.status).toBe(400);
			expect(await res.json()).toEqual({
				error:
					"Importações por link não podem ser reprocessadas. Importe o link novamente.",
			});
			expect(prismaMock.uploadHistory.update).not.toHaveBeenCalled();
		},
	);
});
