import { NextResponse } from "next/server";
import { z } from "zod";
import {
	activationExpiry,
	buildActivationLink,
	generateActivationCode,
	hashActivationCode,
} from "@/lib/auth-activation";
import { getRepresentedSupplierIds } from "@/lib/auth-scope";
import { AuthError, requireAuth } from "@/lib/auth-server";
import { prisma } from "@/lib/db";
import { formatters, masks } from "@/lib/utils/masks";
import { carteiraScopeWhere } from "./carteira-row";

const addClientSchema = z.object({
	supplierCompanyId: z.string().min(1, "Selecione o fornecedor"),
	// Obrigatório quando ADMIN (escolhe a agência dona do vínculo); para
	// representante é derivado da própria agência.
	representativeCompanyId: z.string().optional(),
	companyName: z.string().min(2, "Informe o nome da empresa"),
	cnpj: z
		.string()
		.transform((v) => v.replace(/\D/g, ""))
		.refine((v) => v === "" || v.length === 14, "CNPJ inválido")
		.optional(),
	zipCode: z.string().optional(),
	street: z.string().optional(),
	number: z.string().optional(),
	neighborhood: z.string().optional(),
	city: z.string().optional(),
	state: z.string().optional(),
	userName: z.string().min(2, "Informe o nome do contato"),
	userEmail: z.string().email("E-mail inválido"),
	userPhone: z.string().optional(),
});

export async function GET() {
	try {
		const user = await requireAuth(["REPRESENTATIVE", "ADMIN"]);
		// ADMIN (suporte) vê a carteira de todos; a agência, só as próprias linhas.
		const links = await prisma.supplierClient.findMany({
			where: await carteiraScopeWhere(user),
			orderBy: { createdAt: "desc" },
			include: {
				client: {
					select: {
						id: true,
						name: true,
						cnpj: true,
						city: true,
						state: true,
					},
				},
				supplier: { select: { id: true, name: true } },
			},
		});

		const clientIds = [...new Set(links.map((l) => l.clientCompanyId))];
		const demands = clientIds.length
			? await prisma.uploadHistory.groupBy({
					by: ["companyId"],
					where: {
						companyId: { in: clientIds },
						uploadType: "CLIENT_REQUIREMENTS",
					},
					_count: { _all: true },
					_max: { uploadedAt: true },
				})
			: [];
		const byCompany = new Map(demands.map((d) => [d.companyId, d]));

		// Aggregate by client: one row per client, with the represented suppliers
		// that carry it as badges (a client may be in several carteiras).
		type ClientRow = {
			id: string;
			name: string;
			cnpj: string | null;
			city: string | null;
			state: string | null;
			demandCount: number;
			lastDemandAt: Date | null;
			addedAt: Date;
			suppliers: { linkId: string; companyId: string; name: string }[];
		};
		const map = new Map<string, ClientRow>();
		for (const l of links) {
			let row = map.get(l.client.id);
			if (!row) {
				const d = byCompany.get(l.clientCompanyId);
				row = {
					id: l.client.id,
					name: l.client.name,
					cnpj: formatters.redactCnpj(l.client.cnpj),
					city: l.client.city,
					state: l.client.state,
					demandCount: d?._count._all ?? 0,
					lastDemandAt: d?._max.uploadedAt ?? null,
					addedAt: l.createdAt,
					suppliers: [],
				};
				map.set(l.client.id, row);
			}
			row.suppliers.push({
				linkId: l.id,
				companyId: l.supplier.id,
				name: l.supplier.name,
			});
		}

		return NextResponse.json({ clients: [...map.values()] });
	} catch (error) {
		if (error instanceof AuthError) {
			return NextResponse.json(
				{ error: error.message },
				{ status: error.status },
			);
		}
		console.error("List supplier clients error:", error);
		return NextResponse.json(
			{ error: "Erro interno do servidor" },
			{ status: 500 },
		);
	}
}

/**
 * Recusa única da agência para um cliente que já existe. A mesma resposta com
 * ou sem outra agência atendendo: não confirma o vínculo de terceiros.
 */
function refuseExistingClient() {
	return NextResponse.json(
		{
			error:
				"Não foi possível adicionar este cliente. O cliente pode solicitar o vínculo pela plataforma.",
		},
		{ status: 403 },
	);
}

