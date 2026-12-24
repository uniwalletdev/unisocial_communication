import type { ReactNode } from "react";
import { FaFacebookF, FaInstagram, FaLinkedinIn, FaTiktok, FaWhatsapp, FaXTwitter, FaYoutube } from "react-icons/fa6";

const LOOK: Record<string, [ReactNode, string]> = {
  FACEBOOK: [<FaFacebookF key="i" />, "#1877f2"], INSTAGRAM: [<FaInstagram key="i" />, "linear-gradient(45deg,#f58529,#dd2a7b 50%,#8134af)"],
  TIKTOK: [<FaTiktok key="i" />, "#111"], YOUTUBE: [<FaYoutube key="i" />, "#e00"], LINKEDIN: [<FaLinkedinIn key="i" />, "#0a66c2"],
  X: [<FaXTwitter key="i" />, "#111"], WHATSAPP: [<FaWhatsapp key="i" />, "#1fa855"],
};

export function NetworkIcon({ id, small }: { id: string; small?: boolean }) {
  const [icon, background] = LOOK[id] ?? ["•", "#0b4745"];
  return <span aria-hidden="true" style={{ background }} className={`grid shrink-0 place-items-center rounded-full border border-white/20 text-white ${small ? "h-7 w-7 text-sm" : "h-11 w-11 text-xl"}`}>{icon}</span>;
}

/** Facebook and Instagram share one approval, so customers see one button for both. */
export const NETWORKS = [
  { id: "FACEBOOK", covers: ["FACEBOOK", "INSTAGRAM"], name: "Facebook & Instagram", text: "One approval connects both" },
  { id: "TIKTOK", covers: ["TIKTOK"], name: "TikTok", text: "Videos go to your profile" },
  { id: "YOUTUBE", covers: ["YOUTUBE"], name: "YouTube", text: "Videos and Shorts" },
  { id: "LINKEDIN", covers: ["LINKEDIN"], name: "LinkedIn", text: "Posts on your profile" },
  { id: "X", covers: ["X"], name: "X", text: "Short posts" },
];
