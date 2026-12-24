"use client";
import QRCode from "qrcode";
import { useEffect, useState } from "react";

export function Qr({ text, label }: { text: string; label: string }) {
  const [src, setSrc] = useState("");
  useEffect(() => { QRCode.toDataURL(text, { margin: 2, width: 360, color: { dark: "#053433" } }).then(setSrc).catch(() => setSrc("")); }, [text]);
  return src ? <img src={src} alt={label} width={180} height={180} className="rounded-2xl bg-white" style={{ backgroundColor: "#fff" }} /> : null;
}