export async function POST(request: Request) {
	try {
		const user = await requireAuth(["REPRESENTATIVE", "ADMIN"]);

		const parsed = addClientSchema.safeParse(await request.json());
		if (!parsed.success) {
			return NextResponse.json(
				{ error: parsed.error.issues[0]?.message ?? "Dados inválidos" },
				{ status: 400 },
			);
		}
		const data = parsed.data;

		// Resolve a agência (representativeCompanyId) dona do vínculo:
		// ADMIN escolhe a agência (validada contra o fornecedor); representante usa a própria.
		const supplierCompanyId = data.supplierCompanyId;
		let representativeCompanyId: string;
		if (user.area === "ADMIN") {
			if (!data.representativeCompanyId) {
				return NextResponse.json(
					{ error: "Selecione a agência (representante)" },
					{ status: 400 },
				);
			}
			const rel = await prisma.representativeSupplier.findUnique({
				where: {
					representativeCompanyId_supplierCompanyId: {
						representativeCompanyId: data.representativeCompanyId,
						supplierCompanyId,
					},
				},
			});
			if (!rel) {
				return NextResponse.json(
					{ error: "Fornecedor não pertence à agência selecionada" },
					{ status: 400 },
				);
			}
			representativeCompanyId = data.representativeCompanyId;
		} else {
			const supplierIds = await getRepresentedSupplierIds(user);
			if (!supplierIds.includes(supplierCompanyId)) {
				return NextResponse.json(
					{ error: "Selecione um fornecedor que você representa" },
					{ status: 403 },
				);
			}
			if (!user.company?.id) {
				return NextResponse.json(
					{ error: "Representante sem empresa vinculada" },
					{ status: 403 },
				);
			}
			representativeCompanyId = user.company.id;
		}
		const cnpjDigits = data.cnpj ? masks.removeNonDigits(data.cnpj) : "";
		const cnpj = cnpjDigits.length === 14 ? cnpjDigits : null;
		const userEmail = data.userEmail.trim().toLowerCase();
		const userPhone = data.userPhone
			? masks.removeNonDigits(data.userPhone) || null
			: null;
		const zipCode = data.zipCode
			? masks.removeNonDigits(data.zipCode) || null
			: null;
		// Dados de empresa + responsável (espelha o contato de primeiro acesso).
		const companyData = {
			street: data.street || null,
			number: data.number || null,
			neighborhood: data.neighborhood || null,
			city: data.city || null,
			state: data.state ? data.state.toUpperCase() : null,
			zipCode,
			email: userEmail,
			phone: userPhone,
			responsibleName: data.userName,
			responsibleEmail: userEmail,
			responsiblePhone: userPhone,
		};

		// Acha empresa CLIENT existente (por CNPJ, senão por nome) ou cria.
		let client = cnpj
			? await prisma.company.findFirst({ where: { cnpj } })
			: await prisma.company.findFirst({
					where: { name: { equals: data.companyName, mode: "insensitive" } },
				});

		if (client && client.type !== "CLIENT") {
			return NextResponse.json(
				{ error: "Empresa já cadastrada como fornecedor." },
				{ status: 409 },
			);
		}
		const createdClient = !client;
		if (client) {
			const alreadyLinked = await prisma.supplierClient.findUnique({
				where: {
					supplierCompanyId_clientCompanyId: {
						supplierCompanyId,
						clientCompanyId: client.id,
					},
				},
				select: { representativeCompanyId: true },
			});
			if (alreadyLinked?.representativeCompanyId === representativeCompanyId) {
				return NextResponse.json(
					{ error: "Cliente já está na sua carteira." },
					{ status: 409 },
				);
			}
			// Vale também para linha de agência que não representa mais o fornecedor:
			// só o pedido do próprio comprador (aprovação) muda a linha de dono.
			if (alreadyLinked) {
				if (user.area !== "ADMIN") return refuseExistingClient();
				return NextResponse.json(
					{ error: "Cliente já está vinculado a este fornecedor." },
					{ status: 409 },
				);
			}
			// Não reescreve nome, contato nem endereço de um cliente que já existe.
			// O vínculo só segue se a agência atende esse cliente hoje, por fornecedor
			// que ainda representa. Solicitação aprovada não basta: ela não registra
			// qual agência aprovou, e a aprovação já cria a linha de quem aprovou.
			// Admin (suporte) vincula.
			if (user.area !== "ADMIN") {
				const agencyLink = await prisma.supplierClient.findFirst({
					where: {
						...(await carteiraScopeWhere(user)),
						clientCompanyId: client.id,
					},
					select: { id: true },
				});
				if (!agencyLink) return refuseExistingClient();
			}
		} else {
			client = await prisma.company.create({
				data: {
					name: data.companyName,
					cnpj,
					type: "CLIENT",
					...companyData,
				},
			});
		}

		await prisma.supplierClient.create({
			data: {
				supplierCompanyId,
				clientCompanyId: client.id,
				representativeCompanyId,
			},
		});

		// Convida o usuário do cliente (primeiro acesso por código), se novo. Numa
		// empresa que já existia, só o admin convida: o código daria à agência um
		// login como o comprador. Sem convite, nem consulta o e-mail.
		const mayInvite = createdClient || user.area === "ADMIN";
		let activation: { code: string; link: string } | null = null;
		const existingUser = mayInvite
			? await prisma.user.findUnique({ where: { email: userEmail } })
			: null;
		if (mayInvite && !existingUser) {
			const code = generateActivationCode();
			await prisma.user.create({
				data: {
					email: userEmail,
					name: data.userName,
					phone: userPhone,
					companyId: client.id,
					password: null,
					activationCodeHash: await hashActivationCode(code),
					activationExpiresAt: activationExpiry(),
				},
			});
			activation = { code, link: buildActivationLink() };
		}

		return NextResponse.json(
			{
				client: { id: client.id, name: client.name },
				activation,
				// Só afirma algo sobre usuário do próprio cliente: não revela que o
				// e-mail tem conta em outra empresa.
				userExisted: existingUser?.companyId === client.id,
			},
			{ status: 201 },
		);
	} catch (error) {
		if (error instanceof AuthError) {
			return NextResponse.json(
				{ error: error.message },
				{ status: error.status },
			);
		}
		console.error("Add supplier client error:", error);
		return NextResponse.json(
			{ error: "Erro interno do servidor" },
			{ status: 500 },
		);
	}
}
