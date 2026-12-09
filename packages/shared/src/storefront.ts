import { z } from "zod";
import {
  calculateVolumeBundleDiscountPaisa,
  DELIVERY_ZONES,
  HEX_COLOR_REGEX,
  slugIdentifierSchema,
  validateCouponEligibility,
  type CouponCandidate,
  type DeliveryZone,
  type StoreLocale,
  type VolumeBundleTier,
} from "./catalog";
import { AppError } from "./errors";
import { paisaSchema, type Paisa } from "./money";

export const BD_PHONE_REGEX = /^01[3-9][0-9]{8}$/;

/**
 * Normalizes Bangladesh mobile numbers (`+8801...`, `8801...`, spaces, hyphens,
 * parentheses) into canonical 11-digit `01[3-9]XXXXXXXX` form.
 */
export function normalizeBdPhone(raw: string): string {
  const compact = raw.replace(/[\s\-()]+/g, "");
  return compact.replace(/^\+?88(?=01)/, "");
}

/**
 * Normalizes a Bangladesh mobile number into 13-digit `8801XXXXXXXXX` MSISDN format,
 * returning `null` if the input does not match `BD_PHONE_REGEX`.
 */
export function normalizeBdMsisdnTo880(raw: string): string | null {
  const normalized = normalizeBdPhone(raw);
  if (!BD_PHONE_REGEX.test(normalized)) {
    return null;
  }
  return `88${normalized}`;
}

export const bdPhoneSchema = z
  .string()
  .transform((val) => normalizeBdPhone(val))
  .refine((val) => BD_PHONE_REGEX.test(val), {
    message:
      "Enter a valid 11-digit Bangladesh mobile number (e.g. 01711123456).",
  });

export const cartLineInputSchema = z.object({
  variantId: z.string().uuid(),
  qty: z.number().int().min(1).max(99),
});

export type CartLineInput = z.infer<typeof cartLineInputSchema>;

const optionalCouponCodeSchema = z
  .union([z.string(), z.null(), z.undefined()])
  .transform((val) => {
    if (typeof val !== "string") {
      return null;
    }
    const normalized = val.trim().toUpperCase();
    return normalized.length > 0 ? normalized : null;
  })
  .refine((val) => val === null || val.length <= 32, {
    message: "Coupon code cannot exceed 32 characters.",
  });

export const cartQuoteRequestSchema = z.object({
  lines: z.array(cartLineInputSchema).min(0).max(50),
  deliveryZone: z.enum(DELIVERY_ZONES),
  couponCode: optionalCouponCodeSchema,
});

export type CartQuoteRequest = z.infer<typeof cartQuoteRequestSchema>;

export const codCheckoutRequestSchema = z.object({
  lines: z.array(cartLineInputSchema).min(1).max(50),
  deliveryZone: z.enum(DELIVERY_ZONES),
  couponCode: optionalCouponCodeSchema,
  idempotencyKey: z.string().uuid(),
  customerName: z.string().trim().min(2).max(80),
  customerPhone: bdPhoneSchema,
  deliveryAddress: z.string().trim().min(5).max(300),
  customerNote: z.string().trim().max(300).optional().default(""),
});

export type CodCheckoutRequest = z.infer<typeof codCheckoutRequestSchema>;

export const catalogSearchQuerySchema = z.object({
  q: z.string().trim().max(100).optional().default(""),
  category: slugIdentifierSchema.optional(),
});

export type CatalogSearchQuery = z.infer<typeof catalogSearchQuerySchema>;

export const cartStorageSchema = z.object({
  version: z.literal(1),
  items: z.array(cartLineInputSchema).max(50),
});

export type CartStoragePayload = z.infer<typeof cartStorageSchema>;

export const STORE_LOCALE_PREFERENCES = ["default", "en", "bn"] as const;
export type StoreLocalePreference = (typeof STORE_LOCALE_PREFERENCES)[number];
export const localePreferenceSchema = z.enum(STORE_LOCALE_PREFERENCES);

function srgbToLinear(channel255: number): number {
  const srgb = channel255 / 255;
  return srgb <= 0.04045
    ? srgb / 12.92
    : Math.pow((srgb + 0.055) / 1.055, 2.4);
}

function relativeLuminance(hex: string): number {
  const r = Number.parseInt(hex.slice(1, 3), 16);
  const g = Number.parseInt(hex.slice(3, 5), 16);
  const b = Number.parseInt(hex.slice(5, 7), 16);
  return (
    0.2126 * srgbToLinear(r) +
    0.7152 * srgbToLinear(g) +
    0.0722 * srgbToLinear(b)
  );
}

const INK_HEX = "#16211D";
const WHITE_HEX = "#FFFFFF";
const INK_LUMINANCE = relativeLuminance(INK_HEX);

