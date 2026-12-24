import type { Metadata } from "next";
import { LegalPage } from "@/components/Public";
import { COMPANY as C } from "@/lib/company";
export const metadata: Metadata = { title: "Privacy – UniSocial" };
export default function Privacy() {
  return (
    <LegalPage title="Privacy notice">
      <p>{C.operator} runs {C.product}. This explains what personal information we use and why. Contact: <a className="underline" href={`mailto:${C.email}`}>{C.email}</a>.</p>
      <h2>What we collect</h2>
      <ul>
        <li><b>Your account:</b> name, email and business details. Clerk, our sign-in provider, looks after your login, including your password if you use one.</li>
        <li><b>Connected accounts:</b> the account name and picture, the permission you approve (stored encrypted) and how your posts perform. We never receive your social media passwords.</li>
        <li><b>Content:</b> your posts, products and brand details.</li>
        <li><b>Your customers:</b> names, phone numbers, orders and messages, if you use the shop or chat ordering. You decide how that is used and we handle it for you.</li>
        <li><b>Payment:</b> Stripe collects your card details. We see your plan and whether payments went through, not your card number.</li>
        <li><b>Technical records:</b> such as IP address and errors, to keep the service safe.</li>
      </ul>
      <h2>Why we use it</h2>
      <p>To provide the service you signed up for, take payment, keep it secure, meet legal duties, and send messages about your account. Our legal reasons are our contract with you, our legal duties, and our legitimate interest in running and protecting the service.</p>
      <h2>AI</h2>
      <p>When you ask for AI posts, we send your business and product details, your notes and examples of your best posts to DeepSeek, or to Anthropic (Claude) as a backup. DeepSeek handles this information in China. Please don&apos;t put customers&apos; personal details in your notes.</p>
      <h2>Who else handles it</h2>
      <ul>
        <li>Clerk, for signing in</li>
        <li>Railway and Vercel, which host the service</li>
        <li>Stripe for subscriptions, and the payment company you choose for your shop</li>
        <li>Our email provider, Resend</li>
        <li>The social networks you connect, such as Meta, TikTok, Google, LinkedIn and X</li>
      </ul>
      <p>Some of these are outside the UK, including in the United States and China. We don&apos;t sell personal information.</p>
      <h2>How long we keep it</h2>
      <p>While you have an account. Ask us to delete your account and we&apos;ll remove your information, except what the law makes us keep, such as payment records.</p>
      <h2>Disconnecting and deleting</h2>
      <p>You can disconnect a social account under Social accounts, or in that network&apos;s own settings. To have all your information deleted, email us from the address on your account.</p>
      <h2>Your rights</h2>
      <p>You can ask to see, correct, move or delete your information, or object to how we use it. If you&apos;re unhappy, you can complain to the Information Commissioner&apos;s Office at ico.org.uk.</p>
      <h2>Browser storage</h2>
      <p>We store a sign-in key and your shopping basket in your browser so the site works. We don&apos;t use advertising cookies.</p>
    </LegalPage>
  );
}
