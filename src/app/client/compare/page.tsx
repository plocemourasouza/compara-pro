import { redirect } from "next/navigation";
import { dashboardForArea } from "@/lib/area";
import { getCurrentUser } from "@/lib/auth-server";
import CompareClient from "./compare-client";

export default async function ComparePage({
	searchParams,
}: {
	searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
	const user = await getCurrentUser();

	if (!user) {
		redirect("/auth/login");
	}

	if (user.area !== "CLIENT") {
		redirect(dashboardForArea(user.area));
	}

	const { uploadId } = await searchParams;
	const initialUploadId =
		typeof uploadId === "string" && uploadId ? uploadId : undefined;

	return <CompareClient user={user} initialUploadId={initialUploadId} />;
}
