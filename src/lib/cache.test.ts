import { describe, expect, it, vi } from "vitest";
import { LRUCache } from "./cache";

const KB = 1 / 1024; // maxSize is expressed in MB

/**
 * The eviction loop is synchronous: without a guard, a regression would hang
 * the worker instead of failing. Bounding evictLRU turns the hang into a
 * failure with a readable message.
 */
function failOnRunawayEviction<T>(cache: LRUCache<T>) {
	const internals = cache as unknown as { evictLRU: () => void };
	const original = internals.evictLRU.bind(cache);
	let calls = 0;
	internals.evictLRU = vi.fn(() => {
		calls += 1;
		if (calls > 1000) {
			throw new Error("LRUCache.set eviction loop did not terminate");
		}
		original();
	});
}

describe("LRUCache.set", () => {
	it("termina e não guarda um valor maior que o orçamento do cache", () => {
		const cache = new LRUCache<string>({
			ttl: 60_000,
			maxSize: KB,
			maxItems: 10,
		});
		failOnRunawayEviction(cache);

		cache.set("big", "x".repeat(5 * 1024));

		expect(cache.has("big")).toBe(false);
		expect(cache.get("big")).toBeUndefined();
		expect(cache.getStats()).toMatchObject({ size: 0, itemCount: 0 });
	});

	it("um valor grande demais não despeja as entradas que já estavam no cache", () => {
		const cache = new LRUCache<string>({
			ttl: 60_000,
			maxSize: KB,
			maxItems: 10,
		});
		failOnRunawayEviction(cache);
		cache.set("tenant-a", "a".repeat(100));
		cache.set("tenant-b", "b".repeat(100));

		cache.set("big", "x".repeat(5 * 1024));

		expect(cache.get("tenant-a")).toBe("a".repeat(100));
		expect(cache.get("tenant-b")).toBe("b".repeat(100));
		expect(cache.has("big")).toBe(false);
		expect(cache.getStats().evictions).toBe(0);
	});

	it("ao recusar um valor grande demais, não continua servindo o valor antigo da chave", () => {
		const cache = new LRUCache<string>({
			ttl: 60_000,
			maxSize: KB,
			maxItems: 10,
		});
		failOnRunawayEviction(cache);
		cache.set("cmp", "old");

		cache.set("cmp", "x".repeat(5 * 1024));

		expect(cache.get("cmp")).toBeUndefined();
		expect(cache.getStats()).toMatchObject({ size: 0, itemCount: 0 });
	});

	it("continua despejando o menos usado quando o valor cabe no orçamento", () => {
		const cache = new LRUCache<string>({
			ttl: 60_000,
			maxSize: KB,
			maxItems: 10,
		});
		failOnRunawayEviction(cache);
		cache.set("old", "a".repeat(600));

		cache.set("new", "b".repeat(600));

		expect(cache.has("old")).toBe(false);
		expect(cache.get("new")).toBe("b".repeat(600));
	});
});
