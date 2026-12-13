"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import type { MerchantOrgMembership } from "@haatghor/db/auth";

interface DashboardShellProps {
  orgName: string;
  orgSlug: string;
  organizationId: string;
  role: "owner" | "manager" | "packer";
  tenantStatus: "active" | "suspended";
  organizations: MerchantOrgMembership[];
  children: ReactNode;
}

const NAV_ITEMS = [
  { href: "/", label: "Overview" },
  { href: "/orders", label: "Orders" },
  { href: "/products", label: "Products" },
  { href: "/categories", label: "Categories" },
  { href: "/delivery", label: "Delivery" },
  { href: "/coupons", label: "Coupons" },
  { href: "/settings", label: "Theme & Store" },
  { href: "/staff", label: "Staff", ownerOnly: true },
] as const;

function NavIcon({ href }: { href: string }) {
  switch (href) {
    case "/":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-4 w-4 shrink-0">
          <rect x="3" y="3" width="7" height="7" rx="1" />
          <rect x="14" y="3" width="7" height="7" rx="1" />
          <rect x="3" y="14" width="7" height="7" rx="1" />
          <rect x="14" y="14" width="7" height="7" rx="1" />
        </svg>
      );
    case "/orders":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-4 w-4 shrink-0">
          <path d="M6 2h12l2 4v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6l2-4z" />
          <path d="M4 6h16M10 10h4" />
        </svg>
      );
    case "/products":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-4 w-4 shrink-0">
          <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
        </svg>
      );
    case "/categories":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-4 w-4 shrink-0">
          <path d="M4 7h16M4 12h10M4 17h7" />
        </svg>
      );
    case "/delivery":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-4 w-4 shrink-0">
          <path d="M5 17H3V6h11v11m-4 0h4m4 0h2v-6l-3-4h-3v10" />
        </svg>
      );
    case "/coupons":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-4 w-4 shrink-0">
          <path d="M20 12v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-6l8-8 8 8z" />
          <circle cx="12" cy="13" r="2" />
        </svg>
      );
    case "/settings":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-4 w-4 shrink-0">
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9c.26.6.85 1 1.51 1H21a2 2 0 0 1 0 4h-.09c-.66 0-1.25.4-1.51 1z" />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-4 w-4 shrink-0">
          <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
          <circle cx="9" cy="7" r="4" />
        </svg>
      );
  }
}

