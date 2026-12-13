import type { Metadata } from "next";
import { HaatghorLogoMark } from "@haatghor/ui";
import {
  buildTenantStorefrontUrl,
  getPlatformOrigins,
} from "@/lib/platform-urls";

export const metadata: Metadata = {
  title: {
    absolute: "Haatghor — Multi-Tenant Commerce Platform for Bangladesh",
  },
  description:
    "Sub-second multi-tenant storefronts, 0% markup SSLCommerz & bKash/Nagad settlements, Steadfast dispatch, and custom HTTPS domains for Bangladeshi D2C brands.",
};

const CAPABILITIES = [
  {
    number: "01",
    tag: "EN + বাংলা",
    title: "Bilingual Storefronts (EN + বাংলা)",
    description:
      "Native Bangla and English product titles, categories, search, and localized BDT (৳) formatting with one-click cookie-backed language switching.",
  },
  {
    number: "02",
    tag: "0% Markup",
    title: "Manual MFS + BYOG SSLCommerz",
    description:
      "Verify bKash, Nagad, and Rocket TrxIDs in your merchant queue or connect your own encrypted SSLCommerz store ID with automatic 20-minute stock reservation expiry.",
  },
  {
    number: "03",
    tag: "64 Districts",
    title: "Steadfast Fulfillment & Thermal Invoices",
    description:
      "One-click courier consignment dispatch, live webhook tracking updates synced back to buyer receipts, and print-ready COD collection sheets.",
  },
  {
    number: "04",
    tag: "WebP + Edge",
    title: "Edge-Fast Media & Scoped Caching",
    description:
      "Worker-transcoded WebP catalog imagery served with immutable CDN headers, 4:5 aspect-ratio layout stability, and strict per-tenant cache isolation.",
  },
  {
    number: "05",
    tag: "On-Demand TLS",
    title: "Self-Serve Custom Domains & HTTPS",
    description:
      "Map your own brand domain via DNS TXT + CNAME verification with automatic Caddy on-demand TLS certificates and Valkey edge routing.",
  },
  {
    number: "06",
    tag: "Postgres RLS",
    title: "Role-Scoped Merchant Guild",
    description:
      "Invite Owners, Managers, and Packers with isolated workspace RBAC, outbox-backed invitation emails, and database-enforced tenant boundaries.",
  },
] as const;

const THEME_SHOWCASES = [
  {
    name: "Warm Craft",
    preset: "warm-craft",
    bg: "#FAF7F2",
    cardBg: "#F3ECE1",
    ink: "#1C1917",
    accent: "#9A3412",
    badge: "Handloom & Heritage",
    sampleTitle: "Kalam Craft",
    sampleLine: "Dhakai Jamdani & Sirajganj Panjabi",
    slug: "kalam",
  },
  {
    name: "Beauty Soft",
    preset: "beauty-soft",
    bg: "#FFFDFD",
    cardBg: "#FDF2F8",
    ink: "#1F1625",
    accent: "#9D174D",
    badge: "Skincare & Botanicals",
    sampleTitle: "Rodela Beauty",
    sampleLine: "Cold-Pressed Serums & Gift Sets",
    slug: "rodela",
  },
  {
    name: "Editorial Minimal",
    preset: "editorial-minimal",
    bg: "#FFFFFF",
    cardBg: "#F8FAFC",
    ink: "#0F172A",
    accent: "#0F172A",
    badge: "Modern Luxury",
    sampleTitle: "Dhaka Studio",
    sampleLine: "Architectural Leather & Carry",
    slug: "kalam",
  },
  {
    name: "Bold Street",
    preset: "bold-street",
    bg: "#FAFAFA",
    cardBg: "#F4F4F5",
    ink: "#09090B",
    accent: "#C2410C",
    badge: "Urban Apparel",
    sampleTitle: "Banani Collective",
    sampleLine: "Heavyweight Drop-Shoulder Drops",
    slug: "rodela",
  },
] as const;

