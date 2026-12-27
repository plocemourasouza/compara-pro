import { beforeEach, describe, expect, it, vi } from "vitest";

const findMany = vi.fn();
const repFindFirst = vi.fn();
const scFindFirst = vi.fn();
const scFindMany = vi.fn();
vi.mock("@/lib/db", () => ({
	prisma: {
		representativeSupplier: {
			findMany: (...a: unknown[]) => findMany(...a),
			findFirst: (...a: unknown[]) => repFindFirst(...a),
		},
		supplierClient: {
			findFirst: (...a: unknown[]) => scFindFirst(...a),
			findMany: (...a: unknown[]) => scFindMany(...a),
		},
	},
}));

import {
	canRevealCnpj,
	getCarteiraSupplierIds,
	getRepresentedSupplierIds,
	ownsUploadCompany,
	scopedCompanyFilter,
} from "./auth-scope";

describe("getRepresentedSupplierIds (agency-level)", () => {
	beforeEach(() => findMany.mockReset());

	it("mapeia os supplierCompanyId dos vínculos da agência", async () => {
		findMany.mockResolvedValue([
			{ supplierCompanyId: "alfa" },
			{ supplierCompanyId: "beta" },
		]);
		const ids = await getRepresentedSupplierIds({
			id: "u1",
			area: "REPRESENTATIVE",
			company: { id: "agency1" },
		});
		expect(ids).toEqual(["alfa", "beta"]);
		expect(findMany).toHaveBeenCalledWith({
			where: { representativeCompanyId: "agency1" },
			select: { supplierCompanyId: true },
		});
	});

	it("sem agência (company) → [] e não consulta", async () => {
		const ids = await getRepresentedSupplierIds({
			id: "u1",
			area: "REPRESENTATIVE",
		});
		expect(ids).toEqual([]);
		expect(findMany).not.toHaveBeenCalled();
	});

	it("agência sem fornecedores → []", async () => {
		findMany.mockResolvedValue([]);
		const ids = await getRepresentedSupplierIds({
			id: "u1",
			area: "REPRESENTATIVE",
			company: { id: "agency1" },
		});
		expect(ids).toEqual([]);
	});
});

describe("scopedCompanyFilter", () => {
	beforeEach(() => findMany.mockReset());

	it("ADMIN → undefined (sem filtro)", async () => {
		const f = await scopedCompanyFilter({ id: "admin", area: "ADMIN" });
		expect(f).toBeUndefined();
		expect(findMany).not.toHaveBeenCalled();
	});

	it("representante → { in: ids } da agência", async () => {
		findMany.mockResolvedValue([{ supplierCompanyId: "alfa" }]);
		const f = await scopedCompanyFilter({
			id: "u1",
			area: "REPRESENTATIVE",
			company: { id: "agency1" },
		});
		expect(f).toEqual({ in: ["alfa"] });
	});

	it("representante sem fornecedores → { in: [] } (não vê nada)", async () => {
		findMany.mockResolvedValue([]);
		const f = await scopedCompanyFilter({
			id: "u1",
			area: "REPRESENTATIVE",
			company: { id: "agency1" },
		});
		expect(f).toEqual({ in: [] });
	});
});

describe("ownsUploadCompany", () => {
	const rep = {
		id: "u1",
		area: "REPRESENTATIVE",
		company: { id: "agency1" },
	};

	it("deixa o representante abrir a lista de um fornecedor da carteira", () => {
		expect(ownsUploadCompany(rep, "alfa", ["alfa", "beta"])).toBe(true);
	});

	it("recusa a lista de um fornecedor fora da carteira", () => {
		expect(ownsUploadCompany(rep, "estranha", ["alfa"])).toBe(false);
	});

	it("deixa o admin abrir qualquer lista", () => {
		expect(ownsUploadCompany({ id: "admin", area: "ADMIN" }, "alfa", [])).toBe(
			true,
		);
	});

	it("deixa o comprador abrir só a lista da própria empresa", () => {
		const client = { id: "u2", area: "CLIENT", company: { id: "loja" } };
		expect(ownsUploadCompany(client, "loja", ["alfa"])).toBe(true);
		expect(ownsUploadCompany(client, "alfa", ["alfa"])).toBe(false);
	});
});

