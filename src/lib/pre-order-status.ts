export const PRE_ORDER_STATUS_LABEL: Record<string, string> = {
	ACTIVE: "Em análise",
	FINALIZED: "Confirmado",
	REJECTED: "Recusado",
	PARTIAL: "Parcial",
	CANCELLED: "Cancelado",
	EXPIRED: "Expirado",
};

const MUTED = "bg-muted text-muted-foreground";

export const PRE_ORDER_STATUS_BADGE: Record<string, string> = {
	ACTIVE: "bg-primary/10 text-primary",
	FINALIZED: "bg-success/10 text-success",
	REJECTED: "bg-destructive/10 text-destructive",
	PARTIAL: "bg-warning/10 text-warning",
	CANCELLED: MUTED,
	EXPIRED: MUTED,
};

export const PRE_ORDER_ITEM_STATUS_LABEL: Record<string, string> = {
	PENDING: "Em análise",
	ACCEPTED: "Atendido",
	NOT_FULFILLED: "Não atendido",
};

export function preOrderStatusLabel(status: string): string {
	return PRE_ORDER_STATUS_LABEL[status] ?? status;
}

export function preOrderStatusBadge(status: string): string {
	return PRE_ORDER_STATUS_BADGE[status] ?? MUTED;
}

const FORECAST = new Intl.DateTimeFormat("pt-BR", {
	timeZone: "UTC",
	day: "2-digit",
	month: "2-digit",
	year: "numeric",
});

/** Formats a stored delivery date (`YYYY-MM-DD` or ISO timestamp) as dd/mm/aaaa, in UTC. */
export function formatForecast(isoDate: string | null | undefined): string {
	if (!isoDate) return "";
	const date = new Date(
		/^\d{4}-\d{2}-\d{2}$/.test(isoDate) ? `${isoDate}T00:00:00Z` : isoDate,
	);
	return Number.isNaN(date.getTime()) ? "" : FORECAST.format(date);
}
