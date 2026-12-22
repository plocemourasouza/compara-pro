import type { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppError, ErrorFactory } from "@/lib/errors";
import { fakeUser } from "@/test/auth-mock";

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
		getOrCreateCurrentComparison: vi.fn(),
		createComparison: vi.fn(),
	},
}));

const { requireAuth, AuthError } = await import("@/lib/auth-server");
const { OptimizedProductMatcher } = await import(
	"@/lib/services/optimized-product-matcher"
);
const { POST } = await import("./route");

const PRISMA_MESSAGE =
	"\nInvalid `prisma.comparison.findFirst()` invocation:\n\nCan't reach database server at `db.internal:5432`";

function post(body: unknown) {
	return POST({ json: async () => body } as unknown as NextRequest);
}

describe("POST /api/comparison/create", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.spyOn(console, "error").mockImplementation(() => {});
		vi.mocked(requireAuth).mockResolvedValue(
			fakeUser("CLIENT", "client-1") as never,
		);
	});

	it("erro inesperado no caminho de reuso vira 500 genérico, sem a mensagem interna", async () => {
		vi.mocked(
			OptimizedProductMatcher.getOrCreateCurrentComparison,
		).mockRejectedValue(new Error(PRISMA_MESSAGE));

		const res = await post({ uploadId: "up-1", reuse: true });
		const body = await res.json();

		expect(res.status).toBe(500);
		expect(body).toEqual({ error: "Erro interno do servidor" });
		expect(JSON.stringify(body)).not.toContain("prisma");
	});

	it("erro inesperado ao criar também vira 500 genérico", async () => {
		vi.mocked(OptimizedProductMatcher.createComparison).mockRejectedValue(
			new TypeError("Cannot read properties of undefined (reading 'id')"),
		);

		const res = await post({ uploadId: "up-1" });

		expect(res.status).toBe(500);
		expect(await res.json()).toEqual({ error: "Erro interno do servidor" });
	});

	it("erro de negócio (AppError) devolve a própria mensagem e o próprio status", async () => {
		const appError = ErrorFactory.business.matchingFailed("lista sem itens");
		vi.mocked(OptimizedProductMatcher.createComparison).mockRejectedValue(
			appError,
		);

		const res = await post({ uploadId: "up-1" });

		expect(res.status).toBe(422);
		expect(await res.json()).toEqual({ error: appError.message });
	});

	it("AppError de servidor (5xx) não expõe a mensagem", async () => {
		const { code } = ErrorFactory.business.matchingFailed("x");
		vi.mocked(OptimizedProductMatcher.createComparison).mockRejectedValue(
			new AppError(code, "tabela comparisons indisponível", 500),
		);

		const res = await post({ uploadId: "up-1" });

		expect(res.status).toBe(500);
		expect(await res.json()).toEqual({ error: "Erro interno do servidor" });
	});

	it("AuthError mantém o status de autenticação (caso negativo)", async () => {
		vi.mocked(requireAuth).mockRejectedValue(
			new AuthError("Acesso negado", 403),
		);

		const res = await post({ uploadId: "up-1" });

		expect(res.status).toBe(403);
		expect(await res.json()).toEqual({ error: "Acesso negado" });
		expect(OptimizedProductMatcher.createComparison).not.toHaveBeenCalled();
	});

	it("corpo que não é JSON válido é erro do cliente: 400, sem log de erro de servidor", async () => {
		const res = await POST({
			json: async () => {
				throw new SyntaxError("Unexpected end of JSON input");
			},
		} as unknown as NextRequest);

		expect(res.status).toBe(400);
		expect(await res.json()).toMatchObject({ error: "Dados inválidos" });
		expect(console.error).not.toHaveBeenCalled();
		expect(OptimizedProductMatcher.createComparison).not.toHaveBeenCalled();
	});

	it("caminho feliz devolve o id da comparação reutilizada", async () => {
		vi.mocked(
			OptimizedProductMatcher.getOrCreateCurrentComparison,
		).mockResolvedValue({ comparisonId: "cmp-1", reused: true });

		const res = await post({ uploadId: "up-1", reuse: true });

		expect(res.status).toBe(200);
		expect(await res.json()).toMatchObject({
			success: true,
			comparisonId: "cmp-1",
			reused: true,
		});
		expect(
			OptimizedProductMatcher.getOrCreateCurrentComparison,
		).toHaveBeenCalledWith("up-1", "client-1");
	});
});
