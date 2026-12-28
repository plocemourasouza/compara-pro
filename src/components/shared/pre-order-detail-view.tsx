"use client";

import { ArrowLeft, Clock, Package } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { PreOrderCancelPanel } from "@/components/shared/pre-order-cancel-panel";
import { PreOrderResponsePanel } from "@/components/shared/pre-order-response-panel";
import {
	PRE_ORDER_STATUS,
	type PreOrder,
	type PreOrderItem,
} from "@/components/shared/pre-order-table";
import { ProductIdentity } from "@/components/shared/product-identity";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@/components/ui/table";
import {
	formatForecast,
	PRE_ORDER_ITEM_STATUS_LABEL,
} from "@/lib/pre-order-status";
import { formatters } from "@/lib/utils/masks";

type PreOrderDetail = PreOrder & { items: PreOrderItem[] };

interface PreOrderDetailViewProps {
	preOrderId: string;
	/** Show the response panel (representative on ACTIVE orders). */
	canRespond?: boolean;
	/** Show the cancel panel (buyer on ACTIVE orders). */
	canCancel?: boolean;
	backHref: string;
}

export function PreOrderDetailView({
	preOrderId,
	canRespond = false,
	canCancel = false,
	backHref,
}: PreOrderDetailViewProps) {
	const router = useRouter();
	const [preOrder, setPreOrder] = useState<PreOrderDetail | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);

	const [reloadKey, setReloadKey] = useState(0);

	// biome-ignore lint/correctness/useExhaustiveDependencies: reloadKey is the refetch trigger
	useEffect(() => {
		let active = true;
		setError(null);
		fetch(`/api/pre-order/${preOrderId}`)
			.then((res) =>
				res.ok ? res.json() : Promise.reject(new Error(String(res.status))),
			)
			.then((data) => {
				if (active) setPreOrder(data.preOrder ?? null);
			})
			.catch(() => {
				if (active) setError("Pedido não encontrado ou acesso negado.");
			})
			.finally(() => {
				if (active) setLoading(false);
			});
		return () => {
			active = false;
		};
	}, [preOrderId, reloadKey]);

	const refetch = () => setReloadKey((k) => k + 1);

	const items = preOrder?.items ?? [];

	const savings = useMemo(() => {
		let total = 0;
		for (const it of items) {
			if (it.baselinePrice == null) continue;
			const delta = it.baselinePrice - it.price;
			if (delta > 0) total += delta * it.quantity;
		}
		return total;
	}, [items]);

	const isActive = preOrder?.status === "ACTIVE";
	const showResponse = canRespond && isActive;
	const showCancel = canCancel && isActive;
	const showItemStatus =
		preOrder?.status === "FINALIZED" || preOrder?.status === "PARTIAL";
	const notFulfilled = items.filter((it) => it.status === "NOT_FULFILLED");

	return (
		<div className="flex min-h-0 flex-1 flex-col gap-6">
			<div className="flex items-center gap-3">
				<Button
					variant="outline"
					size="sm"
					onClick={() => router.push(backHref)}
				>
					<ArrowLeft className="mr-2 h-4 w-4" />
					Voltar
				</Button>
				<div className="flex items-center gap-3">
					<h1 className="text-2xl font-bold tracking-tight">
						Pedido {preOrder ? `#${preOrder.id.slice(-8)}` : ""}
					</h1>
					{preOrder && (
						<Badge className={PRE_ORDER_STATUS[preOrder.status].className}>
							{PRE_ORDER_STATUS[preOrder.status].label}
						</Badge>
					)}
				</div>
			</div>

			{loading ? (
				<div className="flex flex-1 items-center justify-center py-12">
					<Clock className="h-6 w-6 animate-spin text-primary" />
				</div>
			) : error || !preOrder ? (
				<Card>
					<CardContent className="py-12 text-center text-sm text-muted-foreground">
						{error ?? "Pedido não encontrado."}
					</CardContent>
				</Card>
			) : (
				<>
					<Card>
						<CardHeader>
							<CardTitle>Resumo</CardTitle>
						</CardHeader>
						<CardContent>
							<dl className="grid grid-cols-1 gap-x-8 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
								<Field label="Cliente" value={preOrder.client.name} />
								<Field label="Fornecedor" value={preOrder.supplier.name} />
								{preOrder.representative && (
									<Field
										label="Representante"
										value={preOrder.representative.name}
									/>
								)}
								<Field
									label="Status"
									value={
										<Badge
											className={PRE_ORDER_STATUS[preOrder.status].className}
										>
											{PRE_ORDER_STATUS[preOrder.status].label}
										</Badge>
									}
								/>
								<Field label="Itens" value={`${preOrder.itemCount} item(ns)`} />
								<Field
									label="Quantidade"
									value={`${preOrder.totalQuantity} unidade(s)`}
								/>
								<Field
									label="Valor total"
									value={
										preOrder.totalAmount ? (
											<span className="font-semibold text-foreground">
												{formatters.currency(preOrder.totalAmount)}
											</span>
										) : (
											"—"
										)
									}
								/>
								{savings > 0 && (
									<Field
										label="Economia"
										value={
											<span className="font-semibold text-emerald-600">
												{formatters.currency(savings)}
											</span>
										}
									/>
								)}
								<Field
									label="Criado em"
									value={formatters.datetime(preOrder.createdAt)}
								/>
								{preOrder.respondedAt && (
									<Field
										label="Respondido em"
										value={formatters.datetime(preOrder.respondedAt)}
									/>
								)}
								{preOrder.deliveryForecast && (
									<Field
										label="Previsão de entrega"
										value={
											<span className="font-semibold text-foreground">
												{formatForecast(preOrder.deliveryForecast)}
											</span>
										}
									/>
								)}
								{preOrder.status === "PARTIAL" &&
									preOrder.acceptedAmount != null && (
										<Field
											label="Total atendido"
											value={
												<span className="font-semibold text-foreground">
													{formatters.currency(preOrder.acceptedAmount)}
												</span>
											}
										/>
									)}
								{preOrder.cancelledAt && (
									<Field
										label="Cancelado em"
										value={formatters.datetime(preOrder.cancelledAt)}
									/>
								)}
								{preOrder.responseNote && (
									<TextField
										label="Observação do representante"
										value={preOrder.responseNote}
									/>
								)}
								{preOrder.rejectionReason && (
									<TextField
										label="Motivo da recusa"
										value={preOrder.rejectionReason}
									/>
								)}
								{preOrder.cancelReason && (
									<TextField
										label="Motivo do cancelamento"
										value={preOrder.cancelReason}
									/>
								)}
								{preOrder.notes && (
									<div className="sm:col-span-2 lg:col-span-3">
										<dt className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
											Observações
										</dt>
										<dd className="mt-1 text-sm leading-relaxed text-foreground">
											{preOrder.notes}
										</dd>
									</div>
								)}
							</dl>
						</CardContent>
					</Card>

					<Card className="flex min-h-0 flex-1 flex-col">
						<CardHeader>
							<CardTitle className="flex items-center gap-2">
								<Package className="size-4 text-muted-foreground" />
								Itens
							</CardTitle>
						</CardHeader>
						<CardContent className="flex min-h-0 flex-1 flex-col">
							{items.length > 0 ? (
								<div className="overflow-hidden rounded-lg border">
									<Table>
										<TableHeader>
											<TableRow className="bg-muted hover:bg-muted">
												<TableHead>Produto</TableHead>
												<TableHead className="text-right">Qtd</TableHead>
												<TableHead className="text-right">Preço</TableHead>
												<TableHead className="text-right">Subtotal</TableHead>
												{showItemStatus && <TableHead>Situação</TableHead>}
											</TableRow>
										</TableHeader>
										<TableBody>
											{items.map((item) => (
												<TableRow key={item.id}>
													<TableCell>
														<ProductIdentity
															name={item.name}
															brand={item.brand}
															packaging={item.packaging}
															imageUrl={item.imageUrl}
														>
															{(item.sku || item.code) && (
																<span className="block font-mono text-xs text-muted-foreground">
																	{item.sku || item.code}
																</span>
															)}
														</ProductIdentity>
													</TableCell>
													<TableCell className="text-right tabular-nums">
														{item.quantity}
													</TableCell>
													<TableCell className="text-right tabular-nums">
														{formatters.currency(item.price)}
													</TableCell>
													<TableCell className="text-right font-medium tabular-nums">
														{formatters.currency(item.totalPrice)}
													</TableCell>
													{showItemStatus && (
														<TableCell>
															<ItemStatus item={item} />
														</TableCell>
													)}
												</TableRow>
											))}
										</TableBody>
									</Table>
								</div>
							) : (
								<p className="rounded-lg border border-dashed py-6 text-center text-sm text-muted-foreground">
									Sem itens para exibir.
								</p>
							)}
						</CardContent>
					</Card>

					{preOrder.status === "PARTIAL" &&
						notFulfilled.length > 0 &&
						preOrder.clientUploadId &&
						canCancel && (
							<Card>
								<CardContent className="flex flex-col gap-3 py-6 sm:flex-row sm:items-center sm:justify-between">
									<p className="text-sm text-muted-foreground">
										{notFulfilled.length} item(ns) não atendido(s). Refaça o
										pedido na comparação para outro fornecedor.
									</p>
									<Button asChild variant="outline">
										<Link
											href={`/client/compare?uploadId=${preOrder.clientUploadId}`}
										>
											Abrir comparação
										</Link>
									</Button>
								</CardContent>
							</Card>
						)}

					{showResponse && (
						<PreOrderResponsePanel
							preOrderId={preOrderId}
							items={items.map((it) => ({
								id: it.id,
								name: it.name,
								quantity: it.quantity,
							}))}
							onDone={refetch}
							onFailed={refetch}
						/>
					)}

					{showCancel && (
						<PreOrderCancelPanel
							preOrderId={preOrderId}
							onDone={refetch}
							onFailed={refetch}
						/>
					)}
				</>
			)}
		</div>
	);
}

function TextField({ label, value }: { label: string; value: string }) {
	return (
		<div className="sm:col-span-2 lg:col-span-3">
			<dt className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
				{label}
			</dt>
			<dd className="mt-1 whitespace-pre-line text-sm leading-relaxed text-foreground">
				{value}
			</dd>
		</div>
	);
}

function ItemStatus({ item }: { item: PreOrderItem }) {
	if (item.status === "NOT_FULFILLED") {
		return (
			<div>
				<Badge className="bg-muted text-muted-foreground">
					{PRE_ORDER_ITEM_STATUS_LABEL.NOT_FULFILLED}
				</Badge>
				{item.notFulfilledReason && (
					<div className="mt-1 text-xs text-muted-foreground">
						{item.notFulfilledReason}
					</div>
				)}
			</div>
		);
	}
	return (
		<Badge className="bg-success/10 text-success">
			{PRE_ORDER_ITEM_STATUS_LABEL.ACCEPTED}
		</Badge>
	);
}

function Field({ label, value }: { label: string; value: React.ReactNode }) {
	return (
		<div>
			<dt className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
				{label}
			</dt>
			<dd className="mt-1 text-sm leading-relaxed text-foreground">{value}</dd>
		</div>
	);
}
