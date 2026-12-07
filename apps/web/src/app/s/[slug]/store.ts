export interface StoreProduct { id: string; name: string; description: string | null; imageUrls: string[]; price: string; canCheckout: boolean }
export interface Store { name: string; slug: string; description: string | null; logoUrl: string | null; primaryColor: string | null; whatsappEnabled: boolean; products: StoreProduct[] }
export const accent = (s: Store | null) => (s?.primaryColor && /^#[0-9a-f]{3,8}$/i.test(s.primaryColor) ? s.primaryColor : "#16181d");
