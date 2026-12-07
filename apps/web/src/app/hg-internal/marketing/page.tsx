import { HaatghorLogoMark } from "@haatghor/ui";

export default function MarketingPage() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-6 py-16 text-center">
      <div className="flex flex-col items-center gap-6">
        <HaatghorLogoMark className="h-24 w-24" />
        <div className="space-y-2">
          <h1 className="text-3xl font-semibold tracking-tight text-[#0F5D45]">
            Haatghor Commerce
          </h1>
          <p className="max-w-md text-sm text-[#16211D]/80">
            Sub-second storefront infrastructure for Bangladeshi merchants.
          </p>
        </div>
      </div>
    </main>
  );
}