/**
 * Picks the higher-contrast foreground (`#16211D` or `#FFFFFF`) against a 6-digit
 * hex background using WCAG 2.1 relative luminance.
 */
export function getContrastingTextHex(hex: string): "#16211D" | "#FFFFFF" {
  const trimmed = hex.trim();
  if (!HEX_COLOR_REGEX.test(trimmed)) {
    throw new RangeError(`Expected a 6-digit hex color, got "${hex}".`);
  }
  const lum = relativeLuminance(trimmed);
  const whiteContrast = (1.0 + 0.05) / (lum + 0.05);
  const inkContrast = (lum + 0.05) / (INK_LUMINANCE + 0.05);
  return inkContrast >= whiteContrast ? INK_HEX : WHITE_HEX;
}

/**
 * Selects the localized string for `locale`, falling back to `en` when `bn` is
 * null, empty, or whitespace-only.
 */
export function pickLocalizedText(
  locale: StoreLocale,
  en: string,
  bn?: string | null,
): string {
  if (locale === "bn") {
    const trimmedBn = bn?.trim();
    if (trimmedBn) {
      return trimmedBn;
    }
  }
  return en;
}

export interface StorefrontCopyDictionary {
  nav: {
    home: string;
    catalog: string;
    cart: string;
    languageLabel: string;
    switchToEn: string;
    switchToBn: string;
  };
  home: {
    browseCatalog: string;
    featuredProducts: string;
    categoriesTitle: string;
    viewAll: string;
    emptyCatalog: string;
  };
  catalog: {
    title: string;
    searchPlaceholder: string;
    searchButton: string;
    allCategories: string;
    noResults: string;
    bundleBadge: string;
    fromPrice: string;
  };
  pdp: {
    selectVariant: string;
    quantity: string;
    addToCart: string;
    addedToCart: string;
    inStock: string;
    onlyLeftPrefix: string;
    onlyLeftSuffix: string;
    outOfStock: string;
    checkingStock: string;
    volumeBundlesTitle: string;
    buyAtLeast: string;
    saveFlat: string;
    savePercent: string;
    descriptionTitle: string;
    skuLabel: string;
  };
  cart: {
    title: string;
    emptyTitle: string;
    emptyBody: string;
    continueShopping: string;
    proceedToCheckout: string;
    remove: string;
    deliveryZoneLabel: string;
    couponLabel: string;
    couponPlaceholder: string;
    applyCoupon: string;
    removeCoupon: string;
    subtotal: string;
    bundleDiscount: string;
    couponDiscount: string;
    deliveryFee: string;
    freeShippingApplied: string;
    freeShippingPromptPrefix: string;
    freeShippingPromptSuffix: string;
    total: string;
    unavailableLine: string;
    insufficientStockLine: string;
    fixCartNotice: string;
  };
  checkout: {
    title: string;
    customerName: string;
    customerPhone: string;
    deliveryZone: string;
    deliveryAddress: string;
    customerNote: string;
    paymentMethodLabel: string;
    paymentMethodCod: string;
    paymentMethodMfs: string;
    paymentMethodSslcommerz: string;
    mfsProviderLabel: string;
    mfsReceiverLabel: string;
    mfsSenderPhoneLabel: string;
    mfsSenderPhoneHint: string;
    mfsTrxIdLabel: string;
    mfsTrxIdPlaceholder: string;
    mfsZeroTotalDisabled: string;
    sslcommerzZeroTotalDisabled: string;
    placeOrder: string;
    placeMfsOrder: string;
    placeByogOrder: string;
    placingOrder: string;
    redirectingToGateway: string;
    orderSummary: string;
  };
  receipt: {
    title: string;
    titlePendingReview: string;
    titlePendingPayment: string;
    titleReconciling: string;
    titleRefunded: string;
    titleCancelled: string;
    titleDelivered: string;
    orderNumber: string;
    statusPending: string;
    statusConfirmed: string;
    statusPacked: string;
    statusShipped: string;
    statusDelivered: string;
    statusReturned: string;
    statusCancelled: string;
    paymentUnpaidCod: string;
    paymentPendingPayment: string;
    paymentPendingVerification: string;
    paymentPaidMfs: string;
    paymentPaidSslcommerz: string;
    paymentPaidCod: string;
    paymentRejected: string;
    paymentRefunded: string;
    reservationExpiresNotice: string;
    expiredCancelledNotice: string;
    latePaymentRefundNotice: string;
    reconcilingNotice: string;
    mfsSummaryLabel: string;
    trackingCodeLabel: string;
    shipmentStatusLabel: string;
    saveLinkNotice: string;
    deliveryDetails: string;
    itemsTitle: string;
    qtyLabel: string;
    continueShopping: string;
  };
  deliveryZones: Record<DeliveryZone, string>;
  errors: {
    invalidCoupon: string;
    minOrderNotMetPrefix: string;
    deliveryZoneUnavailable: string;
    insufficientStock: string;
    productUnavailable: string;
    idempotencyConflict: string;
    duplicateMfsTrxId: string;
    pendingMfsLimit: string;
    pendingByogLimit: string;
    paymentMethodUnavailable: string;
    zeroTotalMfsForbidden: string;
    zeroTotalByogForbidden: string;
    paymentInitInProgress: string;
    genericCheckoutError: string;
  };
}

