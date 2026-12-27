/**
 * Verifica o ciclo de negócio ponta a ponta contra o app local em execução:
 * importação → comparação → Pedido (create-batch) → a agência vê → confirma com
 * previsão de entrega → FINALIZED. Sai com 0 só se todas as etapas passarem.
 *
 *   bun run verify:cycle          (BASE_URL, padrão http://localhost:3150)
 *
 * Os dados têm marcação própria (fornecedores "Fornecedor VerifyCycle *" e
 * arquivos `verify-cycle-*.csv`), distinta da fixture do E2E. A limpeza roda no
 * início e no fim e só remove o que carrega essa marcação; se o processo for
 * morto no meio, a próxima execução recolhe as sobras.
 *
 * Ainda assim, não rode junto com a suíte E2E: o teardown global dela apaga
 * toda comparação, Pedido e notificação criados durante a rodada.
 */
require("dotenv").config({ path: ".env.local", quiet: true });
require("dotenv").config({ quiet: true });
const jwt = require("jsonwebtoken");
const { PrismaPg } = require("@prisma/adapter-pg");
const { PrismaClient } = require("../src/generated/prisma");
const { teardown } = require("./e2e-import-fixture.cjs");
const { isLocalDatabaseUrl } = require("./lib/local-db.cjs");

const BASE_URL = process.env.BASE_URL || "http://localhost:3150";
const LOCAL_HOSTS = ["localhost", "127.0.0.1"];
const BUYER_EMAIL = "comprador@demo.com";
const AGENCY_EMAIL = "representante@demo.com";
const SUPPLIER_PREFIX = "Fornecedor VerifyCycle ";
const UPLOAD_FILE_NAME = "verify-cycle-compra.csv";
const MARKERS = {
	supplierPrefix: SUPPLIER_PREFIX,
	uploadFileName: UPLOAD_FILE_NAME,
};

const ITEMS = [
	{ sku: "VFY-ROL", name: "Rolamento Krandivex VFY", quantity: 4 },
	{ sku: "VFY-VAL", name: "Valvula Obzentur VFY", quantity: 3 },
	{ sku: "VFY-MAN", name: "Mangueira Plioquarz VFY", quantity: 6 },
];
// Cada fornecedor vence pelo menos um item: o create-batch gera dois Pedidos.
const SUPPLIERS = [
	{ name: `${SUPPLIER_PREFIX}Um`, prices: [10, 20, 30] },
	{ name: `${SUPPLIER_PREFIX}Dois`, prices: [9, 22, 28] },
];
const bestPriceOf = (index) =>
	Math.min(...SUPPLIERS.map((s) => s.prices[index]));

function assert(condition, message) {
	if (!condition) throw new Error(message);
}

function assertMoney(actual, expected, label) {
	assert(
		typeof actual === "number" && Math.abs(actual - expected) < 0.005,
		`${label}: esperado ${expected}, veio ${actual}`,
	);
}

function assertLocal(label, value) {
	let url;
	try {
		url = new URL(value);
	} catch {
		throw new Error(`${label} ausente ou inválida`);
	}
	// Para o banco vale a regra estrita (host, porta 5435 e nenhum parâmetro que
	// o `pg` use para sobrepor host/porta); para o app, só o host.
	const local =
		label === "DATABASE_URL"
			? isLocalDatabaseUrl(value)
			: LOCAL_HOSTS.includes(url.hostname);
	assert(local, `${label} não é local (${url.host}) — recusado`);
	return url.host;
}

/** Faz a requisição e exige o status; devolve o corpo JSON. */
async function api(path, { user, status = 200, json, form } = {}) {
	const method = json || form ? "POST" : "GET";
	const token = jwt.sign({ userId: user.id }, process.env.JWT_SECRET, {
		expiresIn: "10m",
	});
	const res = await fetch(`${BASE_URL}${path}`, {
		method,
		headers: {
			Cookie: `auth_token=${token}`,
			...(json ? { "Content-Type": "application/json" } : {}),
		},
		body: json ? JSON.stringify(json) : form,
		redirect: "manual",
		signal: AbortSignal.timeout(90_000),
	});
	const text = await res.text();
	const excerpt = `${method} ${path} → ${res.status} ${text.slice(0, 300)}`;
	assert(res.status === status, `esperado ${status}: ${excerpt}`);
	try {
		return JSON.parse(text);
	} catch {
		throw new Error(`resposta não é JSON: ${excerpt}`);
	}
}

