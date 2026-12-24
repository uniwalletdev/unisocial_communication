import { redirect } from "next/navigation";

/** Old address, kept for bookmarks: this page is now split into Menu and Orders. */
export default async function OldStorePage({ params }: { params: Promise<{ id: string }> }) {
  redirect(`/clients/${(await params).id}/orders`);
}