describe("canRevealCnpj (revelação por vínculo)", () => {
	beforeEach(() => {
		findMany.mockReset();
		repFindFirst.mockReset();
		scFindFirst.mockReset();
	});

	it("ADMIN revela qualquer empresa, sem consultar vínculo", async () => {
		const ok = await canRevealCnpj({ id: "admin", area: "ADMIN" }, "x");
		expect(ok).toBe(true);
		expect(repFindFirst).not.toHaveBeenCalled();
		expect(scFindFirst).not.toHaveBeenCalled();
	});

	it("não-admin sem empresa → false, sem consultar", async () => {
		const ok = await canRevealCnpj({ id: "u1", area: "REPRESENTATIVE" }, "x");
		expect(ok).toBe(false);
		expect(repFindFirst).not.toHaveBeenCalled();
	});

	it("representante revela fornecedor que representa", async () => {
		repFindFirst.mockResolvedValue({ supplierCompanyId: "alfa" });
		const ok = await canRevealCnpj(
			{ id: "u1", area: "REPRESENTATIVE", company: { id: "agency1" } },
			"alfa",
		);
		expect(ok).toBe(true);
		expect(repFindFirst).toHaveBeenCalledWith({
			where: {
				representativeCompanyId: "agency1",
				supplierCompanyId: "alfa",
			},
			select: { representativeCompanyId: true },
		});
		expect(scFindFirst).not.toHaveBeenCalled();
	});

	it("representante revela cliente da carteira (vínculo via fornecedor representado)", async () => {
		repFindFirst.mockResolvedValue(null);
		findMany.mockResolvedValue([{ supplierCompanyId: "alfa" }]);
		scFindFirst.mockResolvedValue({ id: "link1" });
		const ok = await canRevealCnpj(
			{ id: "u1", area: "REPRESENTATIVE", company: { id: "agency1" } },
			"cliente1",
		);
		expect(ok).toBe(true);
		expect(scFindFirst).toHaveBeenCalledWith({
			where: {
				supplierCompanyId: { in: ["alfa"] },
				clientCompanyId: "cliente1",
				representativeCompanyId: "agency1",
			},
			select: { id: true },
		});
	});

	it("representante NÃO revela empresa sem vínculo", async () => {
		repFindFirst.mockResolvedValue(null);
		findMany.mockResolvedValue([{ supplierCompanyId: "alfa" }]);
		scFindFirst.mockResolvedValue(null);
		const ok = await canRevealCnpj(
			{ id: "u1", area: "REPRESENTATIVE", company: { id: "agency1" } },
			"estranha",
		);
		expect(ok).toBe(false);
	});

	/** Fake da carteira: a linha de "cliente1" pertence à agency1. */
	function arrangeCarteiraDaAgency1(representedByCaller: string[]) {
		repFindFirst.mockResolvedValue(null);
		findMany.mockResolvedValue(
			representedByCaller.map((supplierCompanyId) => ({ supplierCompanyId })),
		);
		scFindFirst.mockImplementation(
			async ({ where }: { where: { representativeCompanyId?: string } }) =>
				where.representativeCompanyId === undefined ||
				where.representativeCompanyId === "agency1"
					? { id: "link1" }
					: null,
		);
	}

	const reveal = (agencyId: string) =>
		canRevealCnpj(
			{ id: "u1", area: "REPRESENTATIVE", company: { id: agencyId } },
			"cliente1",
		);

	it("agência dona da linha revela o cliente", async () => {
		arrangeCarteiraDaAgency1(["alfa"]);
		expect(await reveal("agency1")).toBe(true);
	});

	it("outra agência do mesmo fornecedor NÃO revela cliente de linha alheia", async () => {
		arrangeCarteiraDaAgency1(["alfa"]);
		expect(await reveal("agency2")).toBe(false);
	});

	it("dona da linha sem vínculo atual NÃO revela o cliente", async () => {
		arrangeCarteiraDaAgency1([]);
		expect(await reveal("agency1")).toBe(false);
	});

	it("cliente revela fornecedor vinculado", async () => {
		scFindFirst.mockResolvedValue({ id: "link1" });
		const ok = await canRevealCnpj(
			{ id: "u2", area: "CLIENT", company: { id: "client1" } },
			"alfa",
		);
		expect(ok).toBe(true);
		expect(scFindFirst).toHaveBeenCalledWith({
			where: { clientCompanyId: "client1", supplierCompanyId: "alfa" },
			select: { id: true },
		});
		expect(repFindFirst).not.toHaveBeenCalled();
	});

	it("cliente NÃO revela fornecedor apenas pendente/avulso", async () => {
		scFindFirst.mockResolvedValue(null);
		const ok = await canRevealCnpj(
			{ id: "u2", area: "CLIENT", company: { id: "client1" } },
			"pendente",
		);
		expect(ok).toBe(false);
	});
});

describe("getCarteiraSupplierIds (negócio novo)", () => {
	beforeEach(() => scFindMany.mockReset());

	const row = (supplier: string, agency: string, linked: string[]) => ({
		supplierCompanyId: supplier,
		representativeCompanyId: agency,
		supplier: {
			representedByAgencies: linked.map((representativeCompanyId) => ({
				representativeCompanyId,
				supplierCompanyId: supplier,
			})),
		},
	});

	it("só fornecedores cuja agência da linha ainda os representa, numa consulta", async () => {
		scFindMany.mockResolvedValue([
			row("alfa", "agency-1", ["agency-1"]),
			// Outra agência representa, mas não a que a linha nomeia.
			row("beta", "agency-old", ["agency-2"]),
			row("gama", "agency-old", []),
		]);

		expect(await getCarteiraSupplierIds("loja")).toEqual(["alfa"]);
		expect(scFindMany).toHaveBeenCalledTimes(1);
		expect(scFindMany).toHaveBeenCalledWith(
			expect.objectContaining({ where: { clientCompanyId: "loja" } }),
		);
	});

	it("sem empresa → [] e não consulta", async () => {
		expect(await getCarteiraSupplierIds(undefined)).toEqual([]);
		expect(scFindMany).not.toHaveBeenCalled();
	});
});
