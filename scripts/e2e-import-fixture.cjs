/**
 * Fixture isolada do E2E `import-to-order.spec.ts`.
 *
 * Os fornecedores de demonstração não servem de base: o catálogo do Alfa é
 * substituído por importações reais e o Beta cobre só 3 itens. Então o teste
 * cria os SEUS fornecedores ("Fornecedor E2E Um/Dois"), com SKUs próprios,
 * ligados ao Comprador Demo pela agência de representação demo. Nada semeado
 * é alterado.
 *
 *   node scripts/e2e-import-fixture.cjs setup     # cria (idempotente)
 *   node scripts/e2e-import-fixture.cjs teardown  # remove tudo que o teste criou
 *
 * `teardown` também é chamado por scripts/cleanup-e2e.cjs (rede de segurança
 * quando o afterAll do teste não roda).
 */
require("dotenv").config({ path: ".env.local", quiet: true });
require("dotenv").config({ quiet: true });
const { PrismaPg } = require("@prisma/adapter-pg");
const { PrismaClient } = require("../src/generated/prisma");
const { isLocalDatabaseUrl } = require("./lib/local-db.cjs");

const SUPPLIER_PREFIX = "Fornecedor E2E ";
const UPLOAD_FILE_NAME = "compra-pedido.csv";
const CLIENT_NAME = "Comprador Demo";
const AGENCY_NAME = "Agência Representação Demo";

const SUPPLIERS = [
	{
		name: `${SUPPLIER_PREFIX}Um`,
		products: [
			{ sku: "E2E-LAN", name: "Lanterna Zorbalex E2E", price: 10 },
			{ sku: "E2E-BOM", name: "Bomba Quixotron E2E", price: 20 },
			{ sku: "E2E-CAB", name: "Cabo Wumblefit E2E", price: 30 },
		],
	},
	{
		name: `${SUPPLIER_PREFIX}Dois`,
		products: [
			{ sku: "E2E-LAN", name: "Lanterna Zorbalex E2E", price: 9 },
			{ sku: "E2E-BOM", name: "Bomba Quixotron E2E", price: 22 },
			{ sku: "E2E-CAB", name: "Cabo Wumblefit E2E", price: 28 },
		],
	},
];

function createPrisma() {
	const url = process.env.DATABASE_URL ?? "";
	if (!isLocalDatabaseUrl(url)) {
		throw new Error("e2e-import-fixture só roda contra o banco local");
	}
	return new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
}

/**
 * Remove, em ordem de FK, tudo que carrega a marcação recebida (padrão: a do
 * spec de E2E). Idempotente.
 */
