"use client";

import { useRouter } from "next/navigation";
import { useState, type SyntheticEvent } from "react";

export function SignInForm() {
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
    <form
      onSubmit={(e) => {
        void handleSubmit(e);
      }}
      className="space-y-4"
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
          name="email"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
          }}
          placeholder="owner@yourstore.com"
          className="mt-1.5 w-full rounded-lg border border-[#D8D0C5] bg-[#FAF7F2]/40 px-3.5 py-2.5 text-sm text-[#16211D] transition focus:border-[#0F5D45] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0F5D45]/15"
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
          name="password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
          }}
          placeholder="••••••••"
          className="mt-1.5 w-full rounded-lg border border-[#D8D0C5] bg-[#FAF7F2]/40 px-3.5 py-2.5 text-sm text-[#16211D] transition focus:border-[#0F5D45] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0F5D45]/15"
        />
      </div>
      {error ? (
        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      ) : null}
      <button
        type="submit"
        disabled={submitting}
        className="w-full rounded-lg bg-[#0F5D45] px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-[#0B4A37] disabled:opacity-60"
      >
        {submitting ? "Signing in..." : "Sign in"}
      </button>
    </form>
  );
}
