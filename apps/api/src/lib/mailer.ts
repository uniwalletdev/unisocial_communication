import { config } from "../config.js";
import { getRedis } from "../modules/publishing/queue.js";
import { AppError } from "./errors.js";

export interface Mail {
  to: string;
  subject: string;
  lines: string[];
  button?: { label: string; url: string };
}

export const mailConfigured = () => Boolean(config.RESEND_API_KEY && config.EMAIL_FROM);

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const HOURLY_CAP = 300;

/** Sends through Resend. The hourly cap stops a script from using our sign-up form to flood inboxes. */
export async function sendMail(mail: Mail): Promise<void> {
  if (!mailConfigured()) throw new AppError(503, "email_unavailable", "Email isn't set up yet");
  const redis = getRedis();
  const bucket = `mail-count:${Math.floor(Date.now() / 3_600_000)}`;
  const sent = await redis.incr(bucket);
  if (sent === 1) await redis.expire(bucket, 3600);
  if (sent > HOURLY_CAP) throw new AppError(429, "email_busy", "Too many emails right now – try again later");

  const text = [...mail.lines, ...(mail.button ? [`${mail.button.label}: ${mail.button.url}`] : [])].join("\n\n");
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#16181d;max-width:520px">${
    mail.lines.map((l) => `<p>${esc(l)}</p>`).join("")}${
    mail.button ? `<p><a href="${esc(mail.button.url)}" style="display:inline-block;background:#257de0;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none">${esc(mail.button.label)}</a></p>` : ""}</div>`;
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.RESEND_API_KEY}` },
    body: JSON.stringify({ from: config.EMAIL_FROM, to: [mail.to], subject: mail.subject, text, html }),
    signal: AbortSignal.timeout(15_000),
  }).catch(() => null);
  if (!res?.ok) {
    console.warn(`[mail] sending failed (${res ? `HTTP ${res.status}` : "network error"})`);
    throw new AppError(502, "email_failed", "We couldn't send the email – please try again");
  }
}

export const forgetPeriod = (name: string) => getRedis().del(`once:${name}`);

/** True the first time in the given period; stops the same address being emailed over and over. */
export async function firstInPeriod(name: string, seconds: number): Promise<boolean> {
  return (await getRedis().set(`once:${name}`, "1", "EX", seconds, "NX")) === "OK";
}