async function upload(user, fileName, lines, fields) {
	const form = new FormData();
	form.set(
		"file",
		new Blob([lines.join("\n")], { type: "text/csv" }),
		fileName,
	);
	for (const [key, value] of Object.entries(fields)) form.set(key, value);
	const { data } = await api("/api/upload", { user, form });
	assert(
		data.processedRows === ITEMS.length && data.errorRows === 0,
		`upload ${fileName}: ${data.processedRows} linhas ok, ${data.errorRows} com erro (esperado ${ITEMS.length} e 0)`,
	);
	return data.uploadId;
}

let currentStep = "preparação";
async function step(name, run) {
	currentStep = name;
	const result = await run();
	console.log(`ok  ${name}`);
	return result;
}

async function cycle(prisma) {
	const { buyer, agency, otherAgency } = await step(
		"contas de demonstração",
		async () => {
			const select = { id: true, companyId: true };
			const buyer = await prisma.user.findUnique({
				where: { email: BUYER_EMAIL },
				select,
			});
			const agency = await prisma.user.findUnique({
				where: { email: AGENCY_EMAIL },
				select,
			});
			assert(
				buyer?.companyId && agency?.companyId,
				`faltam ${BUYER_EMAIL} / ${AGENCY_EMAIL} (rode o seed demo)`,
			);
			const otherAgency = await prisma.user.findFirst({
				where: {
					deletedAt: null,
					companyId: { not: agency.companyId },
					company: { type: "REPRESENTATIVE", status: "ACTIVE" },
				},
				orderBy: { email: "asc" },
				select,
			});
			assert(otherAgency, "falta uma segunda agência para o caso negativo");
			return { buyer, agency, otherAgency };
		},
	);

	const suppliers = await step(
		"fornecedores na carteira do comprador",
		async () => {
			const created = [];
			for (const spec of SUPPLIERS) {
				const { id } = await prisma.company.create({
					data: { name: spec.name, type: "SUPPLIER" },
				});
				// A segunda agência também representa o fornecedor: o 403 dela prova
				// que o Pedido é de UMA agência, não de quem representa o fornecedor.
				await prisma.representativeSupplier.createMany({
					data: [agency, otherAgency].map((u) => ({
						representativeCompanyId: u.companyId,
						supplierCompanyId: id,
					})),
				});
				await prisma.supplierClient.create({
					data: {
						supplierCompanyId: id,
						clientCompanyId: buyer.companyId,
						representativeCompanyId: agency.companyId,
					},
				});
				created.push({ ...spec, id });
			}
			return created;
		},
	);

	await step("agência importa as listas de preços", async () => {
		for (const [index, supplier] of suppliers.entries()) {
			await upload(
				agency,
				`verify-cycle-precos-${index + 1}.csv`,
				[
					"sku,name,price",
					...ITEMS.map(
						(item, i) => `${item.sku},${item.name},${supplier.prices[i]}`,
					),
				],
				{ uploadType: "SUPPLIER_PRODUCTS", supplierCompanyId: supplier.id },
			);
		}
	});

	const uploadId = await step("comprador importa a lista de compra", () =>
		upload(
			buyer,
			UPLOAD_FILE_NAME,
			[
				"SKU,Produto,Quantidade",
				...ITEMS.map((item) => `${item.sku},${item.name},${item.quantity}`),
			],
			{ uploadType: "CLIENT_REQUIREMENTS" },
		),
	);

	const expectedTotal = ITEMS.reduce(
		(sum, item, i) => sum + bestPriceOf(i) * item.quantity,
		0,
	);
	const { comparisonId, groups } = await step("comparação", async () => {
		const { comparisonId } = await api("/api/comparison/create", {
			user: buyer,
			json: { uploadId },
		});
		assert(comparisonId, "comparação sem comparisonId");
		const comparison = await api(`/api/comparison/${comparisonId}`, {
			user: buyer,
		});
		assert(
			comparison.matchedProducts === ITEMS.length,
			`comparação casou ${comparison.matchedProducts} de ${ITEMS.length} itens`,
		);
		assertMoney(comparison.bestPriceTotal, expectedTotal, "bestPriceTotal");

		const bySupplier = new Map();
		for (const [i, item] of ITEMS.entries()) {
			const match = comparison.matches.find(
				(m) => m.clientProduct.sku === item.sku,
			);
			assert(match, `item ${item.sku} fora da comparação`);
			assert(
				match.clientProduct.quantity === item.quantity,
				`item ${item.sku}: quantidade ${match.clientProduct.quantity}`,
			);
			assertMoney(match.bestPrice, bestPriceOf(i), `melhor preço ${item.sku}`);
			const winner = suppliers.find((s) => s.prices[i] === bestPriceOf(i));
			assert(
				match.supplierMatches.some(
					(sm) => sm.supplier.id === winner.id && sm.price === bestPriceOf(i),
				),
				`item ${item.sku}: falta a oferta de ${winner.name}`,
			);
			const group = bySupplier.get(winner.id) ?? {
				supplierId: winner.id,
				selectedMatches: [],
				quantities: {},
				total: 0,
			};
			group.selectedMatches.push(match.id);
			group.quantities[match.id] = item.quantity;
			group.total += bestPriceOf(i) * item.quantity;
			bySupplier.set(winner.id, group);
		}
		return { comparisonId, groups: [...bySupplier.values()] };
	});

	const orders = await step("comprador solicita o Pedido", async () => {
		const { preOrders } = await api("/api/pre-order/create-batch", {
			user: buyer,
			json: {
				comparisonId,
				groups: groups.map(({ total: _total, ...group }) => group),
			},
		});
		assert(
			preOrders?.length === groups.length,
			`esperados ${groups.length} Pedidos, vieram ${preOrders?.length}`,
		);
		for (const group of groups) {
			const order = preOrders.find((p) => p.supplierId === group.supplierId);
			assert(order, "Pedido ausente para um dos fornecedores");
			assertMoney(order.totalAmount, group.total, "total do Pedido");
		}
		return preOrders;
	});

	await step("agência representante vê o Pedido", async () => {
		const list = await api("/api/pre-order/list?limit=50", { user: agency });
		for (const { id } of orders) {
			const listed = list.preOrders.find((p) => p.id === id);
			assert(listed, `Pedido ${id} não aparece na lista da agência`);
			const { preOrder } = await api(`/api/pre-order/${id}`, { user: agency });
			assert(preOrder.status === "ACTIVE", `Pedido ${id}: ${preOrder.status}`);
			assert(
				preOrder.representative?.id === agency.companyId,
				`Pedido ${id}: representativeId não é a agência do fornecedor`,
			);
		}
	});

	const deliveryForecast = new Date(Date.now() + 7 * 86_400_000)
		.toISOString()
		.slice(0, 10);
	const confirmation = { action: "CONFIRM", deliveryForecast };

	await step("outra agência recebe 403 no Pedido", async () => {
		const [{ id }] = orders;
		await api(`/api/pre-order/${id}`, { user: otherAgency, status: 403 });
		await api(`/api/pre-order/${id}/respond`, {
			user: otherAgency,
			status: 403,
			json: confirmation,
		});
	});

	await step("agência confirma com previsão de entrega", async () => {
		for (const { id } of orders) {
			const { status } = await api(`/api/pre-order/${id}/respond`, {
				user: agency,
				json: confirmation,
			});
			assert(status === "FINALIZED", `Pedido ${id}: resposta ${status}`);
		}
	});

	await step("comprador vê o Pedido FINALIZED", async () => {
		for (const { id } of orders) {
			const { preOrder } = await api(`/api/pre-order/${id}`, { user: buyer });
			assert(
				preOrder.status === "FINALIZED" &&
					preOrder.deliveryForecast === deliveryForecast &&
					preOrder.items.every((item) => item.status === "ACCEPTED"),
				`Pedido ${id}: status ${preOrder.status}, previsão ${preOrder.deliveryForecast}`,
			);
		}
	});
}

async function main() {
	const dbHost = assertLocal("DATABASE_URL", process.env.DATABASE_URL);
	const appHost = assertLocal("BASE_URL", BASE_URL);
	assert(process.env.JWT_SECRET, "JWT_SECRET ausente");
	console.log(`banco ${dbHost} · app ${appHost}`);

	const prisma = new PrismaClient({
		adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
	});
	try {
		await teardown(prisma, MARKERS); // sobras de uma rodada interrompida
		try {
			await cycle(prisma);
		} finally {
			// Falha na limpeza não pode esconder a etapa que falhou.
			await teardown(prisma, MARKERS).catch((error) => {
				process.exitCode = 1;
				console.error(
					`FALHOU na limpeza (rode verify:cycle de novo): ${error.message}`,
				);
			});
		}
	} finally {
		await prisma.$disconnect();
	}
}

main().then(
	() => {
		if (!process.exitCode) console.log("CICLO OK — Pedido FINALIZED");
	},
	(error) => {
		process.exitCode = 1;
		const cause = error.cause?.code ? ` (${error.cause.code})` : "";
		console.error(`FALHOU em "${currentStep}": ${error.message}${cause}`);
	},
);
