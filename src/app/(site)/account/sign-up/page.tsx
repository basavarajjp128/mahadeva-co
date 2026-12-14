import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Breadcrumb } from "@/components/site/breadcrumb";
import { getCurrentCustomer } from "@/server/customer-auth";
import { SignUpForm } from "./sign-up-form";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Create an account" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function SignUpPage({ searchParams }: { searchParams: SearchParams }) {
  const customer = await getCurrentCustomer();
  const params = await searchParams;
  const next = typeof params.next === "string" && params.next.startsWith("/") && !params.next.startsWith("//")
    ? params.next
    : "/account/";
  if (customer) redirect(next);

  return (
    <main className="commerce-page" id="main-content">
      <div className="container commerce-page__container commerce-page__container--narrow">
        <Breadcrumb items={[{ label: "Home", href: "/" }, { label: "Create account" }]} />
        <header className="commerce-page__header">
          <p className="commerce-eyebrow">Customer account</p>
          <h1>Create your account</h1>
          <p>Save addresses, track orders and check out faster.</p>
        </header>
        <div className="commerce-card">
          <SignUpForm next={next} />
        </div>
      </div>
    </main>
  );
}
