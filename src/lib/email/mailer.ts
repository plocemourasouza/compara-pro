import { Resend } from "resend";

const FROM = process.env.FROM_EMAIL || "Compara Pró <onboarding@resend.dev>";

/** Email is opt-in: enabled only when RESEND_API_KEY is set. */
export function isEmailEnabled(): boolean {
	return Boolean(process.env.RESEND_API_KEY);
}

/** Longest a caller waits for Resend; the SDK has no timeout of its own. */
const SEND_TIMEOUT_MS = 5_000;

function getClient(): Resend | null {
	const key = process.env.RESEND_API_KEY;
	return key ? new Resend(key) : null;
}

function escapeHtml(value: string): string {
	const map: Record<string, string> = {
		"&": "&amp;",
		"<": "&lt;",
		">": "&gt;",
		'"': "&quot;",
	};
	return value.replace(/[&<>"]/g, (c) => map[c] ?? c);
}

function renderEmail(title: string, message: string): string {
	return `<div style="font-family:system-ui,-apple-system,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#192b49;background:#f7f8fc">
  <h2 style="color:#245bcf;margin:0 0 16px">Compara Pró</h2>
  <h3 style="margin:0 0 8px;font-size:16px">${escapeHtml(title)}</h3>
  <p style="line-height:1.5;color:#657187;margin:0">${escapeHtml(message)}</p>
  <hr style="border:none;border-top:1px solid #dce2ec;margin:24px 0">
  <p style="font-size:12px;color:#657187;margin:0">Você recebeu este e-mail porque tem uma conta no Compara Pró.</p>
</div>`;
}

/**
 * Best-effort transactional email. No-op when email is disabled (no API key) and
 * never throws — the in-app notification remains the source of truth. Resolves
 * to `false` only when the provider itself failed (timeout, network, 429, 5xx),
 * so a batch can stop insisting; a rejected message is not such a failure.
 */
export async function sendNotificationEmail(params: {
	to: string[];
	subject: string;
	message: string;
}): Promise<false | undefined> {
	const client = getClient();
	const recipients = params.to.filter(Boolean);
	if (!client || recipients.length === 0) {
		return;
	}
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		const timeout = new Promise<"timeout">((resolve) => {
			timer = setTimeout(resolve, SEND_TIMEOUT_MS, "timeout");
		});
		const result = await Promise.race([
			client.emails.send({
				from: FROM,
				to: recipients,
				subject: params.subject,
				html: renderEmail(params.subject, params.message),
			}),
			timeout,
		]);
		// Resend reports API and network failures in `error`, without throwing.
		// Its message may quote an address, so only the name and status are logged.
		if (result === "timeout") {
			console.error("Email send failed:", `timeout after ${SEND_TIMEOUT_MS}ms`);
			return false;
		}
		if (result.error) {
			const { name, statusCode } = result.error;
			console.error("Email send failed:", `${name} (${statusCode})`);
			if (statusCode === null || statusCode === 429 || statusCode >= 500) {
				return false;
			}
		}
	} catch (error) {
		console.error(
			"Email send failed:",
			error instanceof Error ? error.name : "unknown",
		);
		return false;
	} finally {
		clearTimeout(timer);
	}
	return undefined;
}
