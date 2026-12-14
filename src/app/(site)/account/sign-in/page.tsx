import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Breadcrumb } from "@/components/site/breadcrumb";
import { getCurrentCustomer } from "@/server/customer-auth";
import { SignInForm } from "./sign-in-form";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Sign in" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function SignInPage({ searchParams }: { searchParams: SearchParams }) {
  const customer = await getCurrentCustomer();
  const params = await searchParams;
  const next = typeof params.next === "string" && params.next.startsWith("/") && !params.next.startsWith("//")
    ? params.next
    : "/account/";
  if (customer) redirect(next);

  return (
    <main className="commerce-page" id="main-content">
      <div className="container commerce-page__container commerce-page__container--narrow">
        <Breadcrumb items={[{ label: "Home", href: "/" }, { label: "Sign in" }]} />
        <header className="commerce-page__header">
          <p className="commerce-eyebrow">Customer account</p>
          <h1>Sign in</h1>
          <p>Access your cart, saved addresses and order history.</p>
        </header>
        <div className="commerce-card">
          <SignInForm next={next} />
        </div>
        <p className="commerce-page__aside">
          <Link href="/shop/">Continue shopping without signing in →</Link>
        </p>
      </div>
    </main>
  );
}
