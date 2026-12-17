export const productSalesUnits = ["KG", "QUINTAL", "METRIC_TON"] as const;

export type ProductSalesUnit = (typeof productSalesUnits)[number];

/** A category-defined unit + packaging combination shown on the storefront. */
export type SupplyOption = {
  id: string;
  unitName: string;
  unitSymbol: string;
  unitType: string;
  packagingName: string;
  packagingDescription: string | null;
  /** Decimal as a string, for example "25.000". */
  packSize: string | null;
  /** Decimal as a string, for example "1.000". */
  minimumOrder: string;
  isDefault: boolean;
};

/** Public, serializable product shape shared by server pages and client components. */
export type Product = {
  id: string;
  slug: string;
  displayName: string;
  description: string | null;
  image: string;
  imageAlt: string;
  packagingInformation: string | null;
  enquiryAvailability: "contact-not-configured" | "whatsapp";
  isSample: boolean;
  isTestData?: boolean;
  category: string;
  categoryId?: string | null;
  categoryName?: string | null;
  categorySlug?: string | null;
  categoryParentName?: string | null;
  categoryParentSlug?: string | null;
  supplyOptions?: SupplyOption[];
  isActive: boolean;
  price: string | null;
  priceCurrency: string | null;
  priceUnit: ProductSalesUnit | null;
  supportedSalesUnits: ProductSalesUnit[];
  isDirectCheckoutEnabled: boolean;
  /** Server-computed price for one kilogram, in integer paise. */
  pricePaise?: number | null;
  /** Available stock as a decimal string, for example "50000.000". */
  stockKg?: string | null;
  stockMilliKg?: number;
  isInStock?: boolean;
  /** True only when the product can be bought through the cart right now. */
  cartEligible?: boolean;
  /** Human-readable reason when the product cannot be bought online. */
  checkoutIssue?: string | null;
  /** Admin-configured direct-checkout ceiling in kg; null when no ceiling is set. */
  directCheckoutMaxKg?: number | null;
  /** Admin-configured minimum order quantity in kg. */
  minQuantityKg?: number | null;
  /**
   * Effective delivery charge per kilogram in paise. Zero when the product is
   * configured for free delivery or has no delivery charge.
   */
  deliveryChargePaise?: number | null;
  /** True when the admin enabled the free-delivery override for this product. */
  isFreeDelivery?: boolean;
};
