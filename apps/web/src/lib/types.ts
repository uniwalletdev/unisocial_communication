export type Role = "OWNER" | "MANAGER" | "APPROVER" | "VIEWER";
export interface Me { id: string; email: string; name: string; platformRole: "ADMIN" | "STAFF" | "NONE"; memberships: { role: Role; tenant: { id: string; name: string; slug: string } }[] }
export interface Tenant {
  id: string; name: string; slug: string; industry: string | null; country: string | null; currency: string; timezone: string;
  status: string; plan: string; autopilotLevel: "MANUAL" | "ASSISTED" | "AUTOPILOT"; modules: string[]; whatsappNumber: string | null;
  brand?: Brand | null; myRole?: Role; counts?: Record<string, number>;
}
export interface Brand { description: string | null; audience: string | null; toneOfVoice: string | null; primaryColor: string | null; logoUrl: string | null; keywords: string[]; bannedWords: string[]; hashtags: string[] }
export interface SocialAccount { id: string; platform: string; handle: string; displayName: string | null; avatarUrl: string | null; status: string; lastError: string | null; connectedAt: string }
export interface PublishJob { id: string; status: string; scheduledAt: string; externalUrl: string | null; error: string | null; socialAccount: { platform: string; handle: string } }
export interface ContentItem {
  id: string; type: string; title: string; caption: string; hashtags: string[]; mediaUrls: string[]; reelScript: string | null;
  status: string; source: "MANUAL" | "AI"; rejectReason: string | null; createdAt: string; productId: string | null;
  product?: { id: string; name: string } | null; variants: { platform: string; caption: string; hashtags: string[] }[]; publishJobs: PublishJob[];
}
export interface Product { id: string; name: string; description: string | null; priceMinor: number; currency: string; imageUrls: string[]; active: boolean; externalCheckoutUrl: string | null }
export interface Order { id: string; status: string; channel: string; quantity: number; amountMinor: number; currency: string; customerName: string | null; createdAt: string; product: { name: string } | null; link: { code: string; platform: string | null } | null }
