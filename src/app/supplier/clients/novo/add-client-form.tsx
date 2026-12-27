"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowLeft, CheckCircle2, Loader2, Save } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { MaskedInput } from "@/components/shared/masked-input";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import {
	Form,
	FormControl,
	FormField,
	FormItem,
	FormLabel,
	FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { masks } from "@/lib/utils/masks";

const schema = z.object({
	supplierCompanyId: z.string().min(1, "Selecione o fornecedor"),
	representativeCompanyId: z.string().optional(),
	companyName: z.string().min(2, "Informe o nome da empresa"),
	cnpj: z.string().optional(),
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

type FormValues = z.infer<typeof schema>;

interface AddClientFormProps {
	suppliers: { id: string; name: string }[];
	/** Admin escolhe a agência dona do vínculo + o fornecedor (filtrado por ela). */
	isAdmin?: boolean;
	agencies?: { id: string; name: string }[];
	repSuppliers?: Record<string, string[]>;
}

export default function AddClientForm({
	suppliers,
	isAdmin = false,
	agencies = [],
	repSuppliers = {},
}: AddClientFormProps) {
	const router = useRouter();
	const [result, setResult] = useState<{
		name: string;
		code: string | null;
		link: string | null;
		userExisted: boolean;
	} | null>(null);

	const form = useForm<FormValues>({
		resolver: zodResolver(schema),
		defaultValues: {
			supplierCompanyId:
				!isAdmin && suppliers.length === 1 ? (suppliers[0]?.id ?? "") : "",
			representativeCompanyId: "",
			companyName: "",
			cnpj: "",
			zipCode: "",
			street: "",
			number: "",
			neighborhood: "",
			city: "",
			state: "",
			userName: "",
			userEmail: "",
			userPhone: "",
		},
	});

	const agencyId = form.watch("representativeCompanyId");
	// Admin: fornecedores filtrados pela agência escolhida; rep: todos da carteira.
	const availableSuppliers = isAdmin
		? agencyId
			? suppliers.filter((s) => repSuppliers[agencyId]?.includes(s.id))
			: []
		: suppliers;

	const [cnpjLoading, setCnpjLoading] = useState(false);
	const [cepLoading, setCepLoading] = useState(false);
	const lastCnpj = useRef("");
	const lastCep = useRef("");

	const setVal = (field: keyof FormValues, value?: string) => {
		if (value !== undefined)
			form.setValue(field, value, { shouldValidate: true, shouldDirty: true });
	};

	// CNPJ → preenche nome, contato (responsável/e-mail/telefone) e endereço.
	const runCnpjLookup = async (masked: string) => {
		const digits = masked.replace(/\D/g, "");
		if (digits.length !== 14 || digits === lastCnpj.current) return;
		lastCnpj.current = digits;
		setCnpjLoading(true);
		try {
			const res = await fetch(`/api/lookup/cnpj/${digits}`);
			const data = await res.json();
			if (!res.ok) {
				toast.error(data.error || "Não foi possível buscar o CNPJ.");
				return;
			}
			setVal("companyName", data.name);
			if (data.responsibleName) setVal("userName", data.responsibleName);
			if (data.email) setVal("userEmail", data.email);
			if (data.phone) setVal("userPhone", masks.phone(data.phone));
			const a = data.address ?? {};
			if (a.zipCode) setVal("zipCode", masks.cep(a.zipCode));
			setVal("street", a.street);
			setVal("number", a.number);
			setVal("neighborhood", a.neighborhood);
			setVal("city", a.city);
			setVal("state", a.state);
			toast.success("Dados preenchidos a partir do CNPJ.");
		} catch {
			toast.error("Não foi possível buscar o CNPJ.");
		} finally {
			setCnpjLoading(false);
		}
	};

	const runCepLookup = async (masked: string) => {
		const digits = masked.replace(/\D/g, "");
		if (digits.length !== 8 || digits === lastCep.current) return;
		lastCep.current = digits;
		setCepLoading(true);
		try {
			const res = await fetch(`/api/lookup/cep/${digits}`);
			const data = await res.json();
			if (!res.ok) {
				toast.error(data.error || "Não foi possível buscar o CEP.");
				return;
			}
			setVal("street", data.street);
			setVal("neighborhood", data.neighborhood);
			setVal("city", data.city);
			setVal("state", data.state);
			toast.success("Endereço preenchido a partir do CEP.");
		} catch {
			toast.error("Não foi possível buscar o CEP.");
		} finally {
			setCepLoading(false);
		}
	};

	const onSubmit = async (values: FormValues) => {
		const res = await fetch("/api/supplier/clients", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(values),
		});
		const data = await res.json();
		if (!res.ok) {
			toast.error(data.error || "Erro ao adicionar cliente");
			return;
		}
		toast.success("Cliente adicionado à carteira.");
		setResult({
			name: data.client.name,
			code: data.activation?.code ?? null,
			link: data.activation?.link ?? null,
			userExisted: Boolean(data.userExisted),
		});
	};

	if (result) {
		return (
			<div className="mx-auto max-w-xl space-y-6">
				<Card>
					<CardHeader>
						<CardTitle className="flex items-center gap-2 text-lg">
							<CheckCircle2 className="h-5 w-5 text-success" />
							{result.name} adicionado
						</CardTitle>
						<CardDescription>
							{result.userExisted
								? "O usuário do cliente já existia e foi vinculado."
								: result.code
									? "Envie o código de primeiro acesso ao contato do cliente."
									: "Cliente vinculado à carteira. Nenhum código de acesso foi gerado para este contato."}
						</CardDescription>
					</CardHeader>
					{result.code && (
						<CardContent className="space-y-2">
							<div className="rounded-md border bg-muted/40 p-4 text-center">
								<p className="text-muted-foreground text-xs">
									Código de primeiro acesso
								</p>
								<p className="font-bold font-mono text-2xl tracking-widest">
									{result.code}
								</p>
							</div>
							{result.link && (
								<p className="text-center text-muted-foreground text-sm">
									Acesso em <span className="font-medium">{result.link}</span>
								</p>
							)}
						</CardContent>
					)}
					<CardContent className="flex gap-2">
						<Button onClick={() => router.push("/supplier/clients")}>
							Ver carteira
						</Button>
						<Button
							variant="outline"
							onClick={() => {
								setResult(null);
								form.reset();
							}}
						>
							Adicionar outro
						</Button>
					</CardContent>
				</Card>
			</div>
		);
	}

	return (
		<div className="space-y-6">
			<div className="flex items-center gap-3">
				<Button variant="ghost" size="sm" onClick={() => router.back()}>
					<ArrowLeft className="h-4 w-4" />
				</Button>
				<div>
					<h1 className="font-bold text-2xl tracking-tight">
						Adicionar cliente
					</h1>
					<p className="text-muted-foreground">
						Cadastre o cliente e convide o contato para o primeiro acesso.
					</p>
				</div>
			</div>

			<Form {...form}>
				<form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
					<Card>
						<CardHeader>
							<CardTitle className="text-lg">Empresa do cliente</CardTitle>
							<CardDescription>Dados da empresa cliente.</CardDescription>
						</CardHeader>
						<CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-6">
							{isAdmin && (
								<FormField
									control={form.control}
									name="representativeCompanyId"
									render={({ field }) => (
										<FormItem className="sm:col-span-6">
											<FormLabel>Agência (representante) *</FormLabel>
											<Select
												value={field.value}
												onValueChange={(v) => {
													field.onChange(v);
													form.setValue("supplierCompanyId", "");
												}}
											>
												<FormControl>
													<SelectTrigger className="w-full">
														<SelectValue placeholder="Qual agência representa este cliente?" />
													</SelectTrigger>
												</FormControl>
												<SelectContent>
													{agencies.map((a) => (
														<SelectItem key={a.id} value={a.id}>
															{a.name}
														</SelectItem>
													))}
												</SelectContent>
											</Select>
											<FormMessage />
										</FormItem>
									)}
								/>
							)}
							<FormField
								control={form.control}
								name="supplierCompanyId"
								render={({ field }) => (
									<FormItem className="sm:col-span-6">
										<FormLabel>Fornecedor *</FormLabel>
										<Select
											value={field.value}
											onValueChange={field.onChange}
											disabled={isAdmin && !agencyId}
										>
											<FormControl>
												<SelectTrigger className="w-full">
													<SelectValue
														placeholder={
															isAdmin && !agencyId
																? "Escolha a agência primeiro"
																: "Para qual fornecedor é este cliente?"
														}
													/>
												</SelectTrigger>
											</FormControl>
											<SelectContent>
												{availableSuppliers.map((s) => (
													<SelectItem key={s.id} value={s.id}>
														{s.name}
													</SelectItem>
												))}
											</SelectContent>
										</Select>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name="cnpj"
								render={({ field }) => (
									<FormItem className="sm:col-span-2">
										<FormLabel>CNPJ</FormLabel>
										<div className="relative">
											<FormControl>
												<MaskedInput
													mask="cnpj"
													placeholder="00.000.000/0000-00"
													value={field.value ?? ""}
													onChange={(v) => {
														field.onChange(v);
														runCnpjLookup(v);
													}}
												/>
											</FormControl>
											{cnpjLoading && (
												<Loader2 className="absolute right-3 top-2.5 h-4 w-4 animate-spin text-muted-foreground" />
											)}
										</div>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name="companyName"
								render={({ field }) => (
									<FormItem className="sm:col-span-4">
										<FormLabel>Nome da Empresa *</FormLabel>
										<FormControl>
											<Input placeholder="Nome do cliente" {...field} />
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name="zipCode"
								render={({ field }) => (
									<FormItem className="sm:col-span-2">
										<FormLabel>CEP</FormLabel>
										<div className="relative">
											<FormControl>
												<MaskedInput
													mask="cep"
													placeholder="00000-000"
													value={field.value ?? ""}
													onChange={(v) => {
														field.onChange(v);
														runCepLookup(v);
													}}
												/>
											</FormControl>
											{cepLoading && (
												<Loader2 className="absolute right-3 top-2.5 h-4 w-4 animate-spin text-muted-foreground" />
											)}
										</div>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name="street"
								render={({ field }) => (
									<FormItem className="sm:col-span-3">
										<FormLabel>Endereço</FormLabel>
										<FormControl>
											<Input placeholder="Logradouro" {...field} />
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name="number"
								render={({ field }) => (
									<FormItem className="sm:col-span-1">
										<FormLabel>Número</FormLabel>
										<FormControl>
											<Input placeholder="Nº" {...field} />
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name="neighborhood"
								render={({ field }) => (
									<FormItem className="sm:col-span-3">
										<FormLabel>Bairro</FormLabel>
										<FormControl>
											<Input placeholder="Bairro" {...field} />
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name="city"
								render={({ field }) => (
									<FormItem className="sm:col-span-2">
										<FormLabel>Cidade</FormLabel>
										<FormControl>
											<Input placeholder="Cidade" {...field} />
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name="state"
								render={({ field }) => (
									<FormItem className="sm:col-span-1">
										<FormLabel>UF</FormLabel>
										<FormControl>
											<Input
												placeholder="UF"
												maxLength={2}
												{...field}
												onChange={(e) =>
													field.onChange(e.target.value.toUpperCase())
												}
											/>
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
						</CardContent>
					</Card>

					<Card>
						<CardHeader>
							<CardTitle className="text-lg">
								Contato (primeiro acesso)
							</CardTitle>
							<CardDescription>
								Quem vai acessar o sistema pelo cliente.
							</CardDescription>
						</CardHeader>
						<CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-6">
							<FormField
								control={form.control}
								name="userName"
								render={({ field }) => (
									<FormItem className="sm:col-span-3">
										<FormLabel>Nome do Contato *</FormLabel>
										<FormControl>
											<Input placeholder="Nome" {...field} />
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name="userEmail"
								render={({ field }) => (
									<FormItem className="sm:col-span-3">
										<FormLabel>E-mail do Contato *</FormLabel>
										<FormControl>
											<Input
												type="email"
												placeholder="contato@empresa.com"
												{...field}
											/>
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name="userPhone"
								render={({ field }) => (
									<FormItem className="sm:col-span-3">
										<FormLabel>Telefone</FormLabel>
										<FormControl>
											<MaskedInput
												mask="phone"
												placeholder="(00) 00000-0000"
												{...field}
											/>
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
						</CardContent>
					</Card>

					<div className="flex justify-end gap-2">
						<Button
							type="button"
							variant="outline"
							onClick={() => router.push("/supplier/clients")}
						>
							Cancelar
						</Button>
						<Button type="submit" disabled={form.formState.isSubmitting}>
							<Save className="mr-2 h-4 w-4" />
							{form.formState.isSubmitting
								? "Salvando..."
								: "Adicionar cliente"}
						</Button>
					</div>
				</form>
			</Form>
		</div>
	);
}
