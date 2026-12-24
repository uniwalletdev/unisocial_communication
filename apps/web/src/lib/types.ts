export type Role = "OWNER" | "MANAGER" | "APPROVER" | "VIEWER";
export interface Me { id: string; email: string; name: string; platformRole: "ADMIN" | "STAFF" | "NONE"; memberships: { role: Role; tenant: { id: string; name: string; slug: string; modules: string[]; billingStatus: string | null; industry: string | null } }[] }
export interface Tenant {
  id: string; name: string; slug: string; industry: string | null; country: string | null; currency: string; timezone: string;
  status: string; plan: string; storeSettings?: StoreSettings | null; autopilotLevel: "MANUAL" | "ASSISTED" | "AUTOPILOT"; modules: string[]; whatsappNumber: string | null;
  billingStatus: "NONE" | "TRIALING" | "ACTIVE" | "PAST_DUE" | "CANCELED" | null; trialEndsAt: string | null; billingEndsAt: string | null; trialUsed: boolean;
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
export interface ProductOption { label: string; serves?: string; priceMinor: number }
export interface Product {
  id: string; name: string; description: string | null; priceMinor: number; currency: string; imageUrls: string[]; active: boolean; externalCheckoutUrl: string | null;
  category: string | null; options: ProductOption[] | null; allergens: string[]; sortOrder: number;
}
export type OrderStage = "NEW" | "DEPOSIT_PAID" | "CONFIRMED" | "DELIVERED" | "CANCELLED";
export interface OrderLine { productId: string; name: string; option: string | null; quantity: number; unitMinor: number }
export interface Order {
  id: string; ref: string; status: string; stage: OrderStage; channel: string; quantity: number; amountMinor: number; depositMinor: number | null; currency: string;
  customerName: string | null; customerPhone: string | null; createdAt: string; items: OrderLine[] | null;
  eventDate: string | null; guests: number | null; fulfilment: string | null; postcode: string | null; notes: string | null;
  product: { name: string } | null; link: { code: string; platform: string | null } | null;
}
export interface StoreSettings {
  askEventDetails: boolean; minNoticeDays: number; maxOrdersPerDay: number; depositPercent: number; minOrderMinor: number;
  deliveryInfo?: string; terms?: string;
}
