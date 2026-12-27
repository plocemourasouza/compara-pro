import { describe, expect, it } from "vitest";
import {
	preOrderReadScopeWhere,
	preOrderScopeWhere,
	representativeOwnsPreOrder,
	representativeReadsPreOrder,
	representedCarteira,
} from "./pre-order-scope";

describe("preOrderScopeWhere", () => {
	it("ADMIN vê todos (where vazio)", () => {
		expect(
			preOrderScopeWhere({ clientId: "c1", supplierIds: ["s1"] }, "ADMIN"),
		).toEqual({});
	});

	it("CLIENT escopa pela própria empresa", () => {
		expect(preOrderScopeWhere({ clientId: "c1" }, "CLIENT")).toEqual({
			clientId: "c1",
		});
	});

	it("REPRESENTATIVE escopa pela agência dona do Pedido e pelos fornecedores representados", () => {
		expect(
			preOrderScopeWhere(
				{ representativeId: "agencia-1", supplierIds: ["alfa", "beta"] },
				"REPRESENTATIVE",
			),
		).toEqual({
			representativeId: "agencia-1",
			supplierId: { in: ["alfa", "beta"] },
		});
	});

	it("REPRESENTATIVE sem fornecedores não vê nada (in vazio)", () => {
		expect(
			preOrderScopeWhere(
				{ representativeId: "agencia-1", supplierIds: [] },
				"REPRESENTATIVE",
			),
		).toEqual({ representativeId: "agencia-1", supplierId: { in: [] } });
	});

	it("REPRESENTATIVE sem agência cai para representativeId vazio (não vaza outros)", () => {
		expect(
			preOrderScopeWhere({ supplierIds: ["alfa"] }, "REPRESENTATIVE"),
		).toEqual({ representativeId: "", supplierId: { in: ["alfa"] } });
	});

	it("CLIENT sem empresa cai para clientId vazio (não vaza outros)", () => {
		expect(preOrderScopeWhere({ clientId: null }, "CLIENT")).toEqual({
			clientId: "",
		});
	});
});

describe("representativeOwnsPreOrder", () => {
	const pedido = { representativeId: "agencia-1", supplierId: "alfa" };

	it("aceita a agência dona do Pedido que ainda representa o fornecedor", () => {
		expect(
			representativeOwnsPreOrder(
				{ representativeId: "agencia-1", supplierIds: ["alfa"] },
				pedido,
			),
		).toBe(true);
	});

	it("recusa outra agência que representa o mesmo fornecedor", () => {
		expect(
			representativeOwnsPreOrder(
				{ representativeId: "agencia-2", supplierIds: ["alfa"] },
				pedido,
			),
		).toBe(false);
	});

	it("recusa a agência dona que deixou de representar o fornecedor", () => {
		expect(
			representativeOwnsPreOrder(
				{ representativeId: "agencia-1", supplierIds: ["beta"] },
				pedido,
			),
		).toBe(false);
	});

	it("recusa usuário sem agência", () => {
		expect(
			representativeOwnsPreOrder(
				{ representativeId: null, supplierIds: ["alfa"] },
				pedido,
			),
		).toBe(false);
	});
});

describe("escopo de leitura (histórico)", () => {
	const pedido = { representativeId: "agencia-1", supplierId: "alfa" };

	it("REPRESENTATIVE lê todo Pedido da própria agência, sem exigir vínculo atual", () => {
		expect(
			preOrderReadScopeWhere(
				{ representativeId: "agencia-1", supplierIds: [] },
				"REPRESENTATIVE",
			),
		).toEqual({ representativeId: "agencia-1" });
		const scope = { representativeId: "agencia-1", supplierIds: [] };
		expect(representativeReadsPreOrder(scope, pedido)).toBe(true);
		// Ler não é responder.
		expect(representativeOwnsPreOrder(scope, pedido)).toBe(false);
	});

	it("outra agência, ou usuário sem agência, não lê", () => {
		expect(
			representativeReadsPreOrder(
				{ representativeId: "agencia-2", supplierIds: ["alfa"] },
				pedido,
			),
		).toBe(false);
		expect(representativeReadsPreOrder({}, pedido)).toBe(false);
		expect(preOrderReadScopeWhere({}, "REPRESENTATIVE")).toEqual({
			representativeId: "",
		});
	});

	it("CLIENT e ADMIN mantêm o mesmo recorte", () => {
		expect(preOrderReadScopeWhere({ clientId: "c1" }, "CLIENT")).toEqual({
			clientId: "c1",
		});
		expect(preOrderReadScopeWhere({}, "ADMIN")).toEqual({});
		expect(preOrderScopeWhere({}, "ADMIN")).toEqual({});
	});
});

describe("representedCarteira", () => {
	it("só mantém linhas cuja agência ainda representa aquele fornecedor", () => {
		const rows = [
			{ supplierCompanyId: "alfa", representativeCompanyId: "a1" },
			{ supplierCompanyId: "beta", representativeCompanyId: "a1" },
		];
		expect(
			representedCarteira(rows, [
				{ supplierCompanyId: "alfa", representativeCompanyId: "a1" },
				// outra agência representa beta: não revalida a linha da a1
				{ supplierCompanyId: "beta", representativeCompanyId: "a2" },
			]),
		).toEqual([rows[0]]);
	});
});
