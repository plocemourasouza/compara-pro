"use client";

import { useId, useState } from "react";
import { toast } from "sonner";
import {
	AlertDialog,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
	AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

interface PreOrderCancelPanelProps {
	preOrderId: string;
	onDone: () => void;
	/** Chamado em conflito (409), para recarregar o status real do pedido. */
	onFailed?: () => void;
}

export function PreOrderCancelPanel({
	preOrderId,
	onDone,
	onFailed,
}: PreOrderCancelPanelProps) {
	const reasonId = useId();
	const [open, setOpen] = useState(false);
	const [reason, setReason] = useState("");
	const [submitting, setSubmitting] = useState(false);

	async function submit() {
		setSubmitting(true);
		try {
			const trimmed = reason.trim();
			const response = await fetch(`/api/pre-order/${preOrderId}/cancel`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(trimmed ? { reason: trimmed } : {}),
			});
			if (!response.ok) {
				const body: { error?: string } = await response
					.json()
					.catch(() => ({}));
				toast.error(body.error ?? "Não foi possível cancelar o pedido");
				if (response.status === 409) onFailed?.();
				return;
			}
			setOpen(false);
			setReason("");
			onDone();
		} catch {
			toast.error("Não foi possível cancelar o pedido");
		} finally {
			setSubmitting(false);
		}
	}

	return (
		<AlertDialog open={open} onOpenChange={setOpen}>
			<AlertDialogTrigger asChild>
				<Button variant="outline">Cancelar pedido</Button>
			</AlertDialogTrigger>
			<AlertDialogContent>
				<AlertDialogHeader>
					<AlertDialogTitle>Cancelar este pedido?</AlertDialogTitle>
					<AlertDialogDescription>
						O representante será avisado. Só é possível cancelar enquanto o
						pedido está em análise.
					</AlertDialogDescription>
				</AlertDialogHeader>
				<div className="space-y-2">
					<Label htmlFor={reasonId}>Motivo (opcional)</Label>
					<Textarea
						id={reasonId}
						value={reason}
						maxLength={1000}
						onChange={(event) => setReason(event.target.value)}
					/>
				</div>
				<AlertDialogFooter>
					<AlertDialogCancel disabled={submitting}>Voltar</AlertDialogCancel>
					<Button variant="destructive" onClick={submit} disabled={submitting}>
						{submitting ? "Cancelando..." : "Confirmar cancelamento"}
					</Button>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	);
}
