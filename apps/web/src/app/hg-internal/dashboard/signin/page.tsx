import type { Metadata } from "next";
import { AuthSplitShell } from "../_components/auth-split-shell";
import { SignInForm } from "./_components/signin-form";

export const metadata: Metadata = {
  title: "Merchant Sign In",
  description: "Sign in to your Haatghor merchant dashboard.",
};

export default function SignInPage() {
  return (
    <AuthSplitShell
      eyebrow="Haatghor Merchant Control Plane"
      heading="Sign in to your store"
      subheading="Access your catalog, order fulfillment queue, and payment settlements."
      footerText="New merchant?"
      footerLinkLabel="Create an account"
      footerLinkHref="/signup"
    >
      <SignInForm />
    </AuthSplitShell>
  );
}
