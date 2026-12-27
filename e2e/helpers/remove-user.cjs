/**
 * Apaga o usuário que `user-activation.spec.ts` criou, pelo e-mail exato da
 * rodada. A API só desativa (soft delete), por isso vai direto ao banco local.
 *
 *   node e2e/helpers/remove-user.cjs e2e-<timestamp>@demo.com
 */
require("dotenv").config({ path: ".env.local", quiet: true });
require("dotenv").config({ quiet: true });
const { PrismaPg } = require("@prisma/adapter-pg");
const { PrismaClient } = require("../../src/generated/prisma");
const { isLocalDatabaseUrl } = require("../../scripts/lib/local-db.cjs");

// Só o formato que o spec gera: nenhuma conta de demonstração casa.
const SPEC_EMAIL = /^e2e-\d+@demo\.com$/;

async function main() {
	const email = process.argv[2] ?? "";
	if (!SPEC_EMAIL.test(email)) {
		throw new Error("e-mail fora do formato e2e-<timestamp>@demo.com");
	}
	const url = process.env.DATABASE_URL ?? "";
	if (!isLocalDatabaseUrl(url)) {
		throw new Error("remove-user só roda contra o banco local");
	}
	const prisma = new PrismaClient({
		adapter: new PrismaPg({ connectionString: url }),
	});
	try {
		const user = await prisma.user.findUnique({
			where: { email },
			select: { id: true },
		});
		if (user) {
			await prisma.notification.deleteMany({ where: { userId: user.id } });
			await prisma.user.delete({ where: { id: user.id } });
		}
		console.log(`E2E_REMOVE_USER_OK ${user ? 1 : 0}`);
	} finally {
		await prisma.$disconnect();
	}
}

main().catch((error) => {
	console.error(`E2E_REMOVE_USER_ERR ${String(error.message).split("\n")[0]}`);
	process.exitCode = 1;
});