export const STOREFRONT_COPY = {
  en: {
    nav: {
      home: "Home",
      catalog: "Catalog",
      cart: "Cart",
      languageLabel: "Language",
      switchToEn: "EN",
      switchToBn: "বাংলা",
    },
    home: {
      browseCatalog: "Browse Catalog",
      featuredProducts: "Products",
      categoriesTitle: "Categories",
      viewAll: "View all",
      emptyCatalog: "No active products yet.",
    },
    catalog: {
      title: "Catalog",
      searchPlaceholder: "Search products (English or বাংলা)...",
      searchButton: "Search",
      allCategories: "All",
      noResults: "No matching products found.",
      bundleBadge: "Bundle Save",
      fromPrice: "From",
    },
    pdp: {
      selectVariant: "Select option",
      quantity: "Quantity",
      addToCart: "Add to Cart",
      addedToCart: "Added to Cart",
      inStock: "In Stock",
      onlyLeftPrefix: "Only",
      onlyLeftSuffix: "left",
      outOfStock: "Out of Stock",
      checkingStock: "Checking stock...",
      volumeBundlesTitle: "Volume Bundle Savings",
      buyAtLeast: "Buy",
      saveFlat: "Save",
      savePercent: "off",
      descriptionTitle: "Product Details",
      skuLabel: "SKU",
    },
    cart: {
      title: "Your Cart",
      emptyTitle: "Your cart is empty",
      emptyBody: "Add products from the catalog to start your order.",
      continueShopping: "Continue Shopping",
      proceedToCheckout: "Proceed to Checkout",
      remove: "Remove",
      deliveryZoneLabel: "Delivery Zone",
      couponLabel: "Coupon Code",
      couponPlaceholder: "Enter coupon code",
      applyCoupon: "Apply",
      removeCoupon: "Remove",
      subtotal: "Subtotal",
      bundleDiscount: "Bundle Discount",
      couponDiscount: "Coupon Discount",
      deliveryFee: "Delivery Fee",
      freeShippingApplied: "Free Shipping",
      freeShippingPromptPrefix: "Add",
      freeShippingPromptSuffix: "more for free delivery",
      total: "Total",
      unavailableLine: "Currently unavailable",
      insufficientStockLine: "Adjusted to available stock",
      fixCartNotice:
        "Please adjust or remove unavailable items before checking out.",
    },
    checkout: {
      title: "Guest Checkout",
      customerName: "Full Name",
      customerPhone: "Delivery Contact Number (01XXXXXXXXX)",
      deliveryZone: "Delivery Zone",
      deliveryAddress: "Full Delivery Address",
      customerNote: "Delivery Note (Optional)",
      paymentMethodLabel: "Payment Method",
      paymentMethodCod: "Cash on Delivery (Pay when delivered)",
      paymentMethodMfs: "Manual MFS Transfer (bKash / Nagad / Rocket)",
      paymentMethodSslcommerz:
        "Online Payment (SSLCommerz — Cards / bKash / Nagad)",
      mfsProviderLabel: "Select MFS Wallet",
      mfsReceiverLabel: "Send Money To",
      mfsSenderPhoneLabel: "MFS Sender Number (01XXXXXXXXX)",
      mfsSenderPhoneHint: "Number used to send the payment (yours or agent).",
      mfsTrxIdLabel: "Transaction ID (TrxID)",
      mfsTrxIdPlaceholder: "e.g. 9A7BC1234D",
      mfsZeroTotalDisabled:
        "Manual MFS is disabled for ৳0 orders. Confirm with Cash on Delivery.",
      sslcommerzZeroTotalDisabled:
        "Online payment is disabled for ৳0 orders. Confirm with Cash on Delivery.",
      placeOrder: "Confirm Order",
      placeMfsOrder: "Submit MFS Payment & Order",
      placeByogOrder: "Pay Now with SSLCommerz",
      placingOrder: "Confirming order...",
      redirectingToGateway: "Redirecting to SSLCommerz...",
      orderSummary: "Order Summary",
    },
    receipt: {
      title: "Order Confirmed",
      titlePendingReview: "Order Received — Payment Under Review",
      titlePendingPayment: "Order Received — Awaiting Online Payment",
      titleReconciling: "Verifying Your Payment",
      titleRefunded: "Order Refunded",
      titleCancelled: "Order Cancelled",
      titleDelivered: "Order Delivered",
      orderNumber: "Order Number",
      statusPending: "Pending Confirmation",
      statusConfirmed: "Confirmed",
      statusPacked: "Packed for Dispatch",
      statusShipped: "Shipped",
      statusDelivered: "Delivered",
      statusReturned: "Returned",
      statusCancelled: "Cancelled",
      paymentUnpaidCod: "Cash on Delivery (Unpaid)",
      paymentPendingPayment: "SSLCommerz (Awaiting Payment)",
      paymentPendingVerification: "Manual MFS (Pending Verification)",
      paymentPaidMfs: "Manual MFS (Verified & Paid)",
      paymentPaidSslcommerz: "Paid (SSLCommerz)",
      paymentPaidCod: "Cash on Delivery (Paid)",
      paymentRejected: "Payment Rejected",
      paymentRefunded: "Refunded (SSLCommerz)",
      reservationExpiresNotice:
        "Please complete your payment within 20 minutes before the reservation expires.",
      expiredCancelledNotice:
        "This order was automatically cancelled because online payment was not completed within 20 minutes.",
      latePaymentRefundNotice:
        "Payment cleared after the 20-minute reservation expired. The merchant has been notified to process your refund.",
      reconcilingNotice:
        "Your payment confirmation is being verified automatically. Refresh this page in a moment.",
      mfsSummaryLabel: "MFS Reference",
      trackingCodeLabel: "Courier Tracking Code",
      shipmentStatusLabel: "Courier Status",
      saveLinkNotice:
        "Bookmark or save this receipt link to check payment verification and delivery tracking.",
      deliveryDetails: "Delivery Details",
      itemsTitle: "Order Items",
      qtyLabel: "Qty",
      continueShopping: "Back to Store",
    },
    deliveryZones: {
      inside_dhaka: "Inside Dhaka",
      sub_dhaka: "Sub-Dhaka (Savar, Gazipur, Narayanganj, Keraniganj)",
      outside_dhaka: "Outside Dhaka",
    },
    errors: {
      invalidCoupon: "Coupon code is invalid or no longer available.",
      minOrderNotMetPrefix: "Minimum order required for this coupon:",
      deliveryZoneUnavailable:
        "Selected delivery zone is not configured for this store.",
      insufficientStock: "Requested quantity exceeds remaining stock.",
      productUnavailable: "One or more selected products are unavailable.",
      idempotencyConflict:
        "Order inputs changed for an existing checkout attempt. Please try again.",
      duplicateMfsTrxId:
        "This Transaction ID has already been submitted for another active order.",
      pendingMfsLimit:
        "You already have 3 MFS orders awaiting verification. Please wait for merchant verification before placing another.",
      pendingByogLimit:
        "You already have 3 online payment orders awaiting completion. Please finish or wait for them to expire before placing another.",
      paymentMethodUnavailable:
        "Selected payment method is currently unavailable for this store.",
      zeroTotalMfsForbidden:
        "Manual MFS cannot be used for ৳0 orders. Please confirm with Cash on Delivery.",
      zeroTotalByogForbidden:
        "Online payment cannot be used for ৳0 orders. Please confirm with Cash on Delivery.",
      paymentInitInProgress:
        "Your payment session is still being initialized. Please retry in a few seconds.",
      genericCheckoutError: "Could not complete checkout. Please try again.",
    },
  },
  bn: {
    nav: {
      home: "হোম",
      catalog: "ক্যাটালগ",
      cart: "কার্ট",
      languageLabel: "ভাষা",
      switchToEn: "EN",
      switchToBn: "বাংলা",
    },
    home: {
      browseCatalog: "সব পণ্য দেখুন",
      featuredProducts: "পণ্যসমূহ",
      categoriesTitle: "ক্যাটাগরি",
      viewAll: "সব দেখুন",
      emptyCatalog: "এখনো কোনো সক্রিয় পণ্য নেই।",
    },
    catalog: {
      title: "ক্যাটালগ",
      searchPlaceholder: "পণ্য খুঁজুন (বাংলা বা ইংরেজিতে)...",
      searchButton: "খুঁজুন",
      allCategories: "সবগুলো",
      noResults: "কোনো পণ্য পাওয়া যায়নি।",
      bundleBadge: "বান্ডেল ছাড়",
      fromPrice: "শুরু",
    },
    pdp: {
      selectVariant: "ভ্যারিয়েন্ট বাছাই করুন",
      quantity: "পরিমাণ",
      addToCart: "কার্টে যোগ করুন",
      addedToCart: "কার্টে যোগ হয়েছে",
      inStock: "স্টকে আছে",
      onlyLeftPrefix: "মাত্র",
      onlyLeftSuffix: "টি বাকি",
      outOfStock: "স্টক শেষ",
      checkingStock: "স্টক যাচাই হচ্ছে...",
      volumeBundlesTitle: "বেশি কিনলে ছাড়",
      buyAtLeast: "কিনুন",
      saveFlat: "ছাড়",
      savePercent: "ছাড়",
      descriptionTitle: "পণ্যের বিবরণ",
      skuLabel: "SKU",
    },
    cart: {
      title: "আপনার কার্ট",
      emptyTitle: "আপনার কার্ট খালি",
      emptyBody: "অর্ডার শুরু করতে ক্যাটালগ থেকে পণ্য যোগ করুন।",
      continueShopping: "কেনাকাটা চালিয়ে যান",
      proceedToCheckout: "চেকআউটে যান",
      remove: "সরান",
      deliveryZoneLabel: "ডেলিভারি এলাকা",
      couponLabel: "কুপন কোড",
      couponPlaceholder: "কুপন কোড লিখুন",
      applyCoupon: "প্রয়োগ করুন",
      removeCoupon: "সরান",
      subtotal: "উপমোট",
      bundleDiscount: "বান্ডেল ছাড়",
      couponDiscount: "কুপন ছাড়",
      deliveryFee: "ডেলিভারি চার্জ",
      freeShippingApplied: "ফ্রি ডেলিভারি",
      freeShippingPromptPrefix: "ফ্রি ডেলিভারির জন্য আরও",
      freeShippingPromptSuffix: "যোগ করুন",
      total: "সর্বমোট",
      unavailableLine: "বর্তমানে পাওয়া যাচ্ছে না",
      insufficientStockLine: "উপলব্ধ স্টক অনুযায়ী সমন্বয় করা হয়েছে",
      fixCartNotice:
        "চেকআউট করার আগে অপ্রাপ্য পণ্যগুলো পরিবর্তন বা বাদ দিন।",
    },
    checkout: {
      title: "গেস্ট চেকআউট",
      customerName: "পূর্ণ নাম",
      customerPhone: "ডেলিভারি মোবাইল নম্বর (01XXXXXXXXX)",
      deliveryZone: "ডেলিভারি এলাকা",
      deliveryAddress: "সম্পূর্ণ ডেলিভারি ঠিকানা",
      customerNote: "ডেলিভারি নোট (ঐচ্ছিক)",
      paymentMethodLabel: "পেমেন্ট পদ্ধতি",
      paymentMethodCod: "ক্যাশ অন ডেলিভারি (পণ্য হাতে পেয়ে পরিশোধ)",
      paymentMethodMfs: "ম্যানুয়াল এমএফএস (বিকাশ / নগদ / রকেট)",
      paymentMethodSslcommerz:
        "অনলাইন পেমেন্ট (SSLCommerz — কার্ড / বিকাশ / নগদ)",
      mfsProviderLabel: "এমএফএস ওয়ালেট বাছাই করুন",
      mfsReceiverLabel: "টাকা পাঠানোর নম্বর",
      mfsSenderPhoneLabel: "প্রেরকের মোবাইল নম্বর (01XXXXXXXXX)",
      mfsSenderPhoneHint: "যে নম্বর থেকে টাকা পাঠানো হয়েছে (নিজের বা এজেন্ট)।",
      mfsTrxIdLabel: "ট্রানজেকশন আইডি (TrxID)",
      mfsTrxIdPlaceholder: "যেমন: 9A7BC1234D",
      mfsZeroTotalDisabled:
        "৳০ অর্ডারে ম্যানুয়াল এমএফএস প্রযোজ্য নয়। ক্যাশ অন ডেলিভারি নির্বাচন করুন।",
      sslcommerzZeroTotalDisabled:
        "৳০ অর্ডারে অনলাইন পেমেন্ট প্রযোজ্য নয়। ক্যাশ অন ডেলিভারি নির্বাচন করুন।",
      placeOrder: "অর্ডার নিশ্চিত করুন",
      placeMfsOrder: "এমএফএস পেমেন্ট ও অর্ডার জমা দিন",
      placeByogOrder: "SSLCommerz দিয়ে পেমেন্ট করুন",
      placingOrder: "অর্ডার প্রক্রিয়াধীন...",
      redirectingToGateway: "SSLCommerz-এ পাঠানো হচ্ছে...",
      orderSummary: "অর্ডার সারসংক্ষেপ",
    },
    receipt: {
      title: "অর্ডার নিশ্চিত হয়েছে",
      titlePendingReview: "অর্ডার গৃহীত হয়েছে — পেমেন্ট যাচাই চলছে",
      titlePendingPayment: "অর্ডার গৃহীত হয়েছে — অনলাইন পেমেন্টের অপেক্ষায়",
      titleReconciling: "আপনার পেমেন্ট যাচাই করা হচ্ছে",
      titleRefunded: "অর্ডারের টাকা ফেরত দেওয়া হয়েছে",
      titleCancelled: "অর্ডার বাতিল হয়েছে",
      titleDelivered: "অর্ডার ডেলিভারি সম্পন্ন হয়েছে",
      orderNumber: "অর্ডার নম্বর",
      statusPending: "নিশ্চিতকরণের অপেক্ষায়",
      statusConfirmed: "নিশ্চিত হয়েছে",
      statusPacked: "প্যাকেজিং সম্পন্ন",
      statusShipped: "পাঠানো হয়েছে",
      statusDelivered: "ডেলিভারি সম্পন্ন",
      statusReturned: "রিটার্ন হয়েছে",
      statusCancelled: "বাতিল হয়েছে",
      paymentUnpaidCod: "ক্যাশ অন ডেলিভারি (অপরিশোধিত)",
      paymentPendingPayment: "SSLCommerz (পেমেন্টের অপেক্ষায়)",
      paymentPendingVerification: "ম্যানুয়াল এমএফএস (যাচাইয়ের অপেক্ষায়)",
      paymentPaidMfs: "ম্যানুয়াল এমএফএস (যাচাইকৃত ও পরিশোধিত)",
      paymentPaidSslcommerz: "পরিশোধিত (SSLCommerz)",
      paymentPaidCod: "ক্যাশ অন ডেলিভারি (পরিশোধিত)",
      paymentRejected: "পেমেন্ট বাতিল",
      paymentRefunded: "রিফান্ড সম্পন্ন (SSLCommerz)",
      reservationExpiresNotice:
        "রিজার্ভেশন শেষ হওয়ার আগে ২০ মিনিটের মধ্যে পেমেন্ট সম্পন্ন করুন।",
      expiredCancelledNotice:
        "২০ মিনিটের মধ্যে অনলাইন পেমেন্ট সম্পন্ন না হওয়ায় অর্ডারটি স্বয়ংক্রিয়ভাবে বাতিল হয়েছে।",
      latePaymentRefundNotice:
        "২০ মিনিটের সময়সীমা শেষ হওয়ার পর পেমেন্ট সম্পন্ন হয়েছে। রিফান্ড প্রক্রিয়ার জন্য মার্চেন্টকে জানানো হয়েছে।",
      reconcilingNotice:
        "আপনার পেমেন্ট স্বয়ংক্রিয়ভাবে যাচাই করা হচ্ছে। অনুগ্রহ করে কিছুক্ষণ পর রিফ্রেশ করুন।",
      mfsSummaryLabel: "এমএফএস তথ্য",
      trackingCodeLabel: "কুরিয়ার ট্র্যাকিং কোড",
      shipmentStatusLabel: "কুরিয়ার অবস্থা",
      saveLinkNotice:
        "পেমেন্ট যাচাই এবং ডেলিভারি ট্র্যাকিং দেখতে এই রসিদের লিংকটি সংরক্ষণ করুন।",
      deliveryDetails: "ডেলিভারির তথ্য",
      itemsTitle: "অর্ডারকৃত পণ্য",
      qtyLabel: "পরিমাণ",
      continueShopping: "দোকানে ফিরে যান",
    },
    deliveryZones: {
      inside_dhaka: "ঢাকার ভেতরে",
      sub_dhaka: "সাব-ঢাকা (সাভার, গাজীপুর, নারায়ণগঞ্জ, কেরানীগঞ্জ)",
      outside_dhaka: "ঢাকার বাইরে",
    },
    errors: {
      invalidCoupon: "কুপন কোডটি সঠিক নয় বা বর্তমানে প্রযোজ্য নয়।",
      minOrderNotMetPrefix: "এই কুপনের জন্য ন্যূনতম অর্ডার:",
      deliveryZoneUnavailable:
        "নির্বাচিত ডেলিভারি এলাকাটি এই দোকানের জন্য চালু নেই।",
      insufficientStock: "চাহিদাকৃত পরিমাণ স্টকের চেয়ে বেশি।",
      productUnavailable: "নির্বাচিত এক বা একাধিক পণ্য বর্তমানে পাওয়া যাচ্ছে না।",
      idempotencyConflict:
        "একই চেকআউট সেশনে তথ্য পরিবর্তিত হয়েছে। অনুগ্রহ করে আবার চেষ্টা করুন।",
      duplicateMfsTrxId:
        "এই ট্রানজেকশন আইডি ইতিমধ্যে অন্য একটি সক্রিয় অর্ডারে ব্যবহৃত হয়েছে।",
      pendingMfsLimit:
        "আপনার ৩টি এমএফএস অর্ডার যাচাইয়ের অপেক্ষায় রয়েছে। নতুন অর্ডার করার আগে যাচাই সম্পন্ন হওয়া পর্যন্ত অপেক্ষা করুন।",
      pendingByogLimit:
        "আপনার ৩টি অনলাইন পেমেন্ট অর্ডার অসম্পূর্ণ রয়েছে। নতুন অর্ডার করার আগে সেগুলো সম্পন্ন করুন বা সময় শেষ হওয়া পর্যন্ত অপেক্ষা করুন।",
      paymentMethodUnavailable:
        "নির্বাচিত পেমেন্ট পদ্ধতিটি বর্তমানে এই দোকানে চালু নেই।",
      zeroTotalMfsForbidden:
        "৳০ অর্ডারে ম্যানুয়াল এমএফএস ব্যবহার করা যাবে না। ক্যাশ অন ডেলিভারি নির্বাচন করুন।",
      zeroTotalByogForbidden:
        "৳০ অর্ডারে অনলাইন পেমেন্ট ব্যবহার করা যাবে না। ক্যাশ অন ডেলিভারি নির্বাচন করুন।",
      paymentInitInProgress:
        "আপনার পেমেন্ট সেশন তৈরি হচ্ছে। অনুগ্রহ করে কয়েক সেকেন্ড পর আবার চেষ্টা করুন।",
      genericCheckoutError: "অর্ডার সম্পন্ন করা যায়নি। আবার চেষ্টা করুন।",
    },
  },
} satisfies Record<StoreLocale, StorefrontCopyDictionary>;

