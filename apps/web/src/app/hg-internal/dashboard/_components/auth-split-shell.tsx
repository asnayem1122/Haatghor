import Link from "next/link";
import type { ReactNode } from "react";
import { HaatghorLogoMark } from "@haatghor/ui";

export function AuthSplitShell({
  eyebrow,
  heading,
  subheading,
  children,
  footerText,
  footerLinkLabel,
  footerLinkHref,
}: {
  eyebrow: string;
  heading: string;
  subheading: string;
  children: ReactNode;
  footerText: string;
  footerLinkLabel: string;
  footerLinkHref: string;
}) {
  return (
    <main className="grid min-h-screen overflow-x-clip bg-[#FAF7F2] lg:grid-cols-12">
      {/* Editorial Brand Panel */}
      <aside className="relative flex flex-col justify-between overflow-hidden bg-[#09120F] px-6 py-8 text-[#FAF7F2] sm:px-10 lg:col-span-5 lg:px-12 lg:py-12">
        {/* Subtle Jamdani-inspired geometric grid texture */}
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full opacity-[0.06]"
          xmlns="http://www.w3.org/2000/svg"
        >
          <defs>
            <pattern
              id="hg-auth-weave"
              width="48"
              height="48"
              patternUnits="userSpaceOnUse"
            >
              <path
                d="M24 0L48 24L24 48L0 24Z"
                fill="none"
                stroke="#D4A359"
                strokeWidth="1"
              />
              <circle cx="24" cy="24" r="2.5" fill="#D4A359" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#hg-auth-weave)" />
        </svg>

        <div className="relative z-10 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/10 ring-1 ring-white/15">
              <HaatghorLogoMark className="h-7 w-7" />
            </div>
            <div>
              <span className="block text-sm font-semibold tracking-tight text-white">
                Haatghor
              </span>
              <span className="block text-[11px] uppercase tracking-widest text-[#D4A359]">
                Commerce Engine
              </span>
            </div>
          </div>
          <span className="rounded-full border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-[#FAF7F2]/80">
            Merchant Portal
          </span>
        </div>

        <div className="relative z-10 my-8 hidden space-y-6 lg:block">
          <div className="inline-flex items-center gap-2 rounded-full border border-[#D4A359]/30 bg-[#D4A359]/10 px-3 py-1 text-xs font-medium text-[#F0D39A]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#D4A359]" />
            Built for Bangladeshi D2C Brands
          </div>
          <h2 className="font-serif text-3xl font-semibold leading-tight tracking-tight text-white">
            Your storefront, settlements, and courier dispatch in one isolated workspace.
          </h2>
          <p className="text-sm leading-relaxed text-[#FAF7F2]/75">
            Run bilingual EN/বাংলা catalogs, accept Cash on Delivery, bKash/Nagad,
            or your own SSLCommerz gateway with zero markup, and ship across all 64
            districts via Steadfast.
          </p>

          <dl className="grid grid-cols-2 gap-3 pt-2">
            <div className="rounded-xl border border-white/10 bg-white/[0.04] p-3.5">
              <dt className="text-[11px] uppercase tracking-wider text-[#FAF7F2]/60">
                Settlement
              </dt>
              <dd className="mt-1 text-sm font-semibold text-white">
                0% Gateway Fee (BYOG)
              </dd>
            </div>
            <div className="rounded-xl border border-white/10 bg-white/[0.04] p-3.5">
              <dt className="text-[11px] uppercase tracking-wider text-[#FAF7F2]/60">
                Isolation
              </dt>
              <dd className="mt-1 text-sm font-semibold text-white">
                Row-Level Security
              </dd>
            </div>
          </dl>
        </div>

        <div className="relative z-10 hidden items-center gap-2 text-xs text-[#FAF7F2]/65 lg:flex">
          <span className="rounded border border-white/15 px-2 py-0.5">bKash</span>
          <span className="rounded border border-white/15 px-2 py-0.5">Nagad</span>
          <span className="rounded border border-white/15 px-2 py-0.5">SSLCommerz</span>
          <span className="rounded border border-white/15 px-2 py-0.5">Steadfast</span>
        </div>
      </aside>

      {/* Form Column */}
      <section className="flex items-center justify-center px-4 py-10 sm:px-8 lg:col-span-7">
        <div className="w-full max-w-md rounded-2xl border border-[#E5E0D8] bg-white p-7 shadow-sm sm:p-9">
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F5D45]">
            {eyebrow}
          </p>
          <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-[#16211D]">
            {heading}
          </h1>
          <p className="mt-1 text-sm text-[#16211D]/65">{subheading}</p>

          <div className="mt-6">{children}</div>

          <p className="mt-6 border-t border-[#E5E0D8] pt-5 text-center text-sm text-[#16211D]/70">
            {footerText}{" "}
            <Link
              href={footerLinkHref}
              className="font-semibold text-[#0F5D45] underline-offset-4 hover:underline"
            >
              {footerLinkLabel}
            </Link>
          </p>
        </div>
      </section>
    </main>
  );
}
