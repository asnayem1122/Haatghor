"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type SyntheticEvent } from "react";

export default function SignUpPage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: SyntheticEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/sign-up/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, password }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as {
          message?: string;
        };
        setError(data.message ?? "Could not create merchant account.");
        return;
      }
      router.push("/onboarding");
      router.refresh();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#FAF7F2] px-4">
      <div className="w-full max-w-md rounded-2xl border border-[#E5E0D8] bg-white p-8 shadow-sm">
        <p className="text-xs font-medium uppercase tracking-wider text-[#0F5D45]">
          Haatghor Merchant Guild
        </p>
        <h1 className="mt-1 text-2xl font-semibold text-[#16211D]">
          Create your merchant account
        </h1>
        <form
          onSubmit={(e) => {
            void handleSubmit(e);
          }}
          className="mt-6 space-y-4"
        >
          <div>
            <label
              htmlFor="signup-name"
              className="block text-sm font-medium text-[#16211D]"
            >
              Full name
            </label>
            <input
              id="signup-name"
              type="text"
              required
              value={name}
              onChange={(e) => { setName(e.target.value); }}
              className="mt-1 w-full rounded-lg border border-[#E5E0D8] px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label
              htmlFor="signup-email"
              className="block text-sm font-medium text-[#16211D]"
            >
              Email
            </label>
            <input
              id="signup-email"
              type="email"
              required
              value={email}
              onChange={(e) => { setEmail(e.target.value); }}
              className="mt-1 w-full rounded-lg border border-[#E5E0D8] px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label
              htmlFor="signup-password"
              className="block text-sm font-medium text-[#16211D]"
            >
              Password (min 8 chars)
            </label>
            <input
              id="signup-password"
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => { setPassword(e.target.value); }}
              className="mt-1 w-full rounded-lg border border-[#E5E0D8] px-3 py-2 text-sm"
            />
          </div>
          {error && <p className="text-sm text-red-700">{error}</p>}
          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-lg bg-[#0F5D45] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#0B4A37] disabled:opacity-60"
          >
            {submitting ? "Creating account..." : "Continue to Store Setup"}
          </button>
        </form>
        <p className="mt-4 text-center text-sm text-[#16211D]/70">
          Already registered?{" "}
          <Link href="/signin" className="font-medium text-[#0F5D45] underline">
            Sign in
          </Link>
        </p>
      </div>
    </main>
  );
}