async function teardown(
	prisma,
	{ supplierPrefix = SUPPLIER_PREFIX, uploadFileName = UPLOAD_FILE_NAME } = {},
) {
	// Prefixo vazio casaria com todos os fornecedores do banco.
	if (!supplierPrefix || !uploadFileName) {
		throw new Error("teardown exige prefixo de fornecedor e nome de arquivo");
	}
	const suppliers = await prisma.company.findMany({
		where: { name: { startsWith: supplierPrefix } },
		select: { id: true },
	});
	const supplierIds = suppliers.map((s) => s.id);

	const uploads = await prisma.uploadHistory.findMany({
		where: {
			fileName: uploadFileName,
			uploadType: "CLIENT_REQUIREMENTS",
			company: { name: CLIENT_NAME },
		},
		select: { id: true },
	});
	const uploadIds = uploads.map((u) => u.id);

	const comparisons = await prisma.comparison.findMany({
		where: { clientUploadId: { in: uploadIds } },
		select: { id: true },
	});
	const comparisonIds = comparisons.map((c) => c.id);

	const matches = await prisma.comparisonMatch.findMany({
		where: { comparisonId: { in: comparisonIds } },
		select: { id: true },
	});
	const matchIds = matches.map((m) => m.id);

	const preOrders = await prisma.preOrder.findMany({
		where: {
			OR: [
				{ comparisonId: { in: comparisonIds } },
				{ supplierId: { in: supplierIds } },
			],
		},
		select: { id: true },
	});
	const preOrderIds = preOrders.map((p) => p.id);

	for (const id of preOrderIds) {
		await prisma.$executeRaw`DELETE FROM notifications WHERE metadata::text LIKE ${`%${id}%`}`;
	}
	await prisma.preOrderItem.deleteMany({
		where: {
			OR: [{ preOrderId: { in: preOrderIds } }, { matchId: { in: matchIds } }],
		},
	});
	await prisma.preOrder.deleteMany({ where: { id: { in: preOrderIds } } });
	await prisma.supplierMatch.deleteMany({
		where: {
			OR: [
				{ comparisonMatchId: { in: matchIds } },
				{ supplierCompanyId: { in: supplierIds } },
			],
		},
	});
	await prisma.comparisonMatch.deleteMany({ where: { id: { in: matchIds } } });
	await prisma.comparison.deleteMany({ where: { id: { in: comparisonIds } } });
	await prisma.uploadedProduct.deleteMany({
		where: { uploadId: { in: uploadIds } },
	});
	await prisma.uploadHistory.deleteMany({ where: { id: { in: uploadIds } } });

	// Listas de preço enviadas aos fornecedores E2E (upload-detail.spec.ts).
	const supplierUploads = await prisma.uploadHistory.findMany({
		where: { companyId: { in: supplierIds } },
		select: { id: true },
	});
	const supplierUploadIds = supplierUploads.map((u) => u.id);
	await prisma.uploadedProduct.deleteMany({
		where: { uploadId: { in: supplierUploadIds } },
	});
	await prisma.uploadHistory.deleteMany({
		where: { id: { in: supplierUploadIds } },
	});

	await prisma.product.deleteMany({
		where: { companyId: { in: supplierIds } },
	});
	await prisma.supplierClient.deleteMany({
		where: { supplierCompanyId: { in: supplierIds } },
	});
	await prisma.representativeSupplier.deleteMany({
		where: { supplierCompanyId: { in: supplierIds } },
	});
	await prisma.company.deleteMany({ where: { id: { in: supplierIds } } });

	return {
		suppliers: supplierIds.length,
		uploads: uploadIds.length,
		comparisons: comparisonIds.length,
		preOrders: preOrderIds.length,
	};
}

async function setup(prisma) {
	await teardown(prisma);
	const client = await prisma.company.findFirstOrThrow({
		where: { name: CLIENT_NAME, type: "CLIENT" },
	});
	const agency = await prisma.company.findFirstOrThrow({
		where: { name: AGENCY_NAME, type: "REPRESENTATIVE" },
	});
	for (const spec of SUPPLIERS) {
		const supplier = await prisma.company.create({
			data: { name: spec.name, type: "SUPPLIER" },
		});
		await prisma.product.createMany({
			data: spec.products.map((p) => ({ ...p, companyId: supplier.id })),
		});
		await prisma.representativeSupplier.create({
			data: {
				representativeCompanyId: agency.id,
				supplierCompanyId: supplier.id,
			},
		});
		await prisma.supplierClient.create({
			data: {
				supplierCompanyId: supplier.id,
				clientCompanyId: client.id,
				representativeCompanyId: agency.id,
			},
		});
	}
}

module.exports = { teardown };

if (require.main === module) {
	const action = process.argv[2];
	const prisma = createPrisma();
	(async () => {
		try {
			if (action === "setup") {
				await setup(prisma);
				console.log("E2E_FIXTURE_SETUP_OK");
			} else if (action === "teardown") {
				console.log("E2E_FIXTURE_TEARDOWN_OK", await teardown(prisma));
			} else {
				throw new Error("uso: setup | teardown");
			}
		} catch (e) {
			console.error(`E2E_FIXTURE_ERR ${String(e.message).split("\n")[0]}`);
			process.exitCode = 1;
		} finally {
			await prisma.$disconnect();
		}
	})();
}
