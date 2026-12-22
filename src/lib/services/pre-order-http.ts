import { NextResponse } from "next/server";
import { AuthError } from "@/lib/auth-server";
import { ForbiddenError, InvalidResponseError } from "./pre-order-lifecycle";
import { PreOrderCreateError, TransitionError } from "./pre-order-rules";

/**
 * Maps lifecycle/auth errors to HTTP responses with generic messages.
 * Unknown errors are logged server-side (action only, no PII) and become 500.
 */
export function lifecycleErrorResponse(error: unknown, action: string) {
	if (error instanceof AuthError) {
		return NextResponse.json(
			{ error: error.message },
			{ status: error.status },
		);
	}
	if (error instanceof ForbiddenError) {
		return NextResponse.json({ error: "Acesso negado" }, { status: 403 });
	}
	if (
		error instanceof InvalidResponseError ||
		error instanceof PreOrderCreateError
	) {
		return NextResponse.json({ error: error.message }, { status: 400 });
	}
	if (error instanceof TransitionError) {
		return NextResponse.json(
			{ error: "O pedido não está mais em análise" },
			{ status: 409 },
		);
	}
	console.error(`${action} error:`, error);
	return NextResponse.json(
		{ error: "Erro interno do servidor" },
		{ status: 500 },
	);
}
