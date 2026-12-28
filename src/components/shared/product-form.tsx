"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowLeft, Save } from "lucide-react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { UnitCombobox } from "@/components/shared/unit-combobox";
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
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";
import { masks } from "@/lib/utils/masks";
import {
	type ProductFormValues,
	productFormSchema,
} from "@/lib/validations/product";

interface CompanyOption {
	id: string;
	name: string;
	type: string;
}

interface ProductFormProps {
	mode: "create" | "edit";
	productId?: string;
	/** When true, render the company/supplier selector (ADMIN or REPRESENTATIVE). */
	showCompanySelect: boolean;
	/** Label for the selector (e.g. "Empresa *" or "Fornecedor *"). */
	companyLabel?: string;
	/** Companies (admin) or represented suppliers (representative) for the selector. */
	companies?: CompanyOption[];
	/** Where to return after submit / cancel. */
	listHref: string;
	defaultValues?: Partial<ProductFormValues>;
	/** Read-only block under the editable fields. */
	catalogInfo?: React.ReactNode;
}

const EMPTY_DEFAULTS: ProductFormValues = {
	code: "",
	sku: "",
	name: "",
	price: "",
	description: "",
	category: "",
	unit: "",
	companyId: "",
};

export function ProductForm({
	mode,
	productId,
	showCompanySelect,
	companyLabel = "Empresa *",
	companies = [],
	listHref,
	defaultValues,
	catalogInfo,
}: ProductFormProps) {
	const router = useRouter();
	const isEdit = mode === "edit";
	const initialValues: ProductFormValues = {
		...EMPTY_DEFAULTS,
		...defaultValues,
		// preço numérico ("0.5") -> máscara de moeda ("0,50")
		price: defaultValues?.price
			? masks.currency(
					String(
						Math.round(
							Number(String(defaultValues.price).replace(",", ".")) * 100,
						),
					),
				)
			: "",
		unit: defaultValues?.unit ? defaultValues.unit.toUpperCase() : "",
	};
	const form = useForm<ProductFormValues>({
		resolver: zodResolver(productFormSchema),
		defaultValues: initialValues,
	});

	const onSubmit = async (values: ProductFormValues) => {
		const url = isEdit ? `/api/products/${productId}` : "/api/products";
		const method = isEdit ? "PUT" : "POST";
		const body = {
			code: values.code || undefined,
			sku: values.sku || undefined,
			name: values.name,
			price: masks.parseCurrency(values.price ?? ""),
			description: values.description || undefined,
			category: values.category || undefined,
			unit: values.unit || undefined,
			companyId: values.companyId,
		};

		try {
			const response = await fetch(url, {
				method,
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(body),
			});

			if (response.ok) {
				toast.success(
					isEdit
						? "Produto atualizado com sucesso!"
						: "Produto criado com sucesso!",
				);
				router.push(listHref);
				router.refresh();
				return;
			}

			const data = await response.json();
			if (Array.isArray(data.details)) {
				for (const issue of data.details) {
					const field = issue.path?.[0];
					if (field) {
						form.setError(field as keyof ProductFormValues, {
							message: issue.message,
						});
					}
				}
			}
			toast.error(data.error || "Erro ao salvar produto");
		} catch (error) {
			console.error("Error saving product:", error);
			toast.error("Erro ao salvar produto");
		}
	};

	const isSubmitting = form.formState.isSubmitting;

	return (
		<div className="space-y-6">
			<div className="flex items-center gap-3">
				<Button variant="ghost" size="sm" onClick={() => router.back()}>
					<ArrowLeft className="h-4 w-4" />
				</Button>
				<div>
					<h1 className="text-2xl font-bold tracking-tight">
						{isEdit ? "Editar Produto" : "Criar Novo Produto"}
					</h1>
					<p className="text-muted-foreground">
						{isEdit
							? "Atualize os dados do produto"
							: "Preencha os dados para criar um produto"}
					</p>
				</div>
			</div>

			<Form {...form}>
				<form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
					<Card>
						<CardHeader>
							<CardTitle className="text-lg">Dados do Produto</CardTitle>
							<CardDescription>
								Informações de catálogo e precificação.
							</CardDescription>
						</CardHeader>
						<CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-6">
							<FormField
								control={form.control}
								name="code"
								render={({ field }) => (
									<FormItem className="sm:col-span-3">
										<FormLabel>Código</FormLabel>
										<FormControl>
											<Input placeholder="Código do produto" {...field} />
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name="sku"
								render={({ field }) => (
									<FormItem className="sm:col-span-3">
										<FormLabel>SKU</FormLabel>
										<FormControl>
											<Input placeholder="SKU do produto" {...field} />
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name="name"
								render={({ field }) => (
									<FormItem className="sm:col-span-4">
										<FormLabel>Nome do Produto *</FormLabel>
										<FormControl>
											<Input placeholder="Nome do produto" {...field} />
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name="price"
								render={({ field }) => (
									<FormItem className="sm:col-span-2">
										<FormLabel>Preço</FormLabel>
										<div className="relative">
											<span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm text-muted-foreground">
												R$
											</span>
											<FormControl>
												<Input
													inputMode="numeric"
													placeholder="0,00"
													className="pl-9"
													{...field}
													onChange={(e) =>
														field.onChange(masks.currency(e.target.value))
													}
												/>
											</FormControl>
										</div>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name="unit"
								render={({ field }) => (
									<FormItem
										className={
											showCompanySelect ? "sm:col-span-2" : "sm:col-span-3"
										}
									>
										<FormLabel>Unidade</FormLabel>
										<UnitCombobox
											value={field.value ?? ""}
											onChange={field.onChange}
										/>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name="category"
								render={({ field }) => (
									<FormItem
										className={
											showCompanySelect ? "sm:col-span-2" : "sm:col-span-3"
										}
									>
										<FormLabel>Categoria</FormLabel>
										<FormControl>
											<Input placeholder="Categoria do produto" {...field} />
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
							{showCompanySelect && (
								<FormField
									control={form.control}
									name="companyId"
									render={({ field }) => (
										<FormItem className="sm:col-span-2">
											<FormLabel>{companyLabel}</FormLabel>
											<Select
												value={field.value}
												onValueChange={field.onChange}
											>
												<FormControl>
													<SelectTrigger className="w-full">
														<SelectValue placeholder="Selecione" />
													</SelectTrigger>
												</FormControl>
												<SelectContent>
													{companies.map((company) => (
														<SelectItem key={company.id} value={company.id}>
															{company.name}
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
								name="description"
								render={({ field }) => (
									<FormItem className="sm:col-span-6">
										<FormLabel>Descrição</FormLabel>
										<FormControl>
											<Textarea
												placeholder="Descrição do produto"
												rows={3}
												{...field}
											/>
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
						</CardContent>
					</Card>

					{catalogInfo}

					<Separator />

					<div className="flex justify-end gap-2">
						<Button
							type="button"
							variant="outline"
							onClick={() => router.push(listHref)}
							disabled={isSubmitting}
						>
							Cancelar
						</Button>
						<Button type="submit" disabled={isSubmitting}>
							<Save className="mr-2 h-4 w-4" />
							{isSubmitting
								? "Salvando..."
								: isEdit
									? "Salvar Alterações"
									: "Criar Produto"}
						</Button>
					</div>
				</form>
			</Form>
		</div>
	);
}
