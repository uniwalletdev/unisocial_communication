export default function StoreLayout({ children }: { children: React.ReactNode }) {
  return <div className="min-h-screen bg-white"><div className="mx-auto max-w-2xl px-4 py-6">{children}</div></div>;
}