export interface DeduplicatedCartLine {
  variantId: string;
  qty: number;
}

/**
 * Merges duplicate `variantId` entries, validates aggregate bounds (`<= 50`
 * unique lines and `1..99` qty per line), and returns lines sorted by `variantId ASC`
 * for deadlock-free database updates and deterministic payload hashing.
 */
export function deduplicateCartLines(
  lines: readonly CartLineInput[],
): DeduplicatedCartLine[] {
  const merged = new Map<string, number>();

  for (const line of lines) {
    const prev = merged.get(line.variantId) ?? 0;
    const nextQty = prev + line.qty;
    if (nextQty < 1 || nextQty > 99) {
      throw new AppError(
        "VALIDATION_ERROR",
        `Quantity for variant ${line.variantId} must be between 1 and 99.`,
        400,
      );
    }
    merged.set(line.variantId, nextQty);
  }

  if (merged.size > 50) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Cart cannot exceed 50 distinct variants.",
      400,
    );
  }

  return Array.from(merged.entries())
    .map(([variantId, qty]) => ({ variantId, qty }))
    .sort((a, b) =>
      a.variantId < b.variantId ? -1 : a.variantId > b.variantId ? 1 : 0,
    );
}

export interface WaterfallLineInput {
  variantId: string;
  unitPricePaisa: Paisa;
  effectiveQty: number;
  bundles: readonly VolumeBundleTier[];
}

