"use client";

import { format, startOfToday } from "date-fns";
import { ptBR } from "date-fns/locale";
import { Calendar as CalendarIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@/components/ui/popover";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

export interface ResponsePanelItem {
	id: string;
	name: string;
	quantity?: number;
}

interface PreOrderResponsePanelProps {
	preOrderId: string;
	items: ResponsePanelItem[];
	onDone: () => void;
	/** Chamado em conflito (409), para recarregar o status real do pedido. */
	onFailed?: () => void;
}

type Mode = "CONFIRM" | "PARTIAL" | "REJECT";

const MODES: Array<{ value: Mode; label: string; submit: string }> = [
	{ value: "CONFIRM", label: "Confirmar", submit: "Confirmar pedido" },
	{
		value: "PARTIAL",
		label: "Confirmar parcialmente",
		submit: "Confirmar parcialmente",
	},
	{ value: "REJECT", label: "Recusar", submit: "Recusar pedido" },
];

export function PreOrderResponsePanel({
	preOrderId,
	items,
	onDone,
	onFailed,
}: PreOrderResponsePanelProps) {
	const uid = useId();
	const [mode, setMode] = useState<Mode>("CONFIRM");
	const [date, setDate] = useState<Date | undefined>();
	const [dateOpen, setDateOpen] = useState(false);
	const [note, setNote] = useState("");
	const [rejectReason, setRejectReason] = useState("");
	const [accepted, setAccepted] = useState<Set<string>>(
		() => new Set(items.map((item) => item.id)),
	);
	const [reasons, setReasons] = useState<Record<string, string>>({});
	const [submitting, setSubmitting] = useState(false);

	const acceptedCount = accepted.size;
	const partialValid = acceptedCount >= 1 && acceptedCount < items.length;
	const needsDate = mode !== "REJECT";

	const valid =
		mode === "REJECT"
			? rejectReason.trim().length > 0
			: Boolean(date) && (mode === "CONFIRM" || partialValid);

	function toggleItem(id: string, checked: boolean) {
		setAccepted((prev) => {
			const next = new Set(prev);
			if (checked) next.add(id);
			else next.delete(id);
			return next;
		});
	}

	function buildBody(): Record<string, unknown> {
		const deliveryForecast = date ? format(date, "yyyy-MM-dd") : "";
		const trimmedNote = note.trim();
		if (mode === "REJECT") {
			return { action: "REJECT", reason: rejectReason.trim() };
		}
		if (mode === "CONFIRM") {
			return {
				action: "CONFIRM",
				deliveryForecast,
				...(trimmedNote ? { note: trimmedNote } : {}),
			};
		}
		return {
			action: "PARTIAL",
			deliveryForecast,
			acceptedItemIds: items
				.filter((item) => accepted.has(item.id))
				.map((item) => item.id),
			notFulfilled: items
				.filter((item) => !accepted.has(item.id))
				.map((item) => {
					const reason = reasons[item.id]?.trim();
					return reason ? { itemId: item.id, reason } : { itemId: item.id };
				}),
			...(trimmedNote ? { note: trimmedNote } : {}),
		};
	}

	async function submit() {
		if (!valid) return;
		setSubmitting(true);
		try {
			const response = await fetch(`/api/pre-order/${preOrderId}/respond`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(buildBody()),
			});
			if (!response.ok) {
				const data: { error?: string } = await response
					.json()
					.catch(() => ({}));
				toast.error(data.error ?? "Não foi possível responder ao pedido");
				if (response.status === 409) onFailed?.();
				return;
			}
			onDone();
		} catch {
			toast.error("Não foi possível responder ao pedido");
		} finally {
			setSubmitting(false);
		}
	}

	const current = MODES.find((m) => m.value === mode);

	return (
		<div className="space-y-4">
			<RadioGroup
				value={mode}
				onValueChange={(value) => setMode(value as Mode)}
				className="grid gap-2 sm:grid-cols-3"
				aria-label="Resposta ao pedido"
			>
				{MODES.map((m) => (
					<Label
						key={m.value}
						htmlFor={`${uid}-${m.value}`}
						className={cn(
							"flex cursor-pointer items-center gap-2 rounded-md border border-border px-3 py-2 text-sm",
							mode === m.value && "border-primary bg-primary/5",
						)}
					>
						<RadioGroupItem value={m.value} id={`${uid}-${m.value}`} />
						{m.label}
					</Label>
				))}
			</RadioGroup>

			{needsDate && (
				<div className="space-y-2">
					<Label htmlFor={`${uid}-date`}>Previsão de entrega</Label>
					<Popover open={dateOpen} onOpenChange={setDateOpen}>
						<PopoverTrigger asChild>
							<Button
								id={`${uid}-date`}
								variant="outline"
								className={cn(
									"w-full justify-start text-left font-normal sm:w-64",
									!date && "text-muted-foreground",
								)}
								aria-label="Selecionar previsão de entrega"
							>
								<CalendarIcon className="mr-2 size-4" aria-hidden />
								{date
									? format(date, "dd/MM/yyyy", { locale: ptBR })
									: "Selecione a data"}
							</Button>
						</PopoverTrigger>
						<PopoverContent className="w-auto p-0" align="start">
							<Calendar
								mode="single"
								selected={date}
								onSelect={(next) => {
									setDate(next);
									if (next) setDateOpen(false);
								}}
								disabled={{ before: startOfToday() }}
								locale={ptBR}
								autoFocus
							/>
						</PopoverContent>
					</Popover>
				</div>
			)}

			{mode === "PARTIAL" && (
				<fieldset className="space-y-3">
					<legend className="text-sm font-medium">
						Itens que serão entregues ({acceptedCount}/{items.length})
					</legend>
					{!partialValid && (
						<p className="text-sm text-muted-foreground">
							Marque ao menos um item e desmarque ao menos um. Para atender
							todos, use Confirmar.
						</p>
					)}
					<ul className="space-y-2">
						{items.map((item) => {
							const checked = accepted.has(item.id);
							return (
								<li
									key={item.id}
									className="rounded-md border border-border p-3"
								>
									<div className="flex items-center gap-2">
										<Checkbox
											id={`${uid}-item-${item.id}`}
											checked={checked}
											aria-label={item.name}
											onCheckedChange={(value) =>
												toggleItem(item.id, value === true)
											}
										/>
										<Label htmlFor={`${uid}-item-${item.id}`}>
											{item.name}
											{item.quantity != null && (
												<span className="ml-2 text-muted-foreground">
													Qtd. {item.quantity}
												</span>
											)}
										</Label>
									</div>
									{!checked && (
										<div className="mt-2 space-y-1">
											<Label
												htmlFor={`${uid}-reason-${item.id}`}
												className="text-xs text-muted-foreground"
											>
												Motivo (opcional) — {item.name}
											</Label>
											<Input
												id={`${uid}-reason-${item.id}`}
												value={reasons[item.id] ?? ""}
												maxLength={1000}
												onChange={(event) =>
													setReasons((prev) => ({
														...prev,
														[item.id]: event.target.value,
													}))
												}
											/>
										</div>
									)}
								</li>
							);
						})}
					</ul>
				</fieldset>
			)}

			{mode !== "REJECT" && (
				<div className="space-y-2">
					<Label htmlFor={`${uid}-note`}>Observação (opcional)</Label>
					<Textarea
						id={`${uid}-note`}
						value={note}
						maxLength={1000}
						onChange={(event) => setNote(event.target.value)}
					/>
				</div>
			)}

			{mode === "REJECT" && (
				<div className="space-y-2">
					<Label htmlFor={`${uid}-reject`}>Motivo da recusa</Label>
					<Textarea
						id={`${uid}-reject`}
						value={rejectReason}
						maxLength={1000}
						required
						onChange={(event) => setRejectReason(event.target.value)}
					/>
				</div>
			)}

			<Button
				onClick={submit}
				disabled={!valid || submitting}
				variant={mode === "REJECT" ? "destructive" : "default"}
			>
				{submitting ? "Enviando..." : current?.submit}
			</Button>
		</div>
	);
}