export function DashboardShell({
  orgName,
  orgSlug,
  organizationId,
  role,
  tenantStatus,
  organizations,
  children,
}: DashboardShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [switching, setSwitching] = useState(false);
  const [liveStoreUrl, setLiveStoreUrl] = useState<string | null>(null);

  useEffect(() => {
    const storeHost = window.location.host.replace(/^app\./i, `${orgSlug}.`);
    setLiveStoreUrl(`${window.location.protocol}//${storeHost}`);
  }, [orgSlug]);

  async function handleOrgSwitch(nextOrgId: string) {
    if (!nextOrgId || nextOrgId === organizationId) {
      return;
    }
    setSwitching(true);
    try {
      await fetch("/api/auth/organization/set-active", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organizationId: nextOrgId }),
      });
      router.refresh();
    } finally {
      setSwitching(false);
    }
  }

  async function handleSignOut() {
    await fetch("/api/auth/sign-out", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    router.push("/signin");
    router.refresh();
  }

  const visibleNavItems = NAV_ITEMS.filter(
    (item) => !("ownerOnly" in item) || role === "owner",
  );

  return (
    <div className="min-h-screen overflow-x-clip bg-[#FAF7F2] text-[#16211D] print:bg-white print:text-black">
      {tenantStatus === "suspended" && (
        <div className="border-b border-amber-300 bg-amber-50 px-6 py-2.5 text-sm text-amber-900 print:hidden">
          Store <strong>{orgSlug}</strong> is currently suspended. Read-only
          mode is active; catalog and store mutations are disabled.
        </div>
      )}

      <div className="mx-auto flex max-w-7xl flex-col md:flex-row print:block print:max-w-none">
        {/* Desktop Obsidian Sidebar + Mobile Compact Horizontal Bar */}
        <aside className="w-full border-b border-white/10 bg-[#09120F] p-4 text-[#FAF7F2] md:min-h-screen md:w-64 md:shrink-0 md:border-b-0 md:border-r md:p-5 print:hidden">
          <div className="flex items-center justify-between gap-3 md:mb-6 md:block">
            <div className="min-w-0">
              <p className="text-[10px] font-semibold uppercase tracking-widest text-[#D4A359]">
                Haatghor Guild
              </p>
              <h2 className="mt-0.5 truncate text-base font-semibold text-white">
                {orgName}
              </h2>
              <p className="text-xs text-[#FAF7F2]/65">
                {orgSlug} · <span className="capitalize">{role}</span>
              </p>
            </div>

            {liveStoreUrl ? (
              <a
                href={liveStoreUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1 rounded-lg border border-white/20 bg-white/[0.06] px-3 py-2 text-xs font-medium text-white transition hover:bg-white/15 md:mt-3 md:w-full"
              >
                View Live Store ↗
              </a>
            ) : (
              <span
                aria-hidden="true"
                className="inline-flex min-h-[40px] shrink-0 select-none items-center justify-center gap-1 rounded-lg border border-transparent px-3 py-2 text-xs font-medium text-transparent md:mt-3 md:w-full"
              >
                View Live Store ↗
              </span>
            )}
          </div>

          {organizations.length > 1 && (
            <div className="mt-4 md:mt-0 md:mb-5">
              <label
                htmlFor="workspace-switcher"
                className="mb-1 block text-xs font-medium text-[#FAF7F2]/70"
              >
                Workspace
              </label>
              <select
                id="workspace-switcher"
                value={organizationId}
                disabled={switching}
                onChange={(e) => {
                  void handleOrgSwitch(e.target.value);
                }}
                className="w-full rounded-lg border border-white/15 bg-[#0E1B16] px-2.5 py-1.5 text-sm text-white"
              >
                {organizations.map((org) => (
                  <option key={org.organizationId} value={org.organizationId}>
                    {org.orgName} ({org.orgSlug})
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Horizontal scrollable strip on mobile, stacked vertical list on md+ */}
          <nav
            aria-label="Dashboard navigation"
            className="mt-3 flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden md:mt-0 md:flex-col md:gap-1 md:overflow-visible md:pb-0"
          >
            {visibleNavItems.map((item) => {
              const active =
                item.href === "/"
                  ? pathname === "/"
                  : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`inline-flex min-h-[40px] shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium transition md:w-full md:text-sm ${
                    active
                      ? "bg-[#0F5D45] text-white shadow-xs"
                      : "text-[#FAF7F2]/75 hover:bg-white/10 hover:text-white"
                  }`}
                >
                  <NavIcon href={item.href} />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>

          <div className="mt-3 flex items-center justify-between gap-2 border-t border-white/10 pt-3 md:mt-8 md:flex-col md:items-stretch md:pt-4">
            <Link
              href="/onboarding"
              className="inline-flex min-h-[40px] items-center justify-center rounded-lg border border-white/20 px-3 py-2 text-center text-xs font-medium text-white transition hover:bg-white/10"
            >
              + New Store
            </Link>
            <button
              type="button"
              onClick={() => {
                void handleSignOut();
              }}
              className="inline-flex min-h-[40px] items-center rounded-lg px-3 py-2 text-left text-xs font-medium text-[#FAF7F2]/70 transition hover:bg-white/10 hover:text-white"
            >
              Sign out
            </button>
          </div>
        </aside>

        <main className="min-w-0 flex-1 p-4 sm:p-6 md:p-8 print:p-0">
          {children}
        </main>
      </div>
    </div>
  );
}