const ECOSYSTEM_BADGES = [
  "bKash Verified TrxID",
  "Nagad & Rocket MFS",
  "SSLCommerz BYOG",
  "Steadfast Courier",
  "Automatic Custom TLS",
] as const;

export default function MarketingPage() {
  const { dashboardOrigin } = getPlatformOrigins();
  const signInUrl = `${dashboardOrigin}/signin`;
  const signUpUrl = `${dashboardOrigin}/signup`;
  const kalamUrl = buildTenantStorefrontUrl("kalam");
  const rodelaUrl = buildTenantStorefrontUrl("rodela");

  return (
    <div className="min-h-screen bg-[#FAF7F2] text-[#16211D]">
      {/* Sticky Glass Topbar */}
      <header className="sticky top-0 z-40 border-b border-white/10 bg-[#09120F]/90 text-[#FAF7F2] backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6 lg:px-8">
          <a
            href="#top"
            className="inline-flex min-h-[44px] items-center gap-2.5 text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D4A359]"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/10 ring-1 ring-white/15">
              <HaatghorLogoMark className="h-6 w-6" />
            </span>
            <span className="text-base font-semibold tracking-tight">
              Haatghor
            </span>
          </a>

          <nav
            aria-label="Primary marketing navigation"
            className="hidden items-center gap-7 text-sm font-medium text-[#FAF7F2]/80 md:flex"
          >
            <a href="#platform" className="transition hover:text-white">
              Platform
            </a>
            <a href="#storefront" className="transition hover:text-white">
              Storefront
            </a>
            <a
              href="#payments-courier"
              className="transition hover:text-white"
            >
              Payments &amp; Courier
            </a>
            <a href="#how-it-works" className="transition hover:text-white">
              How It Works
            </a>
          </nav>

          <div className="flex items-center gap-2.5 sm:gap-3">
            <a
              href={signInUrl}
              className="inline-flex min-h-[44px] items-center rounded-lg border border-white/20 px-4 py-2 text-xs font-semibold text-white transition hover:bg-white/10 sm:text-sm"
            >
              Sign in
            </a>
            <a
              href={signUpUrl}
              className="inline-flex min-h-[44px] items-center rounded-lg bg-[#C2410C] px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-[#9A3412] sm:text-sm"
            >
              Launch Store
            </a>
          </div>
        </div>
      </header>

      <main id="top">
        {/* Hero Section */}
        <section className="relative overflow-hidden bg-[#09120F] text-[#FAF7F2]">
          {/* Bespoke Jamdani-inspired diamond weave SVG texture */}
          <svg
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 h-full w-full opacity-[0.07]"
            xmlns="http://www.w3.org/2000/svg"
          >
            <defs>
              <pattern
                id="hg-hero-weave"
                width="56"
                height="56"
                patternUnits="userSpaceOnUse"
              >
                <path
                  d="M28 0L56 28L28 56L0 28Z"
                  fill="none"
                  stroke="#D4A359"
                  strokeWidth="1"
                />
                <circle cx="28" cy="28" r="2" fill="#C2410C" />
              </pattern>
            </defs>
            <rect width="100%" height="100%" fill="url(#hg-hero-weave)" />
          </svg>

          <div className="relative z-10 mx-auto grid max-w-7xl items-center gap-12 px-4 py-14 sm:px-6 sm:py-20 lg:grid-cols-12 lg:gap-10 lg:px-8 lg:py-24">
            {/* Hero Copy */}
            <div className="space-y-6 lg:col-span-6">
              <div className="inline-flex items-center gap-2 rounded-full border border-[#D4A359]/35 bg-[#D4A359]/10 px-3.5 py-1 text-[11px] font-semibold uppercase tracking-widest text-[#F0D39A]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#D4A359]" />
                Multi-Tenant Commerce for Bangladesh
              </div>

              <h1 className="font-serif text-4xl font-semibold leading-[1.1] tracking-tight text-white sm:text-5xl lg:text-[3.4rem]">
                Sub-second boutique storefronts built for{" "}
                <span className="text-[#D4A359]">Bangladeshi D2C brands.</span>
              </h1>

              <p className="max-w-xl text-base leading-relaxed text-[#FAF7F2]/80 sm:text-lg">
                Launch an isolated, bilingual EN/বাংলা storefront in minutes.
                Accept Cash on Delivery, verify bKash &amp; Nagad transfers, plug
                in your own SSLCommerz credentials at 0% platform markup, and
                dispatch via Steadfast.
              </p>

              <div className="flex flex-col gap-3 pt-1 sm:flex-row sm:items-center">
                <a
                  href={signUpUrl}
                  className="inline-flex items-center justify-center rounded-lg bg-[#C2410C] px-6 py-3.5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#9A3412]"
                >
                  Start Your Store →
                </a>
                <a
                  href={kalamUrl}
                  className="inline-flex items-center justify-center rounded-lg border border-white/25 bg-white/[0.05] px-6 py-3.5 text-sm font-semibold text-white transition hover:bg-white/10"
                >
                  Explore Kalam Demo ↗
                </a>
              </div>

              {/* Compact Proof Strip */}
              <div className="grid grid-cols-2 gap-2.5 pt-3 sm:grid-cols-4">
                <div className="rounded-lg border border-white/10 bg-[#0E1B16] px-3 py-2.5">
                  <p className="text-xs font-semibold text-white">
                    Sub-Second PPR
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#FAF7F2]/65">
                    Edge Storefronts
                  </p>
                </div>
                <div className="rounded-lg border border-white/10 bg-[#0E1B16] px-3 py-2.5">
                  <p className="text-xs font-semibold text-[#D4A359]">
                    0% Markup
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#FAF7F2]/65">
                    BYOG SSLCommerz
                  </p>
                </div>
                <div className="rounded-lg border border-white/10 bg-[#0E1B16] px-3 py-2.5">
                  <p className="text-xs font-semibold text-white">
                    bKash · Nagad
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#FAF7F2]/65">
                    COD + TrxID Flow
                  </p>
                </div>
                <div className="rounded-lg border border-white/10 bg-[#0E1B16] px-3 py-2.5">
                  <p className="text-xs font-semibold text-white">
                    1-Click Dispatch
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#FAF7F2]/65">
                    Steadfast Courier
                  </p>
                </div>
              </div>
            </div>

            {/* Layered Bespoke Browser + Mobile Checkout Mockup */}
            <div className="relative lg:col-span-6">
              {/* Desktop Storefront Browser Card */}
              <div className="rounded-2xl border border-white/15 bg-[#0E1B16] p-3 shadow-2xl sm:p-4">
                <div className="flex items-center justify-between border-b border-white/10 pb-3">
                  <div className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-full bg-[#D9442B]" />
                    <span className="h-2.5 w-2.5 rounded-full bg-[#D4A359]" />
                    <span className="h-2.5 w-2.5 rounded-full bg-[#0F5D45]" />
                  </div>
                  <div className="rounded-md bg-white/[0.07] px-3 py-1 font-mono text-[11px] text-[#FAF7F2]/75">
                    https://kalam.haatghor.com.bd
                  </div>
                  <span className="rounded bg-[#0F5D45]/40 px-2 py-0.5 text-[10px] font-semibold text-[#86EFAC]">
                    EN | বাংলা
                  </span>
                </div>

                <div className="mt-4 grid gap-4 rounded-xl bg-[#FAF7F2] p-4 text-[#1C1917] sm:grid-cols-12 sm:p-5">
                  {/* Product Visual Card */}
                  <div className="relative flex aspect-[4/5] flex-col justify-between overflow-hidden rounded-xl border border-[#E7DEC8] bg-[#F3ECE1] p-4 sm:col-span-5">
                    <div className="flex items-center justify-between">
                      <span className="rounded bg-[#9A3412] px-2 py-0.5 text-[10px] font-semibold text-white">
                        Save ৳200 on 2+
                      </span>
                      <span className="rounded-full bg-[#DCFCE7] px-2 py-0.5 text-[10px] font-semibold text-[#166534]">
                        In Stock
                      </span>
                    </div>

                    {/* Stylized Jamdani Loom Motif */}
                    <svg
                      viewBox="0 0 120 120"
                      aria-hidden="true"
                      className="mx-auto my-2 h-24 w-24 text-[#9A3412]/80"
                    >
                      <rect
                        x="16"
                        y="16"
                        width="88"
                        height="88"
                        rx="12"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.5"
                      />
                      <path
                        d="M60 28L92 60L60 92L28 60Z"
                        fill="currentColor"
                        fillOpacity="0.14"
                        stroke="currentColor"
                        strokeWidth="2"
                      />
                      <circle cx="60" cy="60" r="9" fill="#0F5D45" />
                    </svg>

                    <div className="flex items-center gap-1.5">
                      <span className="h-3.5 w-3.5 rounded-full border border-black/15 bg-[#1E3A8A]" />
                      <span className="h-3.5 w-3.5 rounded-full border border-black/15 bg-[#9A3412]" />
                      <span className="h-3.5 w-3.5 rounded-full border border-black/15 bg-[#0F5D45]" />
                    </div>
                  </div>

                  {/* Storefront PDP Details */}
                  <div className="flex flex-col justify-between space-y-3 sm:col-span-7">
                    <div>
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-[#57534E]">
                        Kalam Craft · Dhakai Jamdani
                      </p>
                      <h2 className="mt-1 font-serif text-lg font-semibold leading-snug text-[#1C1917]">
                        Handloom Dhakai Jamdani (৮৪-কাউন্ট ঢাকাই জামদানি)
                      </h2>
                      <div className="mt-2 flex items-baseline gap-2">
                        <span className="text-xl font-bold tabular-nums text-[#1C1917]">
                          ৳ 2,450
                        </span>
                        <span className="text-xs line-through tabular-nums text-[#57534E]">
                          ৳ 2,850
                        </span>
                      </div>
                    </div>

                    <div className="space-y-2 rounded-lg border border-[#E7DEC8] bg-white p-3">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-[#57534E]">Inside Dhaka</span>
                        <span className="font-semibold text-[#1C1917]">
                          ৳ 70 · 24h Delivery
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-[#57534E]">Payment</span>
                        <span className="font-semibold text-[#0F5D45]">
                          COD · bKash · SSLCommerz
                        </span>
                      </div>
                    </div>

                    <div className="rounded-lg bg-[#9A3412] px-4 py-2.5 text-center text-xs font-semibold text-white">
                      Add to Cart · Instant Checkout
                    </div>
                  </div>
                </div>
              </div>

              {/* Live Mobile Payment & Dispatch Telemetry Cards (unobstructed below mockup) */}
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-[#D4A359]/35 bg-[#09120F]/95 p-3.5 shadow-xl">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-[#D4A359]">
                      Mobile Settlement
                    </span>
                    <span className="rounded-full bg-[#166534]/40 px-2 py-0.5 text-[10px] font-semibold text-[#86EFAC]">
                      Verified ✓
                    </span>
                  </div>
                  <p className="mt-1 text-sm font-semibold text-white">
                    bKash TrxID Confirmed
                  </p>
                  <p className="mt-0.5 font-mono text-[11px] text-[#FAF7F2]/70">
                    TRX9K48M2 · ৳ 2,520 settled
                  </p>
                </div>

                <div className="rounded-xl border border-white/15 bg-[#0E1B16]/95 p-3.5 shadow-xl">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-[#86EFAC]">
                      Steadfast Webhook
                    </span>
                    <span className="h-2 w-2 rounded-full bg-[#22C55E]" />
                  </div>
                  <p className="mt-1 text-sm font-semibold text-white">
                    Consignment Created
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#FAF7F2]/70">
                    Inside Dhaka · SMS dispatched
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Bangladesh Commerce Ecosystem Strip */}
        <section
          id="payments-courier"
          className="border-b border-[#E5E0D8] bg-white py-8"
        >
          <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-4 px-4 sm:px-6 lg:flex-row lg:px-8">
            <p className="text-xs font-semibold uppercase tracking-widest text-[#16211D]/60">
              Native Bangladesh Commerce Stack
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2.5 sm:gap-3">
              {ECOSYSTEM_BADGES.map((badge) => (
                <span
                  key={badge}
                  className="inline-flex items-center gap-2 rounded-full border border-[#E5E0D8] bg-[#FAF7F2] px-3.5 py-1.5 text-xs font-semibold text-[#16211D]"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-[#0F5D45]" />
                  {badge}
                </span>
              ))}
            </div>
          </div>
        </section>

        {/* 6-Card Bento Capability Grid */}
        <section id="platform" className="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-20 lg:px-8">
          <div className="max-w-2xl space-y-3">
            <p className="text-xs font-semibold uppercase tracking-widest text-[#C2410C]">
              Architecture &amp; Capabilities
            </p>
            <h2 className="font-serif text-3xl font-semibold tracking-tight text-[#16211D] sm:text-4xl">
              Everything modern D2C merchants need, isolated by tenant from day one.
            </h2>
            <p className="text-sm leading-relaxed text-[#16211D]/70 sm:text-base">
              Built on PostgreSQL 18 Row-Level Security, transaction-scoped
              stock locks, and asynchronous BullMQ workers — without fragile
              plugin tax.
            </p>
          </div>

          <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {CAPABILITIES.map((cap) => (
              <article
                key={cap.number}
                className="group flex flex-col justify-between rounded-2xl border border-[#E5E0D8] bg-white p-6 transition hover:-translate-y-0.5 hover:border-[#0F5D45]/40 hover:shadow-md"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-bold text-[#C2410C]">
                      {cap.number}
                    </span>
                    <span className="rounded-full border border-[#E5E0D8] bg-[#FAF7F2] px-2.5 py-0.5 text-[11px] font-semibold text-[#0F5D45]">
                      {cap.tag}
                    </span>
                  </div>
                  <h3 className="mt-4 text-lg font-semibold tracking-tight text-[#16211D]">
                    {cap.title}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-[#16211D]/70">
                    {cap.description}
                  </p>
                </div>
              </article>
            ))}
          </div>
        </section>

        {/* Storefront Themes Showcase */}
        <section
          id="storefront"
          className="border-y border-[#E5E0D8] bg-white py-16 sm:py-20"
        >
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
              <div className="max-w-2xl space-y-2">
                <p className="text-xs font-semibold uppercase tracking-widest text-[#0F5D45]">
                  Theme Presets
                </p>
                <h2 className="font-serif text-3xl font-semibold tracking-tight text-[#16211D] sm:text-4xl">
                  Four tailored storefront aesthetics ready out of the box.
                </h2>
              </div>
              <div className="flex flex-wrap gap-3">
                <a
                  href={kalamUrl}
                  className="inline-flex min-h-[44px] items-center rounded-lg border border-[#D8D0C5] bg-[#FAF7F2] px-4 py-2 text-xs font-semibold text-[#16211D] transition hover:border-[#0F5D45]"
                >
                  Visit Kalam Craft ↗
                </a>
                <a
                  href={rodelaUrl}
                  className="inline-flex min-h-[44px] items-center rounded-lg border border-[#D8D0C5] bg-[#FAF7F2] px-4 py-2 text-xs font-semibold text-[#16211D] transition hover:border-[#0F5D45]"
                >
                  Visit Rodela Beauty ↗
                </a>
              </div>
            </div>

            <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
              {THEME_SHOWCASES.map((theme) => (
                <a
                  key={theme.name}
                  href={buildTenantStorefrontUrl(theme.slug)}
                  className="group flex flex-col justify-between overflow-hidden rounded-2xl border border-[#E5E0D8] p-5 transition hover:-translate-y-0.5 hover:shadow-md"
                  style={{ backgroundColor: theme.bg, color: theme.ink }}
                >
                  <div>
                    <div className="flex items-center justify-between">
                      <span
                        className="rounded-full px-2.5 py-0.5 text-[11px] font-semibold text-white"
                        style={{ backgroundColor: theme.accent }}
                      >
                        {theme.name}
                      </span>
                      <span className="text-xs opacity-60 group-hover:opacity-100">
                        ↗
                      </span>
                    </div>

                    <div
                      className="mt-4 rounded-xl border border-black/10 p-4"
                      style={{ backgroundColor: theme.cardBg }}
                    >
                      <p className="text-[10px] font-semibold uppercase tracking-wider opacity-65">
                        {theme.badge}
                      </p>
                      <p className="mt-1 text-base font-semibold">
                        {theme.sampleTitle}
                      </p>
                      <p className="mt-1 text-xs opacity-75">
                        {theme.sampleLine}
                      </p>
                    </div>
                  </div>

                  <p className="mt-4 text-xs font-semibold underline-offset-4 group-hover:underline">
                    Preview {theme.slug} storefront
                  </p>
                </a>
              ))}
            </div>
          </div>
        </section>

        {/* 3-Step Launch Timeline */}
        <section
          id="how-it-works"
          className="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-20 lg:px-8"
        >
          <div className="max-w-2xl space-y-2">
            <p className="text-xs font-semibold uppercase tracking-widest text-[#C2410C]">
              Launch Workflow
            </p>
            <h2 className="font-serif text-3xl font-semibold tracking-tight text-[#16211D] sm:text-4xl">
              From signup to nationwide courier dispatch in three steps.
            </h2>
          </div>

          <div className="mt-10 grid gap-6 md:grid-cols-3">
            <div className="rounded-2xl border border-[#E5E0D8] bg-white p-6">
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-[#09120F] font-mono text-xs font-bold text-[#D4A359]">
                01
              </span>
              <h3 className="mt-4 text-lg font-semibold text-[#16211D]">
                Provision your subdomain
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-[#16211D]/70">
                Create your merchant account and claim your store slug with
                isolated database rows, theme tokens, and Inside/Sub/Outside
                Dhaka delivery zones initialized automatically.
              </p>
            </div>

            <div className="rounded-2xl border border-[#E5E0D8] bg-white p-6">
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-[#09120F] font-mono text-xs font-bold text-[#D4A359]">
                02
              </span>
              <h3 className="mt-4 text-lg font-semibold text-[#16211D]">
                Publish catalog, bKash &amp; Steadfast
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-[#16211D]/70">
                Add bilingual EN/বাংলা products, color-swatch variants, WebP
                gallery photos, volume bundle discounts, encrypted SSLCommerz
                keys, and Steadfast courier credentials.
              </p>
            </div>

            <div className="rounded-2xl border border-[#E5E0D8] bg-white p-6">
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-[#09120F] font-mono text-xs font-bold text-[#D4A359]">
                03
              </span>
              <h3 className="mt-4 text-lg font-semibold text-[#16211D]">
                Convert buyers &amp; ship nationwide
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-[#16211D]/70">
                Shoppers check out with zero forced login, receive SMS updates
                and bookmarkable receipts, while your team packs, prints thermal
                invoices, and dispatches with 1 click.
              </p>
            </div>
          </div>
        </section>

        {/* Dark Editorial Final CTA */}
        <section className="mx-auto max-w-7xl px-4 pb-16 sm:px-6 lg:px-8">
          <div className="relative overflow-hidden rounded-3xl bg-[#09120F] px-6 py-12 text-[#FAF7F2] sm:px-12 sm:py-16">
            <div className="relative z-10 flex flex-col items-start justify-between gap-8 lg:flex-row lg:items-center">
              <div className="max-w-2xl space-y-3">
                <p className="text-xs font-semibold uppercase tracking-widest text-[#D4A359]">
                  Ready for Production Traffic
                </p>
                <h2 className="font-serif text-3xl font-semibold tracking-tight text-white sm:text-4xl">
                  Own your brand domain, settlements, and customer trust.
                </h2>
                <p className="text-sm leading-relaxed text-[#FAF7F2]/75 sm:text-base">
                  Create a new merchant store on Haatghor or inspect the live
                  Kalam Craft storefront right now.
                </p>
              </div>
              <div className="flex flex-wrap gap-3">
                <a
                  href={signUpUrl}
                  className="rounded-lg bg-[#C2410C] px-6 py-3 text-sm font-semibold text-white transition hover:bg-[#9A3412]"
                >
                  Create Store Account
                </a>
                <a
                  href={signInUrl}
                  className="rounded-lg border border-white/25 px-6 py-3 text-sm font-semibold text-white transition hover:bg-white/10"
                >
                  Merchant Sign In
                </a>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Multi-Column Footer */}
      <footer className="border-t border-white/10 bg-[#09120F] text-[#FAF7F2]">
        <div className="mx-auto grid max-w-7xl gap-8 px-4 py-12 sm:px-6 md:grid-cols-4 lg:px-8">
          <div className="space-y-3 md:col-span-2">
            <div className="flex items-center gap-2.5">
              <HaatghorLogoMark className="h-7 w-7" />
              <span className="text-base font-semibold text-white">
                Haatghor Commerce
              </span>
            </div>
            <p className="max-w-sm text-sm leading-relaxed text-[#FAF7F2]/70">
              Sub-second multi-tenant storefront infrastructure engineered for
              Bangladeshi merchants, bKash/Nagad/SSLCommerz payments, and
              Steadfast logistics.
            </p>
          </div>

          <div className="space-y-2.5 text-sm">
            <p className="text-xs font-semibold uppercase tracking-wider text-[#D4A359]">
              Platform
            </p>
            <ul className="space-y-0.5 text-[#FAF7F2]/75">
              <li>
                <a
                  href="#platform"
                  className="inline-flex min-h-[40px] items-center hover:text-white"
                >
                  Capabilities
                </a>
              </li>
              <li>
                <a
                  href="#storefront"
                  className="inline-flex min-h-[40px] items-center hover:text-white"
                >
                  Storefront Themes
                </a>
              </li>
              <li>
                <a
                  href="#how-it-works"
                  className="inline-flex min-h-[40px] items-center hover:text-white"
                >
                  Launch Workflow
                </a>
              </li>
            </ul>
          </div>

          <div className="space-y-2.5 text-sm">
            <p className="text-xs font-semibold uppercase tracking-wider text-[#D4A359]">
              Live Environments
            </p>
            <ul className="space-y-0.5 text-[#FAF7F2]/75">
              <li>
                <a
                  href={signUpUrl}
                  className="inline-flex min-h-[40px] items-center hover:text-white"
                >
                  Create Store →
                </a>
              </li>
              <li>
                <a
                  href={signInUrl}
                  className="inline-flex min-h-[40px] items-center hover:text-white"
                >
                  Merchant Sign In →
                </a>
              </li>
              <li>
                <a
                  href={kalamUrl}
                  className="inline-flex min-h-[40px] items-center hover:text-white"
                >
                  Kalam Craft Demo ↗
                </a>
              </li>
              <li>
                <a
                  href={rodelaUrl}
                  className="inline-flex min-h-[40px] items-center hover:text-white"
                >
                  Rodela Beauty Demo ↗
                </a>
              </li>
            </ul>
          </div>
        </div>
        <div className="border-t border-white/10 py-5 text-center text-xs text-[#FAF7F2]/55">
          Haatghor Commerce Engine · Built for Bangladeshi D2C Brands
        </div>
      </footer>
    </div>
  );
}