export interface WaterfallLineBreakdown {
  variantId: string;
  unitPricePaisa: Paisa;
  effectiveQty: number;
  rawSubtotalPaisa: Paisa;
  bundleDiscountPaisa: Paisa;
  lineTotalPaisa: Paisa;
}

export interface WaterfallDeliveryRuleInput {
  feePaisa: Paisa;
  freeShippingThresholdPaisa: Paisa | null;
}

export type WaterfallCouponResult =
  | { status: "none"; code: null; discountPaisa: 0 }
  | { status: "applied"; code: string; discountPaisa: Paisa }
  | { status: "INVALID_OR_UNAVAILABLE"; code: string; discountPaisa: 0 }
  | {
      status: "MIN_ORDER_NOT_MET";
      code: string;
      discountPaisa: 0;
      minOrderPaisa: Paisa;
    };

export interface StorefrontPricingWaterfallInput {
  lines: readonly WaterfallLineInput[];
  deliveryRule: WaterfallDeliveryRuleInput | null;
  requestedCouponCode?: string | null | undefined;
  coupon?: (CouponCandidate & { code: string }) | null | undefined;
  now?: Date | undefined;
}

export interface StorefrontPricingWaterfallResult {
  lineBreakdowns: WaterfallLineBreakdown[];
  rawSubtotalPaisa: Paisa;
  bundleDiscountPaisa: Paisa;
  netMerchandisePaisa: Paisa;
  couponDiscountPaisa: Paisa;
  discountedMerchandisePaisa: Paisa;
  freeShipping: boolean;
  deliveryFeePaisa: Paisa;
  amountToFreeShippingPaisa: Paisa | null;
  totalPaisa: Paisa;
  coupon: WaterfallCouponResult;
}

