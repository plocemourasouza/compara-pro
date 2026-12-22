import { redirect } from "next/navigation";
import NotificationsClient from "@/app/client/notifications/notifications-client";
import { dashboardForArea } from "@/lib/area";
import { requireAuth } from "@/lib/auth-server";

export default async function AdminNotificationsPage() {
	const user = await requireAuth();

	if (user.area !== "ADMIN") {
		redirect(dashboardForArea(user.area));
	}

	return <NotificationsClient />;
}
