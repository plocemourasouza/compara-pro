import { afterEach, describe, expect, it, vi } from "vitest";
import { isEmailEnabled, sendNotificationEmail } from "./mailer";

const send = vi.hoisted(() => vi.fn());
vi.mock("resend", () => ({
	Resend: class {
		emails = { send };
	},
}));

describe("mailer", () => {
	afterEach(() => {
		delete process.env.RESEND_API_KEY;
	});

	it("is disabled without RESEND_API_KEY", () => {
		delete process.env.RESEND_API_KEY;
		expect(isEmailEnabled()).toBe(false);
	});

	it("is enabled with RESEND_API_KEY", () => {
		process.env.RESEND_API_KEY = "re_test_key";
		expect(isEmailEnabled()).toBe(true);
	});

	it("no-ops (no throw) when disabled", async () => {
		delete process.env.RESEND_API_KEY;
		await expect(
			sendNotificationEmail({ to: ["a@b.com"], subject: "x", message: "y" }),
		).resolves.toBeUndefined();
	});

	it("no-ops (no throw) with no recipients", async () => {
		process.env.RESEND_API_KEY = "re_test_key";
		await expect(
			sendNotificationEmail({ to: [], subject: "x", message: "y" }),
		).resolves.toBeUndefined();
	});
});

describe("mailer send", () => {
	const mail = { to: ["buyer@test.dev"], subject: "Assunto", message: "Corpo" };

	afterEach(() => {
		delete process.env.RESEND_API_KEY;
		send.mockReset();
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	function enable() {
		process.env.RESEND_API_KEY = "re_test_key";
		return vi.spyOn(console, "error").mockImplementation(() => {});
	}

	it("gives up on a send that never answers, without throwing", async () => {
		const log = enable();
		vi.useFakeTimers();
		send.mockReturnValue(new Promise(() => {}));
		let settled = false;
		void sendNotificationEmail(mail).then(() => {
			settled = true;
		});

		await vi.advanceTimersByTimeAsync(4_999);
		expect(settled).toBe(false);
		await vi.advanceTimersByTimeAsync(1);

		expect(settled).toBe(true);
		expect(log).toHaveBeenCalledWith(
			"Email send failed:",
			"timeout after 5000ms",
		);
	});

	it("logs a returned { error } as a failure, without PII", async () => {
		const log = enable();
		send.mockResolvedValue({
			data: null,
			error: {
				name: "validation_error",
				statusCode: 422,
				message: "Invalid `to`: buyer@test.dev",
			},
		});

		await expect(sendNotificationEmail(mail)).resolves.toBeUndefined();

		expect(log).toHaveBeenCalledWith(
			"Email send failed:",
			"validation_error (422)",
		);
		expect(JSON.stringify(log.mock.calls)).not.toContain("buyer@test.dev");
	});

	it("reports a timeout as a provider failure", async () => {
		enable();
		vi.useFakeTimers();
		send.mockReturnValue(new Promise(() => {}));
		const sent = sendNotificationEmail(mail);
		await vi.advanceTimersByTimeAsync(5_000);
		await expect(sent).resolves.toBe(false);
	});

	it.each([null, 429, 500, 503])(
		"reports a returned error with status %s as a provider failure",
		async (statusCode) => {
			enable();
			send.mockResolvedValue({
				data: null,
				error: { name: "application_error", statusCode, message: "x" },
			});
			await expect(sendNotificationEmail(mail)).resolves.toBe(false);
		},
	);

	it("reports a thrown send as a provider failure", async () => {
		enable();
		send.mockRejectedValue(new Error("boom"));
		await expect(sendNotificationEmail(mail)).resolves.toBe(false);
	});

	it("logs nothing on success and clears its timer", async () => {
		const log = enable();
		vi.useFakeTimers();
		send.mockResolvedValue({ data: { id: "1" }, error: null });

		await sendNotificationEmail(mail);

		expect(log).not.toHaveBeenCalled();
		expect(vi.getTimerCount()).toBe(0);
	});
});
