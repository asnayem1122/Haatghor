import { redirect } from "next/navigation";
import { Suspense } from "react";
import {
  MerchantAuthError,
  requireAuthenticatedUser,
} from "@/lib/merchant-session";
import { AcceptInviteClient } from "./_components/accept-invite-client";

async function InviteContent({
  params,
}: {
  params: Promise<{ invitationId: string }>;
}) {
  try {
    await requireAuthenticatedUser();
  } catch (error: unknown) {
    if (error instanceof MerchantAuthError) {
      redirect("/signin");
    }
    throw error;
  }

  const { invitationId } = await params;
  return (
    <main className="flex min-h-screen items-center justify-center bg-[#FAF7F2] px-4">
      <AcceptInviteClient invitationId={invitationId} />
    </main>
  );
}

export default function AcceptInvitePage({
  params,
}: {
  params: Promise<{ invitationId: string }>;
}) {
  return (
    <Suspense
      fallback={
        <main className="flex min-h-screen items-center justify-center bg-[#FAF7F2] text-sm text-[#16211D]/70">
          Loading invitation...
        </main>
      }
    >
      <InviteContent params={params} />
    </Suspense>
  );
}
