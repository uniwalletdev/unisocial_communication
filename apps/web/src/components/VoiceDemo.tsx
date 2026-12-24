"use client";
import { useState } from "react";

const POSTS = [
  { id: "Instagram", text: "Smoky party jollof, made the slow way. Saturday trays are open and they don't last. Link in bio to grab yours.", tags: "#partyjollof #londonfood", note: "Longer and visual, and it points to your bio because links in captions can't be tapped." },
  { id: "X", text: "Saturday jollof trays are open. When they're gone, they're gone. Order here:", tags: "#jollof", note: "Short enough to fit, with a link people can tap." },
  { id: "LinkedIn", text: "Feeding the team this Saturday? Our jollof trays suit office lunches and events, and you can order online in a minute.", tags: "#catering #events", note: "The same offer, written for people planning work events." },
  { id: "TikTok", text: "Wait for the lid to come off. Saturday trays are open, link in bio.", tags: "#jollof #cookwithme", note: "A hook for the first two seconds, plus a short filming plan." },
];

export function VoiceDemo() {
  const [i, setI] = useState(0);
  const p = POSTS[i]!;
  return (
    <div>
      <div className="glass relative grid grid-cols-4 rounded-full p-1" role="group" aria-label="Choose a network">
        <span className="btn-glow absolute inset-y-1 left-1 w-[calc((100%-0.5rem)/4)] rounded-full transition-transform duration-500 ease-[cubic-bezier(.3,1.4,.5,1)] motion-reduce:transition-none" style={{ transform: `translateX(${i * 100}%)` }} />
        {POSTS.map((x, k) => (
          <button key={x.id} aria-pressed={k === i} onClick={() => setI(k)} className={`relative rounded-full px-1 py-2.5 text-sm font-medium transition-colors ${k === i ? "text-[#3a1a00]" : "text-ink"}`}>{x.id}</button>
        ))}
      </div>
      <div className="glass mt-5 min-h-60 rounded-[1.75rem] p-6 sm:p-8" aria-live="polite">
        <p className="display text-2xl font-medium leading-snug sm:text-[1.7rem]">{p.text}</p>
        <p className="mt-3 text-brand-600">{p.tags}</p>
        <p className="mt-6 text-sm text-muted">{p.note}</p>
      </div>
      <p className="mt-3 text-xs text-muted">Example posts. Yours are written from your own business details.</p>
    </div>
  );
}
