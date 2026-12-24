import { API_URL, ApiError, auth } from "./api";

const MAX_SIDE = 1600;

/** Shrinks a photo in the browser and makes it a JPEG, which every network accepts. */
async function toJpeg(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => null);
  if (!bitmap) throw new Error("We couldn't open that photo. Try another one, or take a screenshot of it.");
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.85));
  if (!blob) throw new Error("We couldn't prepare that photo. Please try another one.");
  return blob;
}

export async function uploadPhoto(tenantId: string, file: File): Promise<string> {
  const body = await toJpeg(file);
  const res = await fetch(`${API_URL}/v1/tenants/${tenantId}/media`, {
    method: "POST", headers: { "Content-Type": "image/jpeg", Authorization: `Bearer ${await auth.token()}` }, body,
  }).catch(() => null);
  const data = await res?.json().catch(() => ({}));
  if (!res?.ok) throw new ApiError(res?.status ?? 0, data?.message ?? "That photo didn't upload. Check your connection and try again.");
  return data.url as string;
}
