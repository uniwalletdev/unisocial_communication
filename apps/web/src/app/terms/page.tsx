import type { Metadata } from "next";
import { LegalPage } from "@/components/Public";
import { COMPANY as C } from "@/lib/company";
export const metadata: Metadata = { title: "Terms – UniSocial" };
export default function Terms() {
  return (
    <LegalPage title="Terms of service">
      <p>These terms are between you and {C.operator} (&quot;we&quot;), who run {C.product}. By creating an account you agree to them.</p>
      <h2>Your account</h2>
      <p>You must be 18 or over and allowed to act for the business you sign up. Keep your password private and your details correct.</p>
      <h2>Free trial and payment</h2>
      <ul>
        <li>You can look around without a card. To connect accounts and publish, you choose a plan and add a card.</li>
        <li>Your first 7 days are free. After that we charge the monthly price shown when you chose your plan, every month, until you cancel.</li>
        <li>You can cancel online under Plan &amp; billing. Cancel before the free days end and you pay nothing. Cancel later and your plan runs to the end of the month you&apos;ve paid for.</li>
        <li>We&apos;ll tell you by email before we change a price, so you can cancel first.</li>
        <li>If you&apos;re a consumer, you keep all your legal rights, including any right to change your mind and get a refund.</li>
      </ul>
      <h2>Your content</h2>
      <p>You own what you create and upload. You let us store it and send it to the networks and services needed to run {C.product}. You&apos;re responsible for having the right to use it, and for checking posts before they go out, including ones written by AI, which can be wrong.</p>
      <h2>Fair use</h2>
      <p>Don&apos;t use {C.product} for anything illegal, misleading, hateful or sexual, for spam, or in ways that break a social network&apos;s rules. We may pause an account that does.</p>
      <h2>Your shop</h2>
      <p>Sales in your shop are between you and your customer, and payments go to your own payment account. You&apos;re responsible for orders, refunds and tax.</p>
      <h2>Other services</h2>
      <p>Social networks can change, limit or remove features or accounts, and we can&apos;t control that. We don&apos;t promise any number of followers, visits or sales.</p>
      <h2>If something goes wrong</h2>
      <p>We&apos;ll take reasonable care in running {C.product}, but can&apos;t promise it will never be interrupted. We&apos;re not responsible for losses we couldn&apos;t reasonably have expected. If you use {C.product} for business, our total responsibility to you is limited to what you paid us in the last 12 months. Nothing here limits responsibility that the law says can&apos;t be limited.</p>
      <h2>Ending</h2>
      <p>You can stop at any time. We may close an account that breaks these terms, and will give notice where we reasonably can.</p>
      <h2>Law and contact</h2>
      <p>The law of England and Wales applies. If you&apos;re a consumer living elsewhere in the UK, you also keep the protection of your local law. Questions: <a className="underline" href={`mailto:${C.email}`}>{C.email}</a>.</p>
    </LegalPage>
  );
}