/**
 * Pure, single-source storefront pricing waterfall shared by cart quotes and
 * atomic Guest COD checkout:
 * `rawSubtotal -> bundleDiscount -> netMerchandise -> couponDiscount -> discountedMerchandise -> post-coupon freeShipping -> total`.
 */
export function computeStorefrontPricingWaterfall(
  input: StorefrontPricingWaterfallInput,
): StorefrontPricingWaterfallResult {
  const lineBreakdowns: WaterfallLineBreakdown[] = [];
  let rawSubtotalPaisa = 0;
  let bundleDiscountPaisa = 0;
  let hasEffectiveItems = false;

  for (const line of input.lines) {
    const validUnitPrice = paisaSchema.parse(line.unitPricePaisa);
    if (!Number.isInteger(line.effectiveQty) || line.effectiveQty < 0) {
      throw new RangeError("effectiveQty must be a non-negative integer.");
    }

    if (line.effectiveQty === 0) {
      lineBreakdowns.push({
        variantId: line.variantId,
        unitPricePaisa: validUnitPrice,
        effectiveQty: 0,
        rawSubtotalPaisa: 0,
        bundleDiscountPaisa: 0,
        lineTotalPaisa: 0,
      });
      continue;
    }

    hasEffectiveItems = true;
    const lineRawSubtotal = paisaSchema.parse(
      validUnitPrice * line.effectiveQty,
    );
    const lineBundleDiscount = calculateVolumeBundleDiscountPaisa(
      validUnitPrice,
      line.effectiveQty,
      line.bundles,
    );
    const lineTotal = paisaSchema.parse(lineRawSubtotal - lineBundleDiscount);

    rawSubtotalPaisa += lineRawSubtotal;
    bundleDiscountPaisa += lineBundleDiscount;

    lineBreakdowns.push({
      variantId: line.variantId,
      unitPricePaisa: validUnitPrice,
      effectiveQty: line.effectiveQty,
      rawSubtotalPaisa: lineRawSubtotal,
      bundleDiscountPaisa: lineBundleDiscount,
      lineTotalPaisa: lineTotal,
    });
  }

  const netMerchandisePaisa = paisaSchema.parse(
    rawSubtotalPaisa - bundleDiscountPaisa,
  );

  const normalizedRequestedCode =
    input.requestedCouponCode?.trim().toUpperCase() || null;

  let couponResult: WaterfallCouponResult = {
    status: "none",
    code: null,
    discountPaisa: 0,
  };
  let couponDiscountPaisa = 0;

  if (normalizedRequestedCode) {
    if (!input.coupon) {
      couponResult = {
        status: "INVALID_OR_UNAVAILABLE",
        code: normalizedRequestedCode,
        discountPaisa: 0,
      };
    } else {
      const eligibility = validateCouponEligibility(
        input.coupon,
        netMerchandisePaisa,
        input.now ?? new Date(),
      );
      if (eligibility.eligible) {
        couponDiscountPaisa = Math.min(
          netMerchandisePaisa,
          eligibility.discountPaisa,
        );
        couponResult = {
          status: "applied",
          code: input.coupon.code,
          discountPaisa: couponDiscountPaisa,
        };
      } else if (eligibility.reason === "min_order_not_met") {
        couponResult = {
          status: "MIN_ORDER_NOT_MET",
          code: input.coupon.code,
          discountPaisa: 0,
          minOrderPaisa: paisaSchema.parse(input.coupon.minOrderPaisa),
        };
      } else {
        couponResult = {
          status: "INVALID_OR_UNAVAILABLE",
          code: input.coupon.code,
          discountPaisa: 0,
        };
      }
    }
  }

  const discountedMerchandisePaisa = paisaSchema.parse(
    netMerchandisePaisa - couponDiscountPaisa,
  );

  let freeShipping = false;
  let deliveryFeePaisa = 0;
  let amountToFreeShippingPaisa: Paisa | null = null;

  if (input.deliveryRule) {
    const threshold = input.deliveryRule.freeShippingThresholdPaisa;
    if (hasEffectiveItems) {
      freeShipping =
        threshold !== null && discountedMerchandisePaisa >= threshold;
      deliveryFeePaisa = freeShipping ? 0 : input.deliveryRule.feePaisa;
      amountToFreeShippingPaisa =
        threshold !== null
          ? Math.max(0, threshold - discountedMerchandisePaisa)
          : null;
    } else {
      amountToFreeShippingPaisa = threshold;
    }
  }

  const totalPaisa = paisaSchema.parse(
    discountedMerchandisePaisa + deliveryFeePaisa,
  );

  return {
    lineBreakdowns,
    rawSubtotalPaisa: paisaSchema.parse(rawSubtotalPaisa),
    bundleDiscountPaisa: paisaSchema.parse(bundleDiscountPaisa),
    netMerchandisePaisa,
    couponDiscountPaisa: paisaSchema.parse(couponDiscountPaisa),
    discountedMerchandisePaisa,
    freeShipping,
    deliveryFeePaisa: paisaSchema.parse(deliveryFeePaisa),
    amountToFreeShippingPaisa,
    totalPaisa,
    coupon: couponResult,
  };
}
