import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PaymentCheckout } from "@/components/catalogue/payment-checkout";

describe("payment checkout preview", () => {
  beforeEach(() => vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline"))));
  afterEach(() => vi.unstubAllGlobals());

  it("keeps only the quantity control and a disabled pay button when checkout is unavailable", () => {
    render(
      <PaymentCheckout enabled={false} productName="Dried Coconut Copra" productSlug="copra" />,
    );

    expect(screen.queryByRole("heading", { name: "Online checkout" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Quantity")).toBeInTheDocument();
    expect(screen.getByLabelText("Unit")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pay securely · not enabled" })).toBeDisabled();
    // A quotation is only offered once the entered quantity is over the limit.
    expect(screen.queryByRole("link", { name: "Request a quotation" })).not.toBeInTheDocument();
  });

  it("exposes test quantity presets and asks for a quotation at 300 kg", () => {
    render(
      <PaymentCheckout
        enabled={false}
        isTestData
        priceCurrency="INR"
        pricePerKgMinor={3500}
        productName="Standard Dried Copra · TEST"
        productSlug="test-standard-dried-copra"
        testDirectCheckoutAllowed
      />,
    );

    expect(screen.getByText(/₹35\.00 per kg/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "25 kg" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "5,000 kg" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "299 kg" }));
    expect(screen.getByLabelText("Quantity")).toHaveValue("299");
    expect(screen.getByRole("button", { name: "Test checkout not configured" })).toBeDisabled();
    expect(screen.queryByRole("link", { name: "Request a quotation" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "300 kg" }));
    expect(screen.getByLabelText("Quantity")).toHaveValue("300");
    expect(screen.getByText(/300 kg or more must use the quotation flow/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Test checkout not configured" })).toBeDisabled();
    expect(screen.getByRole("link", { name: "Request a quotation" })).toHaveAttribute(
      "href",
      "/contact/?type=bulk&product=test-standard-dried-copra&quantity=300&unit=kg",
    );
  });

  it("uses an admin-set direct-checkout ceiling instead of the 300 kg default", () => {
    render(
      <PaymentCheckout
        directCheckoutMaxKg={100}
        enabled
        productName="Coconut copra"
        productSlug="copra"
      />,
    );

    fireEvent.change(screen.getByLabelText("Quantity"), { target: { value: "99" } });
    expect(screen.queryByRole("link", { name: "Request a quotation" })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Quantity"), { target: { value: "100" } });
    expect(screen.getByText(/100 kg direct-checkout limit/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Request a quotation" })).toBeInTheDocument();
  });

  it("keeps enquiry-only fixture products out of direct checkout regardless of quantity", () => {
    render(
      <PaymentCheckout
        enabled={false}
        isTestData
        priceCurrency="INR"
        pricePerKgMinor={3500}
        productName="Wholesale Copra · TEST"
        productSlug="test-wholesale-copra"
        testDirectCheckoutAllowed={false}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "25 kg" }));
    expect(screen.getByText(/configured for enquiries only/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Pay securely/ })).not.toBeInTheDocument();
  });
});
