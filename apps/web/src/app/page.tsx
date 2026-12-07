import { HaatghorLogoMark } from "@haatghor/ui";

export default function HomePage() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-6 py-16 text-center">
      <div className="flex flex-col items-center gap-6">
        <HaatghorLogoMark className="h-28 w-28" />
        <div className="space-y-2">
          <h1 className="text-3xl font-semibold tracking-tight text-[#0F5D45]">
            Haatghor
          </h1>
          <p className="max-w-md text-sm text-[#16211D]/80">
            Sub-second, multi-tenant storefront infrastructure. Gate 0 workspace
            initialized.
          </p>
        </div>
      </div>
    </main>
  );
}
