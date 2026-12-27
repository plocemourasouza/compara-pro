import { notFound, redirect } from "next/navigation";
import { carteiraScopeWhere } from "@/app/api/supplier/clients/carteira-row";
import { dashboardForArea } from "@/lib/area";
import { requireAuth } from "@/lib/auth-server";
import { prisma } from "@/lib/db";
import EditClientForm from "./edit-client-form";

export default async function EditClientPage({
	params,
}: {
	params: Promise<{ id: string }>;
}) {
	const user = await requireAuth();
	if (user.area !== "REPRESENTATIVE" && user.area !== "ADMIN") {
		redirect(dashboardForArea(user.area));
	}

	const { id } = await params;

	// Representante só edita cliente de linha de carteira que a própria agência
	// possui, de fornecedor que representa hoje; admin qualquer cliente.
	if (user.area !== "ADMIN") {
		const link = await prisma.supplierClient.findFirst({
			where: { ...(await carteiraScopeWhere(user)), clientCompanyId: id },
			select: { id: true },
		});
		if (!link) notFound();
	}

	const client = await prisma.company.findUnique({
		where: { id },
		select: {
			id: true,
			type: true,
			name: true,
			cnpj: true,
			zipCode: true,
			street: true,
			number: true,
			neighborhood: true,
			city: true,
			state: true,
			responsibleName: true,
			responsibleEmail: true,
			responsiblePhone: true,
		},
	});
	if (client?.type !== "CLIENT") notFound();

	// Contato/usuário de login do cliente (responsável) para prefill.
	const contact = await prisma.user.findFirst({
		where: { companyId: id },
		orderBy: { createdAt: "asc" },
		select: { name: true, email: true, phone: true },
	});

	return (
		<EditClientForm
			clientId={id}
			// Sem usuário de login, o e-mail é só o contato da empresa.
			canEditEmail={user.area === "ADMIN" || !contact}
			canEditCnpj={user.area === "ADMIN" || !client.cnpj}
			defaultValues={{
				name: client.name,
				cnpj: client.cnpj ?? "",
				zipCode: client.zipCode ?? "",
				street: client.street ?? "",
				number: client.number ?? "",
				neighborhood: client.neighborhood ?? "",
				city: client.city ?? "",
				state: client.state ?? "",
				responsibleName: contact?.name ?? client.responsibleName ?? "",
				responsibleEmail: contact?.email ?? client.responsibleEmail ?? "",
				responsiblePhone: contact?.phone ?? client.responsiblePhone ?? "",
			}}
		/>
	);
}
