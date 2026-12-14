import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AccountShell } from "@/components/commerce/account-shell";
import { AddressManager } from "@/components/commerce/address-manager";
import { listAddresses } from "@/server/commerce/addresses";
import { getCurrentCustomer } from "@/server/customer-auth";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Delivery addresses" };

export default async function AddressesPage() {
  const customer = await getCurrentCustomer();
  if (!customer) redirect("/account/sign-in/?next=/account/addresses/");
  const addresses = await listAddresses(customer.id);

  return (
    <AccountShell
      current="addresses"
      customer={customer}
      description="Add, edit or remove the addresses used at checkout."
      eyebrow="Customer account"
      title="Delivery addresses"
    >
      <section className="commerce-card">
        <AddressManager initialAddresses={addresses} />
      </section>
    </AccountShell>
  );
}
