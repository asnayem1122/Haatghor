"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { useState } from "react";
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

  return (
    <div className="min-h-screen bg-[#FAF7F2] text-[#16211D] print:bg-white print:text-black">
      {tenantStatus === "suspended" && (
        <div className="border-b border-amber-300 bg-amber-50 px-6 py-2.5 text-sm text-amber-900 print:hidden">
          Store <strong>{orgSlug}</strong> is currently suspended. Read-only
          mode is active; catalog and store mutations are disabled.
        </div>
      )}

      <div className="mx-auto flex max-w-7xl flex-col md:flex-row print:block print:max-w-none">
        <aside className="w-full border-b border-[#E5E0D8] bg-white p-5 md:min-h-screen md:w-64 md:border-b-0 md:border-r print:hidden">
          <div className="mb-6 flex items-center justify-between">
            <div>
              <p className="text-xs font-medium uppercase tracking-wider text-[#0F5D45]">
                Haatghor Guild
              </p>
              <h2 className="mt-0.5 text-base font-semibold">{orgName}</h2>
              <p className="text-xs text-[#16211D]/60">
                {orgSlug} · {role}
              </p>
            </div>
          </div>

          {organizations.length > 1 && (
            <div className="mb-5">
              <label
                htmlFor="workspace-switcher"
                className="mb-1 block text-xs font-medium text-[#16211D]/70"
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
                className="w-full rounded-lg border border-[#E5E0D8] bg-[#FAF7F2] px-2.5 py-1.5 text-sm"
              >
                {organizations.map((org) => (
                  <option key={org.organizationId} value={org.organizationId}>
                    {org.orgName} ({org.orgSlug})
                  </option>
                ))}
              </select>
            </div>
          )}

          <nav className="space-y-1">
            {NAV_ITEMS.filter(
              (item) => !("ownerOnly" in item) || role === "owner",
            ).map((item) => {
              const active =
                item.href === "/"
                  ? pathname === "/"
                  : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`block rounded-lg px-3 py-2 text-sm font-medium transition ${
                    active
                      ? "bg-[#0F5D45] text-white"
                      : "text-[#16211D]/80 hover:bg-[#FAF7F2]"
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <div className="mt-8 space-y-2 border-t border-[#E5E0D8] pt-4">
            <Link
              href="/onboarding"
              className="block rounded-lg border border-[#E5E0D8] px-3 py-1.5 text-center text-xs font-medium text-[#16211D] hover:bg-[#FAF7F2]"
            >
              + New Store
            </Link>
            <button
              type="button"
              onClick={() => {
                void handleSignOut();
              }}
              className="w-full rounded-lg px-3 py-1.5 text-left text-xs font-medium text-[#16211D]/70 hover:bg-[#FAF7F2]"
            >
              Sign out
            </button>
          </div>
        </aside>

        <main className="flex-1 p-6 md:p-10 print:p-0">{children}</main>
      </div>
    </div>
  );
}
