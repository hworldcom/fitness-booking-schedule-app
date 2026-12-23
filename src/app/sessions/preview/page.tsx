import { redirect } from "next/navigation";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ view?: string | string[] }>;
}) {
  const { view } = await searchParams;
  redirect(view === "requests" ? "/sessions#booking-requests" : "/sessions");
}
