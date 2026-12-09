import type { Metadata } from "next";
import { AuthSplitShell } from "../_components/auth-split-shell";
import { SignUpForm } from "./_components/signup-form";

export const metadata: Metadata = {
  title: "Create Store Account",
  description: "Launch your multi-tenant Bangladeshi storefront on Haatghor.",
};

export default function SignUpPage() {
  return (
    <AuthSplitShell
      eyebrow="Haatghor Merchant Guild"
      heading="Create your merchant account"
      subheading="Claim your store subdomain and configure payments and courier dispatch in minutes."
      footerText="Already registered?"
      footerLinkLabel="Sign in"
      footerLinkHref="/signin"
    >
      <SignUpForm />
    </AuthSplitShell>
  );
}
