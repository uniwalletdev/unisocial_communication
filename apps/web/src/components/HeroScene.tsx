"use client";
import { useState } from "react";
import { Plate } from "./Plate";

/** An example, not a real business. */
export function HeroScene() {
  const [paused, setPaused] = useState(false);
  return (
    <div className="mx-auto w-full max-w-[35rem]">
      <div className={`scene ${paused ? "paused" : ""}`} role="img" aria-label="Example: a food post on Instagram brings a WhatsApp chat, which becomes a paid order for £90.">
        <span className="lamp" />
        <div className="glass pane-post" aria-hidden="true">
          <div className="mb-[2.4cqw] flex items-center gap-[2cqw] text-[2.9cqw] font-medium"><span className="h-[5.4cqw] w-[5.4cqw] rounded-full bg-hibiscus" />Bola Kitchen</div>
          <Plate className="block w-full rounded-[3cqw]" />
          <p className="mt-[2.4cqw] max-w-[40cqw] px-[0.6cqw] pb-[1cqw] text-[3cqw] leading-snug">Smoky party jollof. Saturday trays are open.</p>
        </div>
        <div className="glass pane-chat space-y-[2cqw] text-[3cqw] leading-snug" aria-hidden="true">
          <p className="w-fit max-w-[90%] rounded-[2.6cqw] rounded-bl-[0.6cqw] bg-[#f2fffb] px-[2.6cqw] py-[1.7cqw] text-[#06302f]">Can I get 2 trays for Saturday?</p>
          <p className="ml-auto w-fit max-w-[90%] rounded-[2.6cqw] rounded-br-[0.6cqw] bg-[#0b6f63] px-[2.6cqw] py-[1.7cqw] text-[#f2fffb]">Yes! 2 trays is £90. Here&apos;s your link to pay.</p>
        </div>
        <div className="glass pane-paid" aria-hidden="true">
          <div className="flex items-center gap-[3cqw]">
            <span className="tick grid h-[10cqw] w-[10cqw] shrink-0 place-items-center rounded-full bg-lagoon">
              <svg viewBox="0 0 24 24" className="h-[6cqw] w-[6cqw]"><path d="m5 12.5 4.5 4.5L19 7.5" fill="none" stroke="#053433" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </span>
            <div><div className="display text-[8cqw] font-bold leading-none">£90 paid</div><div className="mt-[1cqw] text-[2.9cqw] text-[#d3ebe6]">From your jollof post</div></div>
          </div>
        </div>
      </div>
      <button className="mx-auto mt-4 relative block rounded-full px-3 py-1 text-xs text-ink hover:bg-canvas motion-reduce:hidden" onClick={() => setPaused(!paused)}>{paused ? "Play animation" : "Pause animation"}</button>
    </div>
  );
}
