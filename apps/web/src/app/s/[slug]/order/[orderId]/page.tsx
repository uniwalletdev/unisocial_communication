"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Spinner } from "@/components/ui";
import { api, errorText } from "@/lib/api";

interface OrderStatus { id: string; status: string; product: string | null; quantity: number; amount: string }

export default function OrderPage() {
  const { slug, orderId } = useParams<{ slug: string; orderId: string }>();
  const [order, setOrder] = useState<OrderStatus | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let tries = 0;
    let timer: ReturnType<typeof setTimeout>;
    const check = () =>
      api<OrderStatus>(`/v1/public/stores/${slug}/orders/${orderId}`, { public: true })
        .then((o) => {
          setOrder(o);
          // payment confirmation can lag a few seconds behind the redirect
          if (o.status === "PENDING" && tries++ < 5) timer = setTimeout(check, 3000);
        })
        .catch((e) => setError(errorText(e)));
    check();
    return () => clearTimeout(timer);
  }, [slug, orderId]);

  if (error) return <p className="py-20 text-center text-muted">{error}</p>;
  if (!order) return <Spinner />;
  const paid = order.status === "PAID";

  return (
    <div className="py-16 text-center">
      <div className={`mx-auto grid h-14 w-14 place-items-center rounded-full text-2xl ${paid ? "bg-emerald-50 text-emerald-600" : "bg-amber-50 text-amber-600"}`}>{paid ? "✓" : "…"}</div>
      <h1 className="mt-4 text-xl font-semibold">{paid ? "Thank you – payment received" : order.status === "PENDING" ? "Confirming your payment…" : "Payment not completed"}</h1>
      <p className="mt-2 text-sm text-muted">{order.quantity} × {order.product} · {order.amount}</p>
      <p className="mt-1 text-xs text-muted">Order reference: {order.id}</p>
      <Link href={`/s/${slug}`} className="mt-8 inline-block text-sm text-brand-600 hover:underline">Back to store</Link>
    </div>
  );
}
