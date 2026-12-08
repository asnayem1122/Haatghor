"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type SyntheticEvent } from "react";

export default function SignInPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: SyntheticEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/sign-in/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as {
          message?: string;
        };
        setError(data.message ?? "Invalid email or password.");
        return;
      }
      router.push("/");
      router.refresh();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#FAF7F2] px-4">
      <div className="w-full max-w-md rounded-2xl border border-[#E5E0D8] bg-white p-8 shadow-sm">
        <p className="text-xs font-medium uppercase tracking-wider text-[#0F5D45]">
          Haatghor Merchant Control Plane
        </p>
        <h1 className="mt-1 text-2xl font-semibold text-[#16211D]">
          Sign in to your store
        </h1>
        <form
          onSubmit={(e) => {
            void handleSubmit(e);
          }}
          className="mt-6 space-y-4"
        >
          <div>
            <label
              htmlFor="signin-email"
              className="block text-sm font-medium text-[#16211D]"
            >
              Email
            </label>
            <input
              id="signin-email"
              type="email"
              required
              value={email}
              onChange={(e) => { setEmail(e.target.value); }}
              className="mt-1 w-full rounded-lg border border-[#E5E0D8] px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label
              htmlFor="signin-password"
              className="block text-sm font-medium text-[#16211D]"
            >
              Password
            </label>
            <input
              id="signin-password"
              type="password"
              required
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
            {submitting ? "Signing in..." : "Sign in"}
          </button>
        </form>
        <p className="mt-4 text-center text-sm text-[#16211D]/70">
          New merchant?{" "}
          <Link href="/signup" className="font-medium text-[#0F5D45] underline">
            Create an account
          </Link>
        </p>
      </div>
    </main>
  );
}
